import prisma from '../utils/prisma';

export const generateOtp = async (phone: string, purpose: 'register' | 'reset_password') => {
  // Generate 6 digit OTP random
  const code = Math.floor(100000 + Math.random() * 900000).toString();

  // Expire 5 menit dari sekarang
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

  // Simpan ke database
  await prisma.otp_codes.create({
    data: {
      phone,
      code,
      purpose,
      expires_at: expiresAt,
    },
  });

  // MOCK: Log ke console (nanti diganti dengan WA gateway)
  console.log('========================================');
  console.log(`[MOCK OTP] Phone: ${phone}`);
  console.log(`[MOCK OTP] Code: ${code}`);
  console.log(`[MOCK OTP] Purpose: ${purpose}`);
  console.log(`[MOCK OTP] Expires: ${expiresAt.toISOString()}`);
  console.log('========================================');

  return { code, expiresAt };
};

export const verifyOtp = async (phone: string, code: string, purpose: 'register' | 'reset_password') => {
  // Cari OTP yang belum dipakai, belum expired, untuk purpose yang sama
  const otp = await prisma.otp_codes.findFirst({
    where: {
      phone,
      code,
      purpose,
      is_used: false,
      expires_at: {
        gt: new Date(),
      },
    },
    orderBy: {
      created_at: 'desc',
    },
  });

  if (!otp) {
    return { success: false, message: 'Kode OTP tidak valid atau sudah expired' };
  }

  // Tandai sebagai sudah dipakai
  await prisma.otp_codes.update({
    where: { id: otp.id },
    data: { is_used: true },
  });

  return { success: true, message: 'OTP verified' };
};