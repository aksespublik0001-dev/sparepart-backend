import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './src/generated/prisma/client';
import bcrypt from 'bcryptjs';

// ============================================
// Inisialisasi Prisma dengan Driver Adapter
// ============================================
const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL,
});

const prisma = new PrismaClient({ adapter });

// ============================================
// Fungsi utama: buat user admin
// ============================================
async function main() {
  const adminPhone = '081111111111';
  const adminEmail = 'admin@sparepart.com';
  const adminPassword = 'admin123';

  // Cek apakah admin sudah ada
  const existing = await prisma.users.findUnique({
    where: { phone: adminPhone },
  });

  if (existing) {
    console.log('⚠️  Admin sudah ada:', existing.full_name);
    console.log('   Phone:', existing.phone);
    console.log('   Role:', existing.role);
    await prisma.$disconnect();
    return;
  }

  // Hash password
  const password_hash = await bcrypt.hash(adminPassword, 10);

  // Buat user admin
  const admin = await prisma.users.create({
    data: {
      full_name: 'Admin Sparepart',
      phone: adminPhone,
      email: adminEmail,
      password_hash,
      role: 'admin',
      is_active: true,
      phone_verified_at: new Date(),
    },
  });

  console.log('✅ Admin berhasil dibuat!');
  console.log('   ID:', admin.id);
  console.log('   Nama:', admin.full_name);
  console.log('   Phone:', admin.phone);
  console.log('   Email:', admin.email);
  console.log('   Role:', admin.role);
  console.log('   Password:', adminPassword);
  console.log('');
  console.log('📝 Simpan kredensial ini:');
  console.log('   Phone:', adminPhone);
  console.log('   Password:', adminPassword);

  await prisma.$disconnect();
}

// ============================================
// Jalankan
// ============================================
main().catch((e) => {
  console.error('❌ Error:', e.message);
  process.exit(1);
});