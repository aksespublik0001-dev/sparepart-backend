#!/usr/bin/env python3
"""Backend Security Audit Script - SparepartKu"""
import requests, time, sys, io

BASE_URL = "http://localhost:10000"
ADMIN_TOKEN = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."  # Ganti dengan token admin asli
CUSTOMER_TOKEN = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."  # Ganti dengan token customer asli
INVALID_TOKEN = "invalid.token.structure.here"

def print_header(title):
    print(f"\n{'='*60}\n🔍 {title}\n{'='*60}")

def test_role_validation():
    print_header("TEST 1: ROLE VALIDATION")
    endpoints = ["/api/admin/wilayah", "/api/admin/orders", "/api/admin/settings"]
    passed = failed = 0
    for path in endpoints:
        try:
            resp = requests.get(f"{BASE_URL}{path}", headers={"Authorization": f"Bearer {CUSTOMER_TOKEN}"}, timeout=10)
            if resp.status_code in [401, 403]:
                print(f"✅ PASS: {path} → {resp.status_code}")
                passed += 1
            else:
                print(f"❌ FAIL: {path} → {resp.status_code}")
                failed += 1
        except Exception as e:
            print(f"⚠️ ERROR: {path} → {e}")
            failed += 1
    print(f"\n📊 Hasil: {passed} Pass, {failed} Fail")
    return failed == 0

def test_rate_limiting():
    print_header("TEST 2: RATE LIMITING")
    url = f"{BASE_URL}/api/auth/login"
    blocked = 0
    for i in range(8):
        try:
            resp = requests.post(url, json={"phone": "081234567890", "password": "wrong"}, timeout=10)
            if resp.status_code == 429:
                blocked += 1
                print(f"  Req #{i+1}: {resp.status_code} ✅")
            else:
                print(f"  Req #{i+1}: {resp.status_code} ⚠️")
        except Exception as e:
            print(f"  Req #{i+1}: ERROR → {e}")
        time.sleep(0.5)
    print(f"\n{'✅ PASS' if blocked >= 3 else '❌ FAIL'}: {blocked}/8 diblokir")
    return blocked >= 3

def test_data_exposure():
    print_header("TEST 3: DATA EXPOSURE")
    try:
        resp = requests.get(f"{BASE_URL}/api/auth/me", headers={"Authorization": f"Bearer {INVALID_TOKEN}"}, timeout=10)
        leaks = [kw for kw in ["password", "secret", "traceback", "sql_query"] if kw in resp.text.lower()]
        if leaks:
            print(f"❌ FAIL: Bocor data: {leaks}")
            return False
        print("✅ PASS: Tidak ada kebocoran data sensitif")
        return True
    except Exception as e:
        print(f"⚠️ ERROR: {e}")
        return False

def main():
    if "GANTI_DENGAN" in ADMIN_TOKEN or "GANTI_DENGAN" in CUSTOMER_TOKEN:
        print("❌ ERROR: Isi token di script dulu!")
        sys.exit(1)
    
    results = [
        ("Role Validation", test_role_validation()),
        ("Rate Limiting", test_rate_limiting()),
        ("Data Exposure", test_data_exposure())
    ]
    
    print_header("SUMMARY")
    ok = all(p for _, p in results)
    for name, passed in results:
        print(f"{'✅ PASS' if passed else '❌ FAIL'}: {name}")
    print(f"\n{'🎉 SEMUA LULUS!' if ok else '⚠️ ADA YANG GAGAL!'}")
    sys.exit(0 if ok else 1)

if __name__ == "__main__":
    main()
