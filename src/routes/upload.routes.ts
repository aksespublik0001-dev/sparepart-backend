import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { v4 as uuidv4 } from 'uuid';
import { authMiddleware } from '../middleware/auth.middleware';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { getDatabaseUrl } from '../env';

const adapter = new PrismaPg({ connectionString: getDatabaseUrl() });
const prisma: any = new PrismaClient({ adapter });

const r = Router();

/* ===================================================================
   SERVERLESS-SAFE UPLOAD DIR
   - Development: ./public/uploads/products (persisten di disk lokal)
   - Production (Vercel): /tmp/uploads/products (writable, tapi TIDAK persisten)
   =================================================================== */
const IS_SERVERLESS = process.env.NODE_ENV === 'production';
const UPLOAD_DIR = IS_SERVERLESS
  ? path.join('/tmp', 'uploads', 'products')
  : path.join(process.cwd(), 'public', 'uploads', 'products');

/**
 * Lazy mkdir — hanya dipanggil saat upload, bukan saat module load.
 * Ini mencegah crash `ENOENT` di Vercel saat cold start.
 */
function ensureUploadDir(): void {
  try {
    if (!fs.existsSync(UPLOAD_DIR)) {
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    }
  } catch (err) {
    console.warn('[upload] Could not create upload dir:', (err as Error).message);
  }
}

/**
 * Best-effort file delete — di serverless, file lama mungkin sudah hilang
 * saat cold start. Jangan sampai error ini crash request.
 */
function safeUnlink(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch (err) {
    console.warn('[upload] Could not delete old file:', (err as Error).message);
  }
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    ensureUploadDir(); // ✅ Buat folder LAZY, bukan saat module load
    cb(null, UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${uuidv4()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Hanya file gambar (JPG, PNG, WEBP) yang diperbolehkan'));
  },
});

const adminOnly = (req: any, res: any, next: any) => {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Khusus admin' });
  next();
};

/* ===================================================================
   UPLOAD GAMBAR PRODUK
   =================================================================== */
r.post('/admin/products/:id/image', authMiddleware, adminOnly, upload.single('image'), async (req: any, res: any) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Tidak ada file gambar' });

    const product = await prisma.products.findUnique({ where: { id: req.params.id } });
    if (!product) {
      // Bersihkan file yang terlanjur di-upload
      safeUnlink(path.join(UPLOAD_DIR, req.file.filename));
      return res.status(404).json({ error: 'Produk tidak ditemukan' });
    }

    // Hapus gambar lama (best-effort, tidak crash kalau gagal)
    if (product.image_url) {
      const oldPath = IS_SERVERLESS
        ? path.join('/tmp', 'public', product.image_url)
        : path.join(process.cwd(), 'public', product.image_url);
      safeUnlink(oldPath);
    }

    const image_url = `/uploads/products/${req.file.filename}`;
    const updated = await prisma.products.update({
      where: { id: req.params.id },
      data: { image_url, updated_at: new Date() },
    });

    res.json({ message: 'Gambar produk diunggah', product: updated });
  } catch (e: any) {
    if (req.file) safeUnlink(path.join(UPLOAD_DIR, req.file.filename));
    res.status(500).json({ error: e.message });
  }
});

/* ===================================================================
   HAPUS GAMBAR PRODUK
   =================================================================== */
r.delete('/admin/products/:id/image', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const product = await prisma.products.findUnique({ where: { id: req.params.id } });
    if (!product) return res.status(404).json({ error: 'Produk tidak ditemukan' });

    if (product.image_url) {
      const p = IS_SERVERLESS
        ? path.join('/tmp', 'public', product.image_url)
        : path.join(process.cwd(), 'public', product.image_url);
      safeUnlink(p);
    }

    await prisma.products.update({
      where: { id: req.params.id },
      data: { image_url: null, updated_at: new Date() },
    });
    res.json({ message: 'Gambar produk dihapus' });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default r;