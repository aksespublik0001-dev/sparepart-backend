import './env'; // ⚠️ WAJIB baris pertama: memuat DATABASE_URL sebelum route membuat koneksi

import express from 'express';
import cors from 'cors';
import path from 'path';

import authRoutes from './routes/auth.routes';
import adminRoutes from './routes/admin.routes';
import ordersRoutes from './routes/orders.routes';
import publicRoutes from './routes/public.routes';
import adminV2Routes from './routes/admin-v2.routes';
import regionRoutes from './routes/region.routes';
import paymentRoutes from './routes/payment.routes';
import checkoutRoutes from './routes/checkout.routes';
import uploadRoutes from './routes/upload.routes';
import storeSettingsRoutes from './routes/store-settings.routes';
import returnsRoutes from './routes/returns.routes';
import chatRoutes from './routes/chat.routes';

const app = express();
const PORT = process.env.PORT || 3000;

// ---------- Global Middleware ----------
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// ---------- Static Files (gambar produk, dll) ----------
app.use('/uploads', express.static(path.join(process.cwd(), 'public', 'uploads')));

// ---------- Health Check ----------
app.get('/', (req, res) => {
  res.json({ message: 'Sparepart Online API is running!' });
});

// ---------- Routes (urut: spesifik → umum) ----------
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api', checkoutRoutes);
app.use('/api', uploadRoutes);
app.use('/api', adminV2Routes);
app.use('/api', regionRoutes);
app.use('/api', paymentRoutes);
app.use('/api/orders', ordersRoutes);
app.use('/api', publicRoutes);
app.use('/api/returns', returnsRoutes);
app.use('/api', storeSettingsRoutes);
app.use('/api/chat', chatRoutes);

// ---------- Fallback 404 ----------
app.use((req, res) => {
  res.status(404).json({ error: 'Endpoint tidak ditemukan', path: req.path });
});

// ---------- Listen hanya saat development (Vercel = serverless, tidak boleh listen) ----------
if (process.env.NODE_ENV !== 'production') {
  app.listen(PORT, () => {
    console.log(`✅ Server running on http://localhost:${PORT}`);
    console.log(`   Static files: /uploads → public/uploads`);
  });
}

// ---------- Export app untuk Vercel serverless ----------
export default app;