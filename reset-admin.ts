/* reset-admin.ts — set / buat akun admin dengan kredensial pasti.
   Prisma 7 memakai driver adapter: script ini membaca .env sendiri,
   memasang PrismaPg, lalu meng-upsert admin.
   Skema users HANYA punya kolom `password_hash` (bukan `password`). */

const PRISMA_CANDIDATES = [
  './src/generated/prisma/client',
  './src/generated/prisma',
  './src/generated/prisma/index',
  './src/generated/client',
  '@prisma/client',
];

const ADAPTER_CANDIDATES = ['@prisma/adapter-pg'];
const BCRYPT_CANDIDATES = ['bcryptjs', 'bcrypt'];
const FS_CANDIDATES = ['node:fs', 'fs'];

async function loadFirst(cands: string[], pick: (m: any) => any): Promise<any> {
  for (const c of cands) {
    try {
      const m = await import(c);
      const v = pick(m);
      if (v) {
        console.log('ℹ️  Memakai modul:', c);
        return v;
      }
    } catch {
      /* coba kandidat berikutnya */
    }
  }
  throw new Error('Tidak menemukan modul yang cocok. Kandidat: ' + cands.join(', '));
}

function fail(msg: unknown): never {
  console.error('❌ Gagal reset admin:', msg);
  const p = (globalThis as any).process;
  if (p && typeof p.exit === 'function') p.exit(1);
  throw msg;
}

function readDatabaseUrl(fs: any): string {
  const env = (globalThis as any).process?.env?.DATABASE_URL;
  if (env) return env;
  try {
    const text = fs.readFileSync('.env', 'utf8');
    for (const line of String(text).split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!m || line.trim().startsWith('#')) continue;
      if (m[1] === 'DATABASE_URL') {
        return m[2].trim().replace(/^["']|["']$/g, '');
      }
    }
  } catch {
    /* .env tidak terbaca */
  }
  throw new Error('DATABASE_URL tidak ditemukan. Pastikan file .env ada di root backend.');
}

const ADMIN_PHONE = '081111111111';
const ADMIN_PASSWORD = 'admin123';

async function main() {
  const fs = await loadFirst(FS_CANDIDATES, (m) => m.default ?? m);
  const connectionString = readDatabaseUrl(fs);

  const PrismaPg = await loadFirst(
    ADAPTER_CANDIDATES,
    (m) => m.PrismaPg ?? m.default?.PrismaPg ?? m.default
  );
  const PrismaClient = await loadFirst(
    PRISMA_CANDIDATES,
    (m) => m.PrismaClient ?? m.default?.PrismaClient ?? (typeof m.default === 'function' ? m.default : null)
  );
  const bcrypt = await loadFirst(BCRYPT_CANDIDATES, (m) => m.default ?? m);

  const adapter = new PrismaPg({ connectionString });
  const prisma = new PrismaClient({ adapter });

  try {
    const hashed = await bcrypt.hash(ADMIN_PASSWORD, 10);

    const admin = await prisma.users.upsert({
      where: { phone: ADMIN_PHONE },
      update: {
        password_hash: hashed,
        role: 'admin',
        is_active: true,
        phone_verified_at: new Date(),
      },
      create: {
        full_name: 'Console Admin',
        phone: ADMIN_PHONE,
        email: 'console-admin@sparepartku.local',
        password_hash: hashed,
        role: 'admin',
        is_active: true,
        phone_verified_at: new Date(),
      },
    });

    console.log('');
    console.log('✅ ADMIN SIAP DIPAKAI');
    console.log('   Phone    :', admin.phone);
    console.log('   Password :', ADMIN_PASSWORD);
    console.log('   Role     :', admin.role);
    console.log('');
    console.log('Login di http://localhost:3001/login lalu buka /admin');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => fail(e?.message ?? e));