import { Router } from 'express';
import prisma from '../utils/prisma';
import { authMiddleware } from '../middleware/auth.middleware';
import { migrateCourierRatesToCities } from '../services/region-migrate.service';

const r = Router();

// Guard admin lokal (tidak bergantung pada export middleware lain)
const adminOnly = (req: any, res: any, next: any) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Akses admin diperlukan' });
  }
  next();
};

// ---------- PUBLIC ----------
r.get('/regions/provinces', async (_req, res) => {
  const provinces = await prisma.provinces.findMany({ orderBy: { name: 'asc' } });
  res.json({ provinces });
});

r.get('/regions/cities', async (req, res) => {
  const province_id = String(req.query.province_id ?? '');
  const where = province_id ? { province_id } : {};
  const cities = await prisma.cities.findMany({ where, orderBy: { name: 'asc' } });
  res.json({ cities });
});

r.get('/regions/districts', async (req, res) => {
  const city_id = String(req.query.city_id ?? '');
  const where = city_id ? { city_id } : {};
  const districts = await prisma.districts.findMany({ where, orderBy: { name: 'asc' } });
  res.json({ districts });
});

// Coverage: kurir aktif untuk sebuah kota (by id, atau by nama provinsi+kota)
r.get('/regions/coverage', async (req, res) => {
  let city_id = String(req.query.city_id ?? '');
  if (!city_id) {
    const provName = String(req.query.province ?? '').trim();
    const cityName = String(req.query.city ?? '').trim();
    if (provName && cityName) {
      const prov = await prisma.provinces.findFirst({ where: { name: { equals: provName, mode: 'insensitive' } } });
      if (prov) {
        const city = await prisma.cities.findFirst({ where: { province_id: prov.id, name: { equals: cityName, mode: 'insensitive' } } });
        if (city) city_id = city.id;
      }
    }
  }
  if (!city_id) return res.json({ covered: false, rates: [] });

  const rates = await prisma.courier_rates.findMany({
    where: { city_id, is_active: true },
    include: { couriers: { select: { id: true, name: true, type: true, is_active: true } } },
  });
  const active = rates.filter((x) => x.couriers?.is_active);
  const mapped = active.map((x) => ({ ...x, courier: x.couriers }));
  res.json({ covered: mapped.length > 0, city_id, rates: mapped });
});

// ---------- ADMIN: master wilayah ----------
r.post('/regions/provinces', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const name = String(req.body.name ?? '').trim();
    if (!name) return res.status(400).json({ error: 'Nama provinsi wajib' });
    const p = await prisma.provinces.create({ data: { name } });
    res.status(201).json({ province: p });
  } catch (e: any) { res.status(409).json({ error: 'Provinsi sudah ada' }); }
});

r.delete('/regions/provinces/:id', authMiddleware, adminOnly, async (req: any, res: any) => {
  await prisma.provinces.delete({ where: { id: req.params.id } }).catch(() => {});
  res.json({ message: 'Provinsi dihapus' });
});

r.post('/regions/cities', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const { province_id, name } = req.body;
    if (!province_id || !String(name ?? '').trim()) return res.status(400).json({ error: 'Provinsi & nama kota wajib' });
    const c = await prisma.cities.create({ data: { province_id, name: String(name).trim() } });
    res.status(201).json({ city: c });
  } catch (e: any) { res.status(409).json({ error: 'Kota sudah ada di provinsi ini' }); }
});

r.delete('/regions/cities/:id', authMiddleware, adminOnly, async (req: any, res: any) => {
  await prisma.cities.delete({ where: { id: req.params.id } }).catch(() => {});
  res.json({ message: 'Kota dihapus' });
});

r.post('/regions/districts', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const { city_id, name } = req.body;
    if (!city_id || !String(name ?? '').trim()) return res.status(400).json({ error: 'Kota & nama kecamatan wajib' });
    const d = await prisma.districts.create({ data: { city_id, name: String(name).trim() } });
    res.status(201).json({ district: d });
  } catch (e: any) { res.status(409).json({ error: 'Kecamatan sudah ada di kota ini' }); }
});

r.delete('/regions/districts/:id', authMiddleware, adminOnly, async (req: any, res: any) => {
  await prisma.districts.delete({ where: { id: req.params.id } }).catch(() => {});
  res.json({ message: 'Kecamatan dihapus' });
});

// ---------- ADMIN: kurir per kota ----------
r.get('/regions/city-rates/:cityId', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const rates = await prisma.courier_rates.findMany({
      where: { city_id: req.params.cityId },
      include: { couriers: true },
      orderBy: { created_at: 'asc' },
    });
    const mapped = rates.map((r: any) => ({ ...r, courier: r.couriers }));
    res.json({ rates: mapped });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

r.post('/regions/city-rates', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const { city_id, courier_id, price_per_kg, eta_days } = req.body;
    if (!city_id || !courier_id) return res.status(400).json({ error: 'Kota & kurir wajib' });
    const rate = await prisma.courier_rates.upsert({
      where: { city_id_courier_id: { city_id, courier_id } },
      update: { price_per_kg: Number(price_per_kg) || 10000, eta_days: Number(eta_days) || 2, is_active: true },
      create: { city_id, courier_id, price_per_kg: Number(price_per_kg) || 10000, eta_days: Number(eta_days) || 2, is_active: true },
    });
    res.json({ rate });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

r.put('/regions/city-rates/:id', authMiddleware, adminOnly, async (req: any, res: any) => {
  const { price_per_kg, eta_days, is_active } = req.body;
  const rate = await prisma.courier_rates.update({
    where: { id: req.params.id },
    data: {
      ...(price_per_kg !== undefined ? { price_per_kg: Number(price_per_kg) } : {}),
      ...(eta_days !== undefined ? { eta_days: Number(eta_days) } : {}),
      ...(is_active !== undefined ? { is_active: !!is_active } : {}),
    },
  });
  res.json({ rate });
});

r.delete('/regions/city-rates/:id', authMiddleware, adminOnly, async (req: any, res: any) => {
  await prisma.courier_rates.delete({ where: { id: req.params.id } }).catch(() => {});
  res.json({ message: 'Tarif kurir dihapus' });
});

// ---------- ADMIN: migrasi 3B ----------
r.post('/regions/migrate', authMiddleware, adminOnly, async (_req: any, res: any) => {
  try {
    const result = await migrateCourierRatesToCities();
    res.json({ message: `Migrasi selesai: ${result.created} tarif dibuat, ${result.skipped} dilewati.`, ...result });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

export default r;