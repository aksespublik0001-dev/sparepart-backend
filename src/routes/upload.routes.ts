import { Router } from 'express';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import { authMiddleware } from '../middleware/auth.middleware';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { getDatabaseUrl } from '../env';

const CLOUD_NAME = process.env.CLOUDINARY_CLOUD_NAME || 'r2izogq7';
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

/* ===================================================================
   UPLOAD GAMBAR PRODUK
   POST /api/admin/products/:id/image
   =================================================================== */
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

/* ===================================================================
   HAPUS GAMBAR PRODUK
   DELETE /api/admin/products/:id/image
   =================================================================== */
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

/* ===================================================================
   UPLOAD LOGO TOKO
   POST /api/admin/store-settings/logo
   =================================================================== */
r.post('/admin/store-settings/logo', authMiddleware, adminOnly, upload.single('image'), async (req: any, res: any) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Tidak ada file gambar' });

    // Upload ke Cloudinary folder 'sparepart-store-logo'
    const uploadResult = await new Promise<any>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: 'sparepart-store-logo',
          resource_type: 'image',
          transformation: [
            { width: 400, crop: 'limit' },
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

    // Update store_settings (singleton) — harus sudah ada baris (simpan form dulu)
    const existing = await prisma.store_settings.findFirst();
    if (!existing) {
      return res.status(400).json({
        error: 'Simpan pengaturan toko dulu (nama, alamat, kota, provinsi) sebelum upload logo',
      });
    }

    // Hapus logo lama dari Cloudinary jika ada
    if (existing.logo_url) {
      const oldPublicId = extractPublicIdFromUrl(existing.logo_url);
      if (oldPublicId) {
        try {
          await cloudinary.uploader.destroy(oldPublicId);
        } catch (err) {
          console.warn('[upload] Gagal hapus logo lama:', (err as Error).message);
        }
      }
    }

    await prisma.store_settings.update({
      where: { id: existing.id },
      data: { logo_url: image_url, updated_at: new Date() },
    });

    res.json({
      message: 'Logo toko diunggah ke Cloudinary',
      image_url,
    });
  } catch (e: any) {
    console.error('[upload] Error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

/* ===================================================================
   HAPUS LOGO TOKO
   DELETE /api/admin/store-settings/logo
   =================================================================== */
r.delete('/admin/store-settings/logo', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const existing = await prisma.store_settings.findFirst();
    if (!existing) return res.status(404).json({ error: 'Pengaturan toko tidak ditemukan' });

    if (existing.logo_url) {
      const publicId = extractPublicIdFromUrl(existing.logo_url);
      if (publicId) {
        try {
          await cloudinary.uploader.destroy(publicId);
        } catch (err) {
          console.warn('[upload] Gagal hapus logo dari Cloudinary:', (err as Error).message);
        }
      }
    }

    await prisma.store_settings.update({
      where: { id: existing.id },
      data: { logo_url: null, updated_at: new Date() },
    });

    res.json({ message: 'Logo toko dihapus' });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default r;