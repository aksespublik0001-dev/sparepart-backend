import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { getDatabaseUrl } from '../env';

const adapter = new PrismaPg({ connectionString: getDatabaseUrl() });
const prisma: any = new PrismaClient({ adapter });

const router = Router();
router.use(authMiddleware);

/* ===================================================================
   CREATE ORDER (customer checkout)
   =================================================================== */
router.post('/', async (req: any, res: any) => {
  try {
    const userId = req.user.id;
    const { address_id, courier_id, notes, items } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Items wajib diisi (array produk)' });
    }

    const address = await prisma.addresses.findFirst({ where: { id: address_id, user_id: userId } });
    if (!address) return res.status(400).json({ error: 'Alamat pengiriman tidak valid' });

    // Resolve kota
    let cityId: string | null = address.city_id ?? null;
    if (!cityId) {
      const provName = String(address.province ?? '').trim();
      const cityName = String(address.city ?? '').trim();
      if (provName && cityName) {
        const prov = await prisma.provinces.findFirst({ where: { name: { equals: provName, mode: 'insensitive' } } });
        if (prov) {
          const c = await prisma.cities.findFirst({ where: { province_id: prov.id, name: { equals: cityName, mode: 'insensitive' } } });
          if (c) cityId = c.id;
        }
      }
    }

    // Ambil tarif kurir per kota
    const rates = await prisma.courier_rates.findMany({
      where: { city_id: cityId, is_active: true },
      include: { couriers: true },
    });
    const activeRates = rates.filter((x: any) => x.courier?.is_active);
    if (activeRates.length === 0) {
      return res.status(400).json({ error: `Belum ada kurir yang melayani kota ${address.city}. Hubungi admin.` });
    }

    // Pilih kurir: yang dikirim customer (harus melayani kota) atau fallback termurah
    let chosen: any = null;
    if (courier_id) {
      chosen = activeRates.find((x: any) => x.courier_id === courier_id) ?? null;
      if (!chosen) return res.status(400).json({ error: `Kurir pilihan tidak melayani kota ${address.city}. Pilih kurir lain.` });
    } else {
      chosen = activeRates.reduce((best: any, x: any) => (Number(x.price_per_kg) < Number(best.price_per_kg) ? x : best), activeRates[0]);
    }

    // Hitung subtotal + berat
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
      lineItems.push({
        product_id: p.id,
        product_name: p.name,
        sku: p.sku,
        quantity: qty,
        unit_price: Number(p.price),
        subtotal: Number(p.price) * qty,
      });
    }

    const kg = Math.max(1, Math.ceil(weight / 1000));
    const shipping = kg * Number(chosen.price_per_kg);
    const total = subtotal + shipping;

    // Nomor order anti-race
    const day = new Date();
    const ymd = `${day.getFullYear()}${String(day.getMonth() + 1).padStart(2, '0')}${String(day.getDate()).padStart(2, '0')}`;
    const start = new Date(day);
    start.setHours(0, 0, 0, 0);

    let created: any = null;
    for (let attempt = 0; attempt < 6 && !created; attempt++) {
      const count = await prisma.orders.count({ where: { created_at: { gte: start } } });
      const order_number = `ORD-${ymd}-${String(count + 1 + attempt).padStart(4, '0')}`;
      try {
        created = await prisma.orders.create({
          data: {
            order_number,
            user_id: userId,
            address_id: address.id,
            courier_id: chosen.courier_id,
            status: 'pending',
            subtotal,
            shipping_cost: shipping,
            total_amount: total,
            notes: notes ? String(notes) : null,
            order_items: { create: lineItems },
            order_status_history: {
              create: {
                old_status: null,
                new_status: 'pending',
                changed_by: userId,
                notes: `Order dibuat · kurir pilihan ${chosen.courier?.name ?? ''}`.trim(),
              },
            },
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
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/* ===================================================================
   GET MY ORDERS (customer lihat daftar order)
   =================================================================== */
router.get('/', async (req: any, res: any) => {
  try {
    const orders = await prisma.orders.findMany({
      where: { user_id: req.user.id },
      orderBy: { created_at: 'desc' },
      include: {
        order_items: true,
        couriers: true,
        addresses: true,
      },
    });
    res.json({ orders });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/* ===================================================================
   GET ORDER BY ID (customer lihat detail order)
   Include: order_items, couriers, addresses, tracking_number
   =================================================================== */
router.get('/:id', async (req: any, res: any) => {
  try {
    const order = await prisma.orders.findFirst({
      where: { id: req.params.id, user_id: req.user.id },
      include: {
        order_items: true,
        couriers: true,
        addresses: true,
        users: { select: { full_name: true, phone: true } },
      },
    });
    if (!order) return res.status(404).json({ error: 'Order tidak ditemukan' });
    res.json({ order });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/* ===================================================================
   ORDER HISTORY (customer lihat riwayat status)
   =================================================================== */
router.get('/:id/history', async (req: any, res: any) => {
  try {
    const order = await prisma.orders.findFirst({
      where: { id: req.params.id, user_id: req.user.id },
    });
    if (!order) return res.status(404).json({ error: 'Order tidak ditemukan' });
    const history = await prisma.order_status_history.findMany({
      where: { order_id: order.id },
      orderBy: { changed_at: 'asc' },
    });
    res.json({ history });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/* ===================================================================
   CUSTOMER KONFIRMASI BARANG DITERIMA (DIKIRIM → SELESAI)
   =================================================================== */
router.put('/:id/received', async (req: any, res: any) => {
  try {
    const userId = req.user.id;
    const order = await prisma.orders.findFirst({
      where: { id: req.params.id, user_id: userId },
    });
    if (!order) return res.status(404).json({ error: 'Order tidak ditemukan' });
    if (order.status !== 'shipped') {
      return res.status(400).json({ error: 'Hanya order berstatus DIKIRIM yang dapat ditandai sebagai diterima.' });
    }

    const updated = await prisma.orders.update({
      where: { id: order.id },
      data: {
        status: 'delivered',
        updated_at: new Date(),
        order_status_history: {
          create: {
            old_status: 'shipped',
            new_status: 'delivered',
            changed_by: userId,
            notes: 'Customer konfirmasi barang diterima',
          },
        },
      },
      include: { couriers: true, addresses: true, order_items: true },
    });

    res.json({ message: 'Barang ditandai sebagai diterima', order: updated });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/* ===================================================================
   CUSTOMER KONFIRMASI PEMBAYARAN (MENUNGGU BAYAR → buat record konfirmasi)
   =================================================================== */
router.post('/:id/confirm-payment', async (req: any, res: any) => {
  try {
    const userId = req.user.id;
    const { note } = req.body;

    const order = await prisma.orders.findFirst({
      where: { id: req.params.id, user_id: userId },
    });
    if (!order) return res.status(404).json({ error: 'Order tidak ditemukan' });
    if (order.status !== 'pending') {
      return res.status(400).json({ error: 'Hanya order MENUNGGU BAYAR yang dapat dikonfirmasi.' });
    }

    const confirmation = await prisma.payment_confirmations.upsert({
      where: { order_id: order.id },
      update: { note: note ? String(note) : null, confirmed_at: new Date() },
      create: {
        order_id: order.id,
        user_id: userId,
        note: note ? String(note) : null,
      },
    });

    res.json({ message: 'Konfirmasi pembayaran terkirim', confirmation });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/* ===================================================================
   GET KONFIRMASI PEMBAYARAN (customer/admin cek status konfirmasi)
   =================================================================== */
router.get('/:id/payment-confirmation', async (req: any, res: any) => {
  try {
    const confirmation = await prisma.payment_confirmations.findUnique({
      where: { order_id: req.params.id },
      include: { users: { select: { full_name: true } } },
    });
    res.json({ confirmation });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/* ===================================================================
   GANTI KURIR OLEH CUSTOMER (hanya selama MENUNGGU BAYAR)
   =================================================================== */
router.put('/:id/courier', async (req: any, res: any) => {
  try {
    const userId = req.user.id;
    const { courier_id } = req.body;

    const order = await prisma.orders.findFirst({
      where: { id: req.params.id, user_id: userId },
      include: { addresses: true, order_items: true },
    });
    if (!order) return res.status(404).json({ error: 'Order tidak ditemukan' });
    if (order.status !== 'pending') {
      return res.status(400).json({ error: 'Kurir hanya dapat diganti selama order MENUNGGU BAYAR.' });
    }
    if (!courier_id) return res.status(400).json({ error: 'Pilih kurir terlebih dahulu' });

    // Resolve kota
    let cityId: string | null = order.addresses?.city_id ?? null;
    if (!cityId) {
      const provName = String(order.addresses?.province ?? '').trim();
      const cityName = String(order.addresses?.city ?? '').trim();
      if (provName && cityName) {
        const prov = await prisma.provinces.findFirst({ where: { name: { equals: provName, mode: 'insensitive' } } });
        if (prov) {
          const c = await prisma.cities.findFirst({ where: { province_id: prov.id, name: { equals: cityName, mode: 'insensitive' } } });
          if (c) cityId = c.id;
        }
      }
    }

    const rates = await prisma.courier_rates.findMany({
      where: { city_id: cityId, is_active: true },
      include: { couriers: true },
    });
    const activeRates = rates.filter((x: any) => x.courier?.is_active);
    const chosen = activeRates.find((x: any) => x.courier_id === courier_id);
    if (!chosen) {
      return res.status(400).json({ error: `Kurir tersebut tidak melayani kota ${order.addresses?.city ?? 'Anda'}.` });
    }

    // Hitung berat
    let totalWeight = 0;
    for (const item of order.order_items ?? []) {
      const prod = await prisma.products.findUnique({ where: { id: item.product_id } });
      if (prod) totalWeight += Number(prod.weight || 0) * Number(item.quantity || 1);
    }
    const kg = Math.max(1, Math.ceil(totalWeight / 1000));
    const shipping = kg * Number(chosen.price_per_kg);

    const updated = await prisma.orders.update({
      where: { id: order.id },
      data: {
        courier_id: chosen.courier_id,
        shipping_cost: shipping,
        total_amount: Number(order.subtotal) + shipping,
        updated_at: new Date(),
      },
      include: { order_items: true, couriers: true, addresses: true },
    });

    res.json({ message: `Kurir diganti ke ${chosen.courier?.name}. Ongkir dihitung ulang.`, order: updated });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/* ===================================================================
   BATALKAN ORDER OLEH CUSTOMER (hanya pending, alasan wajib)
   =================================================================== */
router.put('/:id/cancel', async (req: any, res: any) => {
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
          create: {
            old_status: 'pending',
            new_status: 'cancelled',
            changed_by: req.user.id,
            notes: reason ? `Dibatalkan customer: ${reason}` : 'Dibatalkan customer',
          },
        },
      },
    });
    res.json({ message: 'Order dibatalkan', order: updated });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default router;