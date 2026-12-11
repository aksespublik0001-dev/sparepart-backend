import { Router } from 'express';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import { authMiddleware } from '../middleware/auth.middleware';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { getDatabaseUrl } from '../env';

const CLOUD_NAME = process.env.CLOUDINARY_CLOUD_NAME || 'r2lzogq7';
const API_KEY = process.env.CLOUDINARY_API_KEY || '826914698598894';
const API_SECRET = process.env.CLOUDINARY_API_SECRET || 'ahiuCm1RgIA8qjs8BUwqFrUkPy4';

cloudinary.config({
  cloud_name: CLOUD_NAME,
  api_key: API_KEY,
  api_secret: API_SECRET,
});

console.log('[cloudinary] Config:', {
  cloud_name: CLOUD_NAME,
  source: process.env.CLOUDINARY_CLOUD_NAME ? 'env' : 'hardcode',
});

const adapter = new PrismaPg({ connectionString: getDatabaseUrl() });
const prisma: any = new PrismaClient({ adapter });

const r = Router();

const storage = multer.memoryStorage();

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

function extractPublicIdFromUrl(url: string): string | null {
  if (!url || !url.includes('res.cloudinary.com')) return null;
  try {
    const match = url.match(/\/upload\/(?:v\d+\/)?(.+)\.\w+$/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

r.post('/admin/products/:id/image', authMiddleware, adminOnly, upload.single('image'), async (req: any, res: any) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Tidak ada file gambar' });

    const product = await prisma.products.findUnique({ where: { id: req.params.id } });
    if (!product) return res.status(404).json({ error: 'Produk tidak ditemukan' });

    if (product.image_url) {
      const oldPublicId = extractPublicIdFromUrl(product.image_url);
      if (oldPublicId) {
        try {
          await cloudinary.uploader.destroy(oldPublicId);
        } catch (err) {
          console.warn('[upload] Gagal hapus gambar lama:', (err as Error).message);
        }
      }
    }

    const uploadResult = await new Promise<any>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: 'sparepart-products',
          resource_type: 'image',
          transformation: [
            { width: 800, crop: 'limit' },
            { quality: 'auto', fetch_format: 'auto' },
          ],
        },
        (error, result) => {
          if (error) reject(error);
          else resolve(result);
        }
      );
      stream.end(req.file.buffer);
    });

    const image_url = uploadResult.secure_url;
    const updated = await prisma.products.update({
      where: { id: req.params.id },
      data: { image_url, updated_at: new Date() },
    });

    res.json({
      message: 'Gambar produk diunggah ke Cloudinary',
      product: updated,
      image_url,
    });
  } catch (e: any) {
    console.error('[upload] Error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

r.delete('/admin/products/:id/image', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const product = await prisma.products.findUnique({ where: { id: req.params.id } });
    if (!product) return res.status(404).json({ error: 'Produk tidak ditemukan' });

    if (product.image_url) {
      const publicId = extractPublicIdFromUrl(product.image_url);
      if (publicId) {
        try {
          await cloudinary.uploader.destroy(publicId);
        } catch (err) {
          console.warn('[upload] Gagal hapus dari Cloudinary:', (err as Error).message);
        }
      }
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