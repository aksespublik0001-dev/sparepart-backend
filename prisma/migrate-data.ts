import { Client } from "pg";
import fs from "fs";
import path from "path";

// Cari .env di root project
let envPath = path.join(process.cwd(), ".env");
if (!fs.existsSync(envPath)) {
  envPath = path.join(process.cwd(), "..", ".env");
}
const envFile = fs.readFileSync(envPath, "utf-8");

// Ambil DATABASE_URL Neon dengan benar, tanpa kepotong karakter "="
const line = envFile.split("\n").find((l) => l.trim().startsWith("DATABASE_URL=")) || "";
const neonUrl = line.substring(line.indexOf("=") + 1).trim().replace(/^"|"$/g, "").replace(/^'|'$/g, "");

// Database lama di localhost
const oldUrl = "postgresql://postgres:sa@localhost:5432/sparepart_online";

async function main() {
  console.log("Neon URL ketemu:", neonUrl ? neonUrl.substring(0, 30) + "..." : "KOSONG! Cek .env lu");
  if (!neonUrl) throw new Error("DATABASE_URL di .env tidak ketemu");

  const oldDb = new Client({ connectionString: oldUrl });
  const newDb = new Client({ connectionString: neonUrl });

  console.log("Nyambung ke database lama...");
  await oldDb.connect();
  console.log("Database lama OK");

  console.log("Nyambung ke Neon...");
  await newDb.connect();
  console.log("Neon OK");

  // Ambil semua tabel, kecuali tabel migrasi Prisma
  const tablesRes = await oldDb.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name != '_prisma_migrations'`
  );
  const tables = tablesRes.rows.map((r) => r.table_name);
  console.log("Tabel ketemu:", tables);

  // Bersihin Neon dulu biar ga bentrok
  for (const t of tables) {
    await newDb.query(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`).catch(() => {});
  }
  console.log("Neon udah dibersihin");

  // Copy data, diulang 5x biar foreign key aman
  for (let pass = 1; pass <= 5; pass++) {
    for (const t of tables) {
      const rows = await oldDb.query(`SELECT * FROM "${t}"`);
      if (rows.rows.length === 0) continue;
      const cols = Object.keys(rows.rows[0]);
      let sukses = 0;
      for (const row of rows.rows) {
        const vals = cols.map((_, i) => `$${i + 1}`);
        const values = cols.map((c) => row[c]);
        try {
          await newDb.query(
            `INSERT INTO "${t}" ("${cols.join('","')}") VALUES (${vals.join(",")}) ON CONFLICT DO NOTHING`,
            values
          );
          sukses++;
        } catch {}
      }
      console.log(`Pass ${pass} - ${t}: ${sukses}/${rows.rows.length} baris`);
    }
  }

  console.log("SELESAI MIGRASI!");
  await oldDb.end();
  await newDb.end();
}

main().catch((e) => {
  console.error("GAGAL:", e);
  process.exit(1);
});