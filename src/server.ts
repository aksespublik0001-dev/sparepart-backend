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
app.use('/api/auth', authRoutes);     // register, verify-otp, login, me
app.use('/api/admin', adminRoutes);   // master data + orders (khusus admin, lama)
app.use('/api', checkoutRoutes);      // checkout + ganti kurir oleh customer (ongkir hitung ulang per kota)
app.use('/api', uploadRoutes);        // upload/hapus gambar produk (admin only)
app.use('/api', adminV2Routes);       // admin v2: users, couriers CRUD, override ongkir, returns, profile, cancel
app.use('/api', regionRoutes);        // master wilayah (provinsi/kota/kecamatan) + tarif kurir per kota + coverage
app.use('/api', paymentRoutes);       // metode pembayaran + konfirmasi customer + admin payment-methods CRUD
app.use('/api/orders', ordersRoutes); // orders (khusus customer login)
app.use('/api', publicRoutes);        // katalog publik (tanpa login)

// ---------- Fallback 404 ----------
app.use((req, res) => {
  res.status(404).json({ error: 'Endpoint tidak ditemukan', path: req.path });
});

app.listen(PORT, () => {
  console.log(`✅ Server running on http://localhost:${PORT}`);
  console.log(`   Routes loaded: auth, admin, checkout, upload, admin-v2, regions, payment, orders, public`);
  console.log(`   Static files: /uploads → public/uploads`);
});
// Untuk Vercel serverless
export default app;