import { Router } from 'express';
import { register, verifyOtpCode, login, getProfile, forgotPassword, resetPassword } from '../controllers/auth.controller';
import { authMiddleware } from '../middleware/auth.middleware';
import { loginLimiter } from '../middleware/rate-limiter';

const router = Router();

// Public routes dengan rate limiting
router.post('/register', loginLimiter, register);
router.post('/verify-otp', loginLimiter, verifyOtpCode);
router.post('/login', loginLimiter, login);
router.post('/forgot-password', loginLimiter, forgotPassword);
router.post('/reset-password', loginLimiter, resetPassword);

// Route terproteksi — butuh token (sudah aman dari brute force karena wajib auth)
router.get('/me', authMiddleware, getProfile);

export default router;