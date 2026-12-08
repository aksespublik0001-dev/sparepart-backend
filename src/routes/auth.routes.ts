import { Router } from 'express';
import { register, verifyOtpCode, login, getProfile } from '../controllers/auth.controller';
import { authMiddleware } from '../middleware/auth.middleware';

const router = Router();

router.post('/register', register);
router.post('/verify-otp', verifyOtpCode);
router.post('/login', login);

// Route terproteksi — butuh token
router.get('/me', authMiddleware, getProfile);

export default router;