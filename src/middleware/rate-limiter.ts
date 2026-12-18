import rateLimit from 'express-rate-limit';

export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 menit
  max: 5, // Max 5 request per IP
  standardHeaders: true, // Return rate limit info di header
  legacyHeaders: false,
  message: { 
    error: 'Terlalu banyak percobaan login. Silakan coba lagi dalam 15 menit.' 
  },
  statusCode: 429,
});