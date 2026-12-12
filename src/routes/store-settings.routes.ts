import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { getDatabaseUrl } from '../env';

const adapter = new PrismaPg({ connectionString: getDatabaseUrl() });
const prisma: any = new PrismaClient({ adapter });

const r = Router();

const adminOnly = (req: any, res: any, next: any) => {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Khusus admin' });
  next();
};

/* ===================================================================
   GET /api/store-settings  (PUBLIC)
   Ambil data toko — dipakai frontend untuk invoice, footer, retur, dll.
   =================================================================== */
r.get('/store-settings', async (_req: any, res: any) => {
  try {
    const data = await prisma.store_settings.findFirst();
    if (!data) {
      return res.json({
        store_settings: {
          store_name: 'SparepartKu',
          address: '',
          city: '',
          province: '',
          postal_code: '',
          phone: '',
          email: '',
          operating_hours: '',
          logo_url: '',
          description: '',
        },
      });
    }
    res.json({ store_settings: data });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/* ===================================================================
   PUT /api/store-settings  (ADMIN ONLY)
   Singleton: kalau belum ada baris → create; kalau sudah ada → update.
   Tidak pakai UUID hardcoded — biarkan DB generate id.
   =================================================================== */
r.put('/store-settings', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const {
      store_name, address, city, province,
      postal_code, phone, email, operating_hours,
      logo_url, description,
    } = req.body || {};

    if (!store_name?.trim()) return res.status(400).json({ error: 'Nama toko wajib diisi' });
    if (!address?.trim()) return res.status(400).json({ error: 'Alamat wajib diisi' });
    if (!city?.trim()) return res.status(400).json({ error: 'Kota wajib diisi' });
    if (!province?.trim()) return res.status(400).json({ error: 'Provinsi wajib diisi' });

    const data = {
      store_name: store_name.trim(),
      address: address.trim(),
      city: city.trim(),
      province: province.trim(),
      postal_code: postal_code?.trim() || null,
      phone: phone?.trim() || null,
      email: email?.trim() || null,
      operating_hours: operating_hours?.trim() || null,
      logo_url: logo_url?.trim() || null,
      description: description?.trim() || null,
    };

    // Singleton pattern: find first, create if missing, update if exists
    const existing = await prisma.store_settings.findFirst();
    const result = existing
      ? await prisma.store_settings.update({ where: { id: existing.id }, data })
      : await prisma.store_settings.create({ data });

    res.json({ store_settings: result });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default r;