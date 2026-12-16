import { Router } from 'express';
import bcrypt from 'bcryptjs';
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

const safeUser = (u: any) => ({
  id: u.id, email: u.email, full_name: u.full_name, phone: u.phone, role: u.role,
  is_active: u.is_active, created_at: u.created_at, updated_at: u.updated_at, phone_verified_at: u.phone_verified_at,
  bank_name: u.bank_name ?? null, bank_account: u.bank_account ?? null, account_holder: u.account_holder ?? null,
});

const RETURN_FLOW: Record<string, string[]> = {
  requested: ['approved', 'rejected'],
  approved: ['refunded', 'rejected'],
  refunded: [],
  rejected: [],
};

const isFinalStatus = (s: string) => s === 'cancelled' || s === 'delivered';

async function resolveCityId(address: any): Promise<string | null> {
  if (address?.city_id) return address.city_id;
  const provName = String(address?.province ?? '').trim();
  const cityName = String(address?.city ?? '').trim();
  if (!provName || !cityName) return null;
  const prov = await prisma.provinces.findFirst({ where: { name: { equals: provName, mode: 'insensitive' } } });
  if (!prov) return null;
  const c = await prisma.cities.findFirst({ where: { province_id: prov.id, name: { equals: cityName, mode: 'insensitive' } } });
  return c?.id ?? null;
}

async function getCityRate(cityId: string | null, courierId: string): Promise<any | null> {
  if (!cityId) return null;
  const rate = await prisma.courier_rates.findUnique({
    where: { city_id_courier_id: { city_id: cityId, courier_id: courierId } },
    include: { couriers: true },
  });
  if (!rate || !rate.is_active || !rate.courier?.is_active) return null;
  return rate;
}

async function getCityRates(cityId: string | null): Promise<any[]> {
  if (!cityId) return [];
  const rates = await prisma.courier_rates.findMany({
    where: { city_id: cityId, is_active: true },
    include: { couriers: true },
  });
  return rates.filter((x: any) => x.courier?.is_active);
}

/* ===================================================================
   DEBUG & FIX CONSTRAINT KURIR
   =================================================================== */
r.get('/admin/couriers/constraints', authMiddleware, adminOnly, async (_req: any, res: any) => {
  try {
    const rows: any[] = await prisma.$queryRawUnsafe(`
      SELECT conname, pg_get_constraintdef(oid) AS constraint_def
      FROM pg_constraint WHERE conrelid = 'couriers'::regclass AND contype = 'c'
    `);
    res.json({ constraints: rows });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

r.post('/admin/couriers/fix-type', authMiddleware, adminOnly, async (_req: any, res: any) => {
  try {
    const exists: any[] = await prisma.$queryRawUnsafe(`
      SELECT 1 FROM pg_constraint WHERE conrelid = 'couriers'::regclass AND conname = 'couriers_type_check'
    `);
    if (exists.length === 0) return res.json({ message: 'Constraint couriers_type_check sudah tidak ada.' });
    await prisma.$queryRawUnsafe(`ALTER TABLE couriers DROP CONSTRAINT couriers_type_check`);
    res.json({ message: 'Constraint couriers_type_check berhasil di-drop.' });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

/* ===================================================================
   CUSTOMER LIST (admin)
   =================================================================== */
r.get('/admin/users', authMiddleware, adminOnly, async (_req: any, res: any) => {
  try {
    const users = await prisma.users.findMany({
      where: { role: 'customer' },
      orderBy: { created_at: 'desc' },
      include: {
        orders: { orderBy: { created_at: 'desc' }, select: { total_amount: true, status: true, created_at: true } },
        addresses: {
          orderBy: [{ is_default: 'desc' }, { created_at: 'asc' }],
          select: { id: true, label: true, recipient_name: true, phone: true, address: true, city: true, province: true, postal_code: true, is_default: true },
        },
      },
    });
    const data = users.map((u: any) => {
      const paid = (u.orders as any[]).filter((o) => o.status !== 'cancelled');
      const addresses = (u.addresses as any[]) ?? [];
      return {
        id: u.id, full_name: u.full_name, phone: u.phone, email: u.email ?? null, created_at: u.created_at,
        order_count: (u.orders as any[]).length,
        total_spent: paid.reduce((s: number, o: any) => s + Number(o.total_amount), 0),
        last_order_at: (u.orders as any[])[0]?.created_at ?? null,
        addresses, primary_address: addresses[0] ?? null,
        has_bank: !!(u.bank_name && u.bank_account && u.account_holder),
      };
    });
    res.json({ users: data });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

/* ===================================================================
   KURIR (publik + admin CRUD)
   =================================================================== */
r.get('/couriers', async (_req: any, res: any) => {
  try {
    const couriers = await prisma.couriers.findMany({ orderBy: { name: 'asc' } });
    res.json({ couriers });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

r.get('/admin/couriers', authMiddleware, adminOnly, async (_req: any, res: any) => {
  try {
    const couriers = await prisma.couriers.findMany({ orderBy: { name: 'asc' } });
    res.json({ couriers });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

r.post('/admin/couriers', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const { name, type, price_per_kg, rates } = req.body;
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'Nama kurir wajib diisi' });
    const courier = await prisma.couriers.create({
      data: {
        name: String(name).trim(),
        type: String(type || 'reguler'),
        price_per_kg: Number(price_per_kg) > 0 ? Number(price_per_kg) : 10000,
        rates: Array.isArray(rates) ? rates : [],
      },
    });
    res.status(201).json({ message: 'Kurir dibuat', courier });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

r.put('/admin/couriers/:id', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const { name, type, price_per_kg, rates } = req.body;
    const data: any = {};
    if (name !== undefined) data.name = String(name).trim();
    if (type !== undefined) data.type = String(type);
    if (price_per_kg !== undefined) data.price_per_kg = Number(price_per_kg);
    if (rates !== undefined) data.rates = Array.isArray(rates) ? rates : [];
    const courier = await prisma.couriers.update({ where: { id: req.params.id }, data });
    res.json({ message: 'Kurir diperbarui', courier });
  } catch { res.status(404).json({ error: 'Kurir tidak ditemukan' }); }
});

r.delete('/admin/couriers/:id', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    await prisma.couriers.delete({ where: { id: req.params.id } });
    res.json({ message: 'Kurir dihapus' });
  } catch { res.status(409).json({ error: 'Kurir masih dipakai oleh order, tidak bisa dihapus' }); }
});

/* ===================================================================
   ORDER — OVERRIDE ONGKIR (admin)
   =================================================================== */
r.put('/admin/orders/:id/shipping', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const shipping = Number(req.body.shipping_cost);
    if (!Number.isFinite(shipping) || shipping < 0) return res.status(400).json({ error: 'shipping_cost tidak valid' });
    const order = await prisma.orders.findUnique({ where: { id: req.params.id } });
    if (!order) return res.status(404).json({ error: 'Order tidak ditemukan' });
    if (isFinalStatus(order.status)) {
      return res.status(400).json({ error: 'Order sudah final (dibatalkan / selesai) — ongkir tidak dapat diubah lagi.' });
    }
    const updated = await prisma.orders.update({
      where: { id: order.id },
      data: { shipping_cost: shipping, total_amount: Number(order.subtotal) + shipping },
    });
    res.json({ message: 'Ongkir diperbarui', order: updated });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

/* ===================================================================
   ORDER — CANCEL OLEH ADMIN (hanya pending, alasan wajib)
   =================================================================== */
r.put('/admin/orders/:id/cancel', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const reason = req.body?.reason ? String(req.body.reason).trim() : '';
    if (!reason) return res.status(400).json({ error: 'Alasan pembatalan wajib diisi' });

    const order = await prisma.orders.findUnique({ where: { id: req.params.id } });
    if (!order) return res.status(404).json({ error: 'Order tidak ditemukan' });
    if (order.status !== 'pending') {
      return res.status(400).json({ error: 'Hanya order MENUNGGU BAYAR yang dapat dibatalkan.' });
    }

    const updated = await prisma.orders.update({
      where: { id: order.id },
      data: {
        status: 'cancelled',
        updated_at: new Date(),
        order_status_history: {
          create: { old_status: 'pending', new_status: 'cancelled', changed_by: req.user.id, notes: `Dibatalkan admin: ${reason}` },
        },
      },
    });
    res.json({ message: 'Order dibatalkan', order: updated });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

/* ===================================================================
   ORDER — RIWAYAT STATUS (admin)
   =================================================================== */
r.get('/admin/orders/:id/history', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const history = await prisma.order_status_history.findMany({
      where: { order_id: req.params.id },
      orderBy: { changed_at: 'asc' },
    });
    res.json({ history });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

/* ===================================================================
   ORDER — CANCEL OLEH CUSTOMER (hanya order miliknya, hanya pending)
   =================================================================== */
r.put('/orders/:id/cancel', authMiddleware, async (req: any, res: any) => {
  try {
    const order = await prisma.orders.findFirst({ where: { id: req.params.id, user_id: req.user.id } });
    if (!order) return res.status(404).json({ error: 'Order tidak ditemukan' });
    if (order.status !== 'pending') {
      return res.status(400).json({ error: 'Order yang sudah dibayar tidak dapat dibatalkan.' });
    }
    const reason = req.body?.reason ? String(req.body.reason).trim() : '';
    const updated = await prisma.orders.update({
      where: { id: order.id },
      data: {
        status: 'cancelled',
        updated_at: new Date(),
        order_status_history: {
          create: { old_status: 'pending', new_status: 'cancelled', changed_by: req.user.id, notes: reason ? `Dibatalkan customer: ${reason}` : 'Dibatalkan customer' },
        },
      },
    });
    res.json({ message: 'Order dibatalkan', order: updated });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

/* ===================================================================
   ORDER — SET KURIR (admin pilih kurir, ongkir auto-recalculate)
   =================================================================== */
r.put('/admin/orders/:id/courier', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const { courier_id } = req.body;

    const order = await prisma.orders.findUnique({
      where: { id: req.params.id },
      include: { addresses: true, order_items: true },
    });
    if (!order) return res.status(404).json({ error: 'Order tidak ditemukan' });
    if (isFinalStatus(order.status)) {
      return res.status(400).json({ error: 'Order sudah final — tidak dapat diubah.' });
    }
    if (order.status !== 'pending') {
      return res.status(400).json({ error: 'Kurir hanya dapat diganti saat order MENUNGGU BAYAR.' });
    }

    let shipping_cost = order.shipping_cost;
    let assignedCourierId: string | null = null;

    if (courier_id) {
      const cityId = await resolveCityId(order.addresses);
      if (!cityId) {
        return res.status(400).json({ error: `Kota "${order.addresses?.city}" belum terdaftar di Master Wilayah.` });
      }
      const rate = await getCityRate(cityId, courier_id);
      if (!rate) {
        return res.status(400).json({ error: `Kurir ini tidak melayani kota ${order.addresses?.city}. Tetapkan kurir untuk kota tersebut di Master Wilayah.` });
      }
      let totalWeight = 0;
      for (const item of order.order_items) {
        const prod = await prisma.products.findUnique({ where: { id: item.product_id } });
        if (prod) totalWeight += Number(prod.weight || 0) * Number(item.quantity || 1);
      }
      const kg = Math.max(1, Math.ceil(totalWeight / 1000));
      shipping_cost = kg * Number(rate.price_per_kg);
      assignedCourierId = courier_id;
    }

    const updated = await prisma.orders.update({
      where: { id: order.id },
      data: {
        courier_id: assignedCourierId,
        shipping_cost,
        total_amount: Number(order.subtotal) + shipping_cost,
      },
      include: { couriers: true, addresses: true, order_items: true },
    });

    res.json({ message: 'Kurir diperbarui', order: updated });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/* ===================================================================
   ORDER — KIRIM (admin input resi + status otomatis jadi DIKIRIM)
   =================================================================== */
r.put('/admin/orders/:id/ship', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const { tracking_number } = req.body;
    const resi = tracking_number ? String(tracking_number).trim() : '';
    if (!resi) return res.status(400).json({ error: 'Nomor resi wajib diisi sebelum order bisa dikirim.' });

    const order = await prisma.orders.findUnique({
      where: { id: req.params.id },
      include: { couriers: true, order_items: true },
    });
    if (!order) return res.status(404).json({ error: 'Order tidak ditemukan' });
    if (order.status !== 'paid') {
      return res.status(400).json({ error: 'Hanya order berstatus DIBAYAR yang dapat dikirim.' });
    }
    if (!order.courier_id) {
      return res.status(400).json({ error: 'Kurir belum ditetapkan. Tetapkan kurir terlebih dahulu.' });
    }

    const updated = await prisma.orders.update({
      where: { id: order.id },
      data: {
        status: 'shipped',
        tracking_number: resi,
        updated_at: new Date(),
        order_status_history: {
          create: {
            old_status: 'paid',
            new_status: 'shipped',
            changed_by: req.user.id,
            notes: `Dikirim · resi ${resi}`,
          },
        },
      },
      include: { couriers: true, addresses: true, order_items: true },
    });

    res.json({ message: `Order dikirim dengan resi ${resi}`, order: updated });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/* ===================================================================
   PROFIL (customer)
   =================================================================== */
r.get('/profile', authMiddleware, async (req: any, res: any) => {
  try {
    const user = await prisma.users.findUnique({ where: { id: req.user.id } });
    if (!user) return res.status(404).json({ error: 'Akun tidak ditemukan' });
    res.json({ user: safeUser(user) });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

r.put('/profile', authMiddleware, async (req: any, res: any) => {
  try {
    const { full_name, email, bank_name, bank_account, account_holder } = req.body;
    const data: any = {};

    if (full_name !== undefined) {
      if (!String(full_name).trim()) return res.status(400).json({ error: 'Nama lengkap wajib diisi' });
      data.full_name = String(full_name).trim();
    }
    if (email !== undefined) {
      const mail = String(email).trim().toLowerCase();
      if (mail) {
        const dup = await prisma.users.findFirst({ where: { email: mail, id: { not: req.user.id } } });
        if (dup) return res.status(409).json({ error: 'Email sudah dipakai akun lain' });
        data.email = mail;
      }
    }

    const bankVals = [bank_name, bank_account, account_holder];
    const bankFilled = bankVals.filter((v) => v !== undefined && String(v ?? '').trim() !== '').length;
    if (bankFilled > 0 && bankFilled < 3) {
      return res.status(400).json({ error: 'Nama bank, nomor rekening, dan nama pemilik rekening harus diisi lengkap' });
    }
    if (bankFilled === 3) {
      const acc = String(bank_account).trim().replace(/[^0-9]/g, '');
      if (!acc) return res.status(400).json({ error: 'Nomor rekening hanya boleh berisi angka' });
      data.bank_name = String(bank_name).trim();
      data.bank_account = acc;
      data.account_holder = String(account_holder).trim();
    } else if (bankVals.every((v) => v !== undefined)) {
      data.bank_name = null; data.bank_account = null; data.account_holder = null;
    }

    if (Object.keys(data).length === 0) return res.status(400).json({ error: 'Tidak ada perubahan' });
    const updated = await prisma.users.update({ where: { id: req.user.id }, data });
    res.json({ message: 'Profil diperbarui', user: safeUser(updated) });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

r.put('/profile/password', authMiddleware, async (req: any, res: any) => {
  try {
    const { current_password, new_password } = req.body;
    if (!current_password || !new_password) return res.status(400).json({ error: 'Password lama dan baru wajib diisi' });
    if (String(new_password).length < 6) return res.status(400).json({ error: 'Password baru minimal 6 karakter' });
    const user = await prisma.users.findUnique({ where: { id: req.user.id } });
    if (!user) return res.status(404).json({ error: 'Akun tidak ditemukan' });
    const ok = await bcrypt.compare(String(current_password), user.password_hash);
    if (!ok) return res.status(400).json({ error: 'Password lama salah' });
    const hash = await bcrypt.hash(String(new_password), 10);
    await prisma.users.update({ where: { id: user.id }, data: { password_hash: hash } });
    res.json({ message: 'Password berhasil diganti' });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

/* ===================================================================
   ALAMAT (customer)
   =================================================================== */
r.get('/addresses', authMiddleware, async (req: any, res: any) => {
  try {
    const addresses = await prisma.addresses.findMany({
      where: { user_id: req.user.id },
      orderBy: [{ is_default: 'desc' }, { created_at: 'asc' }],
    });
    res.json({ addresses });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

r.post('/addresses', authMiddleware, async (req: any, res: any) => {
  try {
    const { recipient_name, phone, address, city, province, postal_code, label, is_default, city_id, province_id, district_id, district } = req.body;
    if (!recipient_name?.trim() || !address?.trim() || !city?.trim()) {
      return res.status(400).json({ error: 'Nama penerima, alamat, dan kota wajib diisi' });
    }
    if (is_default) await prisma.addresses.updateMany({ where: { user_id: req.user.id }, data: { is_default: false } });
    const created = await prisma.addresses.create({
      data: {
        user_id: req.user.id,
        recipient_name: String(recipient_name).trim(),
        phone: phone ? String(phone).trim() : null,
        address: String(address).trim(),
        city: String(city).trim(),
        province: province ? String(province).trim() : null,
        postal_code: postal_code ? String(postal_code).trim() : null,
        label: label ? String(label).trim() : null,
        is_default: !!is_default,
        city_id: city_id || null,
        province_id: province_id || null,
        district_id: district_id || null,
        district: district ? String(district).trim() : null,
      },
    });
    res.status(201).json({ message: 'Alamat disimpan', address: created });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

r.put('/addresses/:id', authMiddleware, async (req: any, res: any) => {
  try {
    const owned = await prisma.addresses.findFirst({ where: { id: req.params.id, user_id: req.user.id } });
    if (!owned) return res.status(404).json({ error: 'Alamat tidak ditemukan' });
    const { recipient_name, phone, address, city, province, postal_code, label, is_default, city_id, province_id, district_id, district } = req.body;
    const data: any = {};
    if (recipient_name !== undefined) data.recipient_name = String(recipient_name).trim();
    if (phone !== undefined) data.phone = phone ? String(phone).trim() : null;
    if (address !== undefined) data.address = String(address).trim();
    if (city !== undefined) data.city = String(city).trim();
    if (province !== undefined) data.province = province ? String(province).trim() : null;
    if (postal_code !== undefined) data.postal_code = postal_code ? String(postal_code).trim() : null;
    if (label !== undefined) data.label = label ? String(label).trim() : null;
    if (district !== undefined) data.district = district ? String(district).trim() : null;
    if (city_id !== undefined) data.city_id = city_id || null;
    if (province_id !== undefined) data.province_id = province_id || null;
    if (district_id !== undefined) data.district_id = district_id || null;
    if (is_default === true) {
      await prisma.addresses.updateMany({ where: { user_id: req.user.id }, data: { is_default: false } });
      data.is_default = true;
    }
    const updated = await prisma.addresses.update({ where: { id: owned.id }, data });
    res.json({ message: 'Alamat diperbarui', address: updated });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

r.delete('/addresses/:id', authMiddleware, async (req: any, res: any) => {
  try {
    const owned = await prisma.addresses.findFirst({ where: { id: req.params.id, user_id: req.user.id } });
    if (!owned) return res.status(404).json({ error: 'Alamat tidak ditemukan' });
    await prisma.addresses.delete({ where: { id: owned.id } });
    res.json({ message: 'Alamat dihapus' });
  } catch {
    res.status(409).json({ error: 'Alamat sudah dipakai order, tidak bisa dihapus' });
  }
});

/* ===================================================================
   RETUR — ADMIN ONLY (list + update status)
   Endpoint customer (POST /returns, GET /returns) sudah dipindah ke returns.routes.ts
   =================================================================== */
r.get('/admin/returns', authMiddleware, adminOnly, async (_req: any, res: any) => {
  try {
    const returns = await prisma.returns.findMany({
      orderBy: { created_at: 'desc' },
      include: {
        orders: { select: { order_number: true, total_amount: true, status: true } },
        users_returns_user_idTousers: { select: { full_name: true, phone: true } },
      },
    });
    res.json({ returns });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

r.put('/admin/returns/:id/status', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const { status, refund_amount, shipping_cost, notes } = req.body;
    const ret = await prisma.returns.findUnique({ where: { id: req.params.id } });
    if (!ret) return res.status(404).json({ error: 'Pengajuan retur tidak ditemukan' });
    const allowed = RETURN_FLOW[ret.status] ?? [];
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: `Transisi tidak valid: ${ret.status} → ${status}. Yang diizinkan: ${allowed.join(', ') || 'tidak ada'}` });
    }
    const data: any = { status, admin_id: req.user.id };
    if (refund_amount !== undefined) {
      const v = Number(refund_amount);
      if (!Number.isFinite(v) || v < 0) return res.status(400).json({ error: 'refund_amount tidak valid' });
      data.refund_amount = v;
    }
    if (shipping_cost !== undefined) {
      const v = Number(shipping_cost);
      if (!Number.isFinite(v) || v < 0) return res.status(400).json({ error: 'shipping_cost tidak valid' });
      data.shipping_cost = v;
    }
    if (notes !== undefined) data.notes = notes ? String(notes) : null;
    if (status === 'approved' && data.refund_amount === undefined) {
      data.refund_amount = Number(ret.refund_amount) > 0 ? Number(ret.refund_amount) : 0;
    }
    const updated = await prisma.returns.update({
      where: { id: ret.id },
      data,
      include: { orders: { select: { order_number: true, total_amount: true } } },
    });
    res.json({ message: 'Status retur diperbarui', return: updated });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

/* ===================================================================
   CHECKOUT (customer)
   =================================================================== */
r.post('/checkout', authMiddleware, async (req: any, res: any) => {
  try {
    const userId = req.user.id;
    const { address_id, courier_id, notes, items } = req.body;
    if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'Keranjang kosong' });

    const address = await prisma.addresses.findFirst({ where: { id: address_id, user_id: userId } });
    if (!address) return res.status(400).json({ error: 'Alamat pengiriman tidak valid' });

    const cityId = await resolveCityId(address);
    const rates = await getCityRates(cityId);
    if (rates.length === 0) {
      return res.status(400).json({ error: `Belum ada kurir yang melayani kota ${address.city || 'Anda'}. Hubungi admin.` });
    }

    let chosen: any = null;
    if (courier_id) {
      chosen = rates.find((x: any) => x.courier_id === courier_id) ?? null;
      if (!chosen) return res.status(400).json({ error: `Kurir pilihan tidak melayani kota ${address.city}. Pilih kurir lain yang tersedia.` });
    } else {
      chosen = rates.reduce((best: any, x: any) => (Number(x.price_per_kg) < Number(best.price_per_kg) ? x : best), rates[0]);
    }

    const ids = items.map((i: any) => i.product_id);
    const prods = await prisma.products.findMany({ where: { id: { in: ids }, is_active: true, deleted_at: null } });
    const byId = new Map(prods.map((p: any) => [p.id, p]));

    let subtotal = 0;
    let weight = 0;
    const lineItems: any[] = [];
    for (const it of items) {
      const p: any = byId.get(it.product_id);
      const qty = Math.max(1, Math.floor(Number(it.quantity) || 1));
      if (!p) return res.status(400).json({ error: 'Produk tidak tersedia atau sudah nonaktif' });
      subtotal += Number(p.price) * qty;
      weight += Number(p.weight) * qty;
      lineItems.push({ product_id: p.id, product_name: p.name, sku: p.sku, quantity: qty, unit_price: Number(p.price), subtotal: Number(p.price) * qty });
    }

    const kg = Math.max(1, Math.ceil(weight / 1000));
    const shipping = kg * Number(chosen.price_per_kg);
    const total = subtotal + shipping;

    const day = new Date();
    const ymd = `${day.getFullYear()}${String(day.getMonth() + 1).padStart(2, '0')}${String(day.getDate()).padStart(2, '0')}`;
    const start = new Date(day); start.setHours(0, 0, 0, 0);

    let created: any = null;
    for (let attempt = 0; attempt < 6 && !created; attempt++) {
      const count = await prisma.orders.count({ where: { created_at: { gte: start } } });
      const order_number = `ORD-${ymd}-${String(count + 1 + attempt).padStart(4, '0')}`;
      try {
        created = await prisma.orders.create({
          data: {
            order_number, user_id: userId, address_id: address.id, courier_id: chosen.courier_id,
            status: 'pending', subtotal, shipping_cost: shipping, total_amount: total,
            notes: notes ? String(notes) : null,
            order_items: { create: lineItems },
            order_status_history: { create: { old_status: null, new_status: 'pending', changed_by: userId, notes: `Order dibuat · kurir pilihan ${chosen.courier?.name ?? ''}`.trim() } },
          },
          include: { order_items: true, couriers: true, addresses: true },
        });
      } catch (e: any) {
        if (e?.code === 'P2002' || String(e?.message ?? '').includes('Unique')) continue;
        throw e;
      }
    }
    if (!created) return res.status(500).json({ error: 'Gagal membuat nomor order, coba lagi' });

    res.status(201).json({ message: 'Order dibuat', order: created });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});


/* ===================================================================
   MANAJEMEN ADMIN (CRUD staff)
   =================================================================== */

// GET /api/admin/staff — list semua admin
r.get('/admin/staff', authMiddleware, adminOnly, async (_req: any, res: any) => {
  try {
    const admins = await prisma.users.findMany({
      where: { role: 'admin' },
      orderBy: { created_at: 'desc' },
      select: {
        id: true, full_name: true, email: true, phone: true,
        role: true, is_active: true, created_at: true, updated_at: true,
      },
    });
    res.json({ admins });
  } catch (e: any) {
    console.error('[admin.staff]', e);
    res.status(500).json({ error: e.message || 'Gagal mengambil daftar admin' });
  }
});

// POST /api/admin/staff — buat admin baru
r.post('/admin/staff', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const { full_name, email, phone, password } = req.body;
    if (!full_name?.trim() || !email?.trim() || !phone?.trim() || !password) {
      return res.status(400).json({ error: 'Nama, email, HP, dan password wajib diisi' });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: 'Password minimal 6 karakter' });
    }
    const emailNorm = String(email).trim().toLowerCase();
    const phoneNorm = String(phone).trim();
    const existing = await prisma.users.findFirst({ where: { email: emailNorm } });
    if (existing) return res.status(409).json({ error: 'Email sudah dipakai' });
    const existingPhone = await prisma.users.findFirst({ where: { phone: phoneNorm } });
    if (existingPhone) return res.status(409).json({ error: 'Nomor HP sudah dipakai' });
    const hash = await bcrypt.hash(String(password), 10);
    const admin = await prisma.users.create({
      data: {
        full_name: full_name.trim(),
        email: emailNorm,
        phone: phoneNorm,
        password_hash: hash,
        role: 'admin',
        is_active: true,
      },
      select: { id: true, full_name: true, email: true, phone: true, role: true, is_active: true, created_at: true },
    });
    res.status(201).json({ message: 'Admin baru dibuat', admin });
  } catch (e: any) {
    console.error('[admin.createStaff]', e);
    res.status(500).json({ error: e.message || 'Gagal membuat admin' });
  }
});

// PUT /api/admin/staff/:id/toggle-active — aktifkan/nonaktifkan admin
r.put('/admin/staff/:id/toggle-active', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    if (req.params.id === req.user.id) {
      return res.status(400).json({ error: 'Tidak dapat menonaktifkan akun sendiri' });
    }
    const user = await prisma.users.findUnique({ where: { id: req.params.id } });
    if (!user) return res.status(404).json({ error: 'User tidak ditemukan' });
    if (user.role !== 'admin') return res.status(400).json({ error: 'Hanya bisa mengubah status admin' });
    const updated = await prisma.users.update({
      where: { id: req.params.id },
      data: { is_active: !user.is_active },
      select: { id: true, full_name: true, is_active: true },
    });
    res.json({ message: updated.is_active ? 'Admin diaktifkan' : 'Admin dinonaktifkan', admin: updated });
  } catch (e: any) {
    console.error('[admin.toggleStaff]', e);
    res.status(500).json({ error: e.message || 'Gagal mengubah status' });
  }
});

// PUT /api/admin/staff/:id/password — ganti password admin target
// Admin yang login harus verifikasi password LAMA DIRI SENDIRI
r.put('/admin/staff/:id/password', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const { current_password, new_password } = req.body;
    if (!current_password || !new_password) {
      return res.status(400).json({ error: 'Password lama (anda) dan password baru wajib diisi' });
    }
    if (String(new_password).length < 6) {
      return res.status(400).json({ error: 'Password baru minimal 6 karakter' });
    }
    const target = await prisma.users.findUnique({ where: { id: req.params.id } });
    if (!target) return res.status(404).json({ error: 'Admin target tidak ditemukan' });
    if (target.role !== 'admin') return res.status(400).json({ error: 'Hanya bisa mengubah password admin' });
    // Verifikasi password admin yang LOGIN (bukan target)
    const me = await prisma.users.findUnique({ where: { id: req.user.id } });
    if (!me) return res.status(404).json({ error: 'Akun anda tidak ditemukan' });
    const ok = await bcrypt.compare(String(current_password), me.password_hash);
    if (!ok) return res.status(400).json({ error: 'Password lama anda salah' });
    const hash = await bcrypt.hash(String(new_password), 10);
    await prisma.users.update({ where: { id: target.id }, data: { password_hash: hash } });
    res.json({ message: `Password ${target.full_name} berhasil diganti` });
  } catch (e: any) {
    console.error('[admin.changeStaffPassword]', e);
    res.status(500).json({ error: e.message || 'Gagal mengganti password' });
  }
});
















export default r;