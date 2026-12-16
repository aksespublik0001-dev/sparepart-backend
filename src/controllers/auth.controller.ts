import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import prisma from '../utils/prisma';
import { generateOtp, verifyOtp } from '../services/otp.service';
import { AuthRequest } from '../middleware/auth.middleware';

// ============================================
// STEP 1: Register
// ============================================
export const register = async (req: Request, res: Response) => {
  try {
    const {
      full_name, phone, email, password,
      address, city, province, postal_code,
      province_id, city_id, district_id, district,
    } = req.body;

    if (!full_name?.trim()) return res.status(400).json({ error: 'Nama lengkap wajib diisi' });
    if (!phone?.trim()) return res.status(400).json({ error: 'Nomor HP wajib diisi' });
    if (!password) return res.status(400).json({ error: 'Password wajib diisi' });
    if (password.length < 6) return res.status(400).json({ error: 'Password minimal 6 karakter' });
    if (!address?.trim()) return res.status(400).json({ error: 'Alamat lengkap wajib diisi' });
    if (!city?.trim()) return res.status(400).json({ error: 'Kota wajib diisi' });

    const cleanPhone = phone.trim().replace(/\D/g, '');
    const cleanEmail = email?.trim() || null;

    if (cleanPhone.length < 10 || cleanPhone.length > 15) {
      return res.status(400).json({ error: 'Nomor HP tidak valid (10-15 digit)' });
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Format email tidak valid' });
    }

    const existingPhone = await prisma.users.findUnique({ where: { phone: cleanPhone } });
    if (existingPhone) return res.status(409).json({ error: 'Nomor HP sudah terdaftar' });

    if (cleanEmail) {
      const existingEmail = await prisma.users.findUnique({ where: { email: cleanEmail } });
      if (existingEmail) return res.status(409).json({ error: 'Email sudah terdaftar' });
    }

    const password_hash = await bcrypt.hash(password, 10);

    const result = await prisma.$transaction(async (tx) => {
      const user = await tx.users.create({
        data: {
          full_name: full_name.trim(),
          phone: cleanPhone,
          email: cleanEmail,
          password_hash,
          role: 'customer',
          is_active: true,
        },
      });
      if (!user?.id) throw new Error('Gagal membuat user');

      const addressRecord = await tx.addresses.create({
        data: {
          user_id: user.id,
          label: 'Alamat Utama',
          recipient_name: full_name.trim(),
          phone: cleanPhone,
          address: address.trim(),
          city: city.trim(),
          province: province?.trim() || null,
          postal_code: postal_code?.trim() || null,
          district: district?.trim() || null,
          province_id: province_id || null,
          city_id: city_id || null,
          district_id: district_id || null,
          is_default: true,
        },
      });
      if (!addressRecord?.id) throw new Error('Gagal membuat alamat');

      return { user, address: addressRecord };
    });

    try {
      await generateOtp(cleanPhone, 'register');
    } catch (otpError) {
      console.error('OTP generation failed:', otpError);
    }

    return res.status(201).json({
      message: 'Registrasi berhasil. Kode OTP telah dikirim ke No HP Anda.',
      user_id: result.user.id,
      phone: cleanPhone,
    });
  } catch (error: any) {
    console.error('Register error:', error);
    if (error.code === 'P2002') return res.status(409).json({ error: 'Nomor HP atau email sudah terdaftar' });
    if (error.message?.includes('Gagal membuat')) return res.status(500).json({ error: error.message });
    return res.status(500).json({ error: 'Terjadi kesalahan server. Silakan coba lagi.' });
  }
};

// ============================================
// STEP 2: Verifikasi OTP
// ============================================
export const verifyOtpCode = async (req: Request, res: Response) => {
  try {
    const { phone, code } = req.body;
    if (!phone?.trim() || !code?.trim()) {
      return res.status(400).json({ error: 'Nomor HP dan kode OTP wajib diisi' });
    }
    const cleanPhone = phone.trim().replace(/\D/g, '');
    const cleanCode = code.trim();

    const result = await verifyOtp(cleanPhone, cleanCode, 'register');
    if (!result.success) return res.status(400).json({ error: result.message });

    const user = await prisma.users.findUnique({ where: { phone: cleanPhone } });
    if (!user) return res.status(404).json({ error: 'User tidak ditemukan' });

    await prisma.users.update({
      where: { id: user.id },
      data: { phone_verified_at: new Date() },
    });

    return res.json({ message: 'Verifikasi berhasil! Akun Anda aktif dan siap dipakai.', user_id: user.id });
  } catch (error) {
    console.error('Verify OTP error:', error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// ============================================
// STEP 3: Login
// ============================================
export const login = async (req: Request, res: Response) => {
  try {
    const { phone, email, password } = req.body;
    const identifier: string = (phone?.trim() || email?.trim() || '');

    if (!identifier || !password) {
      return res.status(400).json({ error: 'Nomor HP/email dan password wajib diisi' });
    }

    const isEmail = identifier.includes('@');
    const cleanEmail = isEmail ? identifier.toLowerCase() : '';
    const cleanPhone = isEmail ? '' : identifier.replace(/\D/g, '');

    if (isEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Format email tidak valid' });
    }
    if (!isEmail && (cleanPhone.length < 9 || cleanPhone.length > 15)) {
      return res.status(400).json({ error: 'Nomor HP tidak valid (9-15 digit)' });
    }

    const user = isEmail
      ? await prisma.users.findUnique({ where: { email: cleanEmail } })
      : await prisma.users.findUnique({ where: { phone: cleanPhone } });

    if (!user) return res.status(401).json({ error: 'Nomor HP/email atau password salah' });
    if (!user.is_active) return res.status(403).json({ error: 'Akun dinonaktifkan. Hubungi admin.' });

    const validPassword = await bcrypt.compare(password, user.password_hash);
    if (!validPassword) return res.status(401).json({ error: 'Nomor HP/email atau password salah' });

    const token = jwt.sign(
      { id: user.id, phone: user.phone, role: user.role },
      process.env.JWT_SECRET || 'fallback-secret-key',
      { expiresIn: '7d' }
    );

    return res.json({
      message: 'Login berhasil',
      token,
      user: {
        id: user.id,
        full_name: user.full_name,
        phone: user.phone,
        email: user.email,
        role: user.role,
        phone_verified: !!user.phone_verified_at,
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// ============================================
// STEP 4: Get Profile
// ============================================
export const getProfile = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Token tidak valid' });

    const user = await prisma.users.findUnique({
      where: { id: userId },
      include: { addresses: { orderBy: { is_default: 'desc' } } },
    });
    if (!user) return res.status(404).json({ error: 'User tidak ditemukan' });

    return res.json({
      user: {
        id: user.id,
        full_name: user.full_name,
        phone: user.phone,
        email: user.email,
        role: user.role,
        is_active: user.is_active,
        phone_verified: !!user.phone_verified_at,
        created_at: user.created_at,
      },
      addresses: user.addresses,
    });
  } catch (error) {
    console.error('Get profile error:', error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// ============================================
// STEP 5: Forgot Password - kirim OTP reset
// ============================================
export const forgotPassword = async (req: Request, res: Response) => {
  try {
    const { phone } = req.body;
    if (!phone?.trim()) return res.status(400).json({ error: 'Nomor HP wajib diisi' });

    const cleanPhone = phone.trim().replace(/\D/g, '');
    if (cleanPhone.length < 9 || cleanPhone.length > 15) {
      return res.status(400).json({ error: 'Nomor HP tidak valid (9-15 digit)' });
    }

    const user = await prisma.users.findUnique({ where: { phone: cleanPhone } });
    if (!user) return res.status(404).json({ error: 'Nomor HP tidak terdaftar' });
    if (!user.is_active) return res.status(403).json({ error: 'Akun dinonaktifkan. Hubungi admin.' });

    await generateOtp(cleanPhone, 'reset_password');

    return res.json({
      message: 'Kode OTP telah dikirim ke nomor HP Anda.',
      phone: cleanPhone,
    });
  } catch (error) {
    console.error('Forgot password error:', error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// ============================================
// STEP 6: Reset Password - verifikasi OTP + set password baru
// ============================================
export const resetPassword = async (req: Request, res: Response) => {
  try {
    const { phone, code, new_password } = req.body;

    if (!phone?.trim()) return res.status(400).json({ error: 'Nomor HP wajib diisi' });
    if (!code?.trim()) return res.status(400).json({ error: 'Kode OTP wajib diisi' });
    if (!new_password) return res.status(400).json({ error: 'Password baru wajib diisi' });
    if (new_password.length < 6) return res.status(400).json({ error: 'Password minimal 6 karakter' });

    const cleanPhone = phone.trim().replace(/\D/g, '');
    const cleanCode = code.trim();

    const result = await verifyOtp(cleanPhone, cleanCode, 'reset_password');
    if (!result.success) return res.status(400).json({ error: result.message });

    const user = await prisma.users.findUnique({ where: { phone: cleanPhone } });
    if (!user) return res.status(404).json({ error: 'User tidak ditemukan' });

    const password_hash = await bcrypt.hash(new_password, 10);
    await prisma.users.update({
      where: { id: user.id },
      data: { password_hash },
    });

    return res.json({ message: 'Password berhasil direset. Silakan login dengan password baru.' });
  } catch (error) {
    console.error('Reset password error:', error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};