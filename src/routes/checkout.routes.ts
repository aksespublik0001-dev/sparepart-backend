import { Router } from 'express';
import prisma from '../utils/prisma';
import { authMiddleware } from '../middleware/auth.middleware';

const r = Router();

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

async function getCityRates(cityId: string | null): Promise<any[]> {
  if (!cityId) return [];
  const rates = await prisma.courier_rates.findMany({
    where: { city_id: cityId, is_active: true },
    include: { couriers: true },
  });
  return rates.filter((x: any) => x.couriers?.is_active);
}

async function computeOrderWeight(orderItems: any[]): Promise<number> {
  let total = 0;
  for (const item of orderItems) {
    const prod = await prisma.products.findUnique({ where: { id: item.product_id } });
    if (prod) total += Number(prod.weight || 0) * Number(item.quantity || 1);
  }
  return total;
}

/* ===================================================================
   CHECKOUT (customer)
   =================================================================== */
r.post('/checkout', authMiddleware, async (req: any, res: any) => {
  try {
    const userId = req.user!.id;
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
   GANTI KURIR OLEH CUSTOMER (hanya selama MENUNGGU BAYAR)
   =================================================================== */
r.put('/orders/:id/courier', authMiddleware, async (req: any, res: any) => {
  try {
    const userId = req.user!.id;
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

    const cityId = await resolveCityId(order.addresses);
    const rates = await getCityRates(cityId);
    const chosen = rates.find((x: any) => x.courier_id === courier_id);
    if (!chosen) {
      return res.status(400).json({ error: `Kurir tersebut tidak melayani kota ${order.addresses?.city ?? 'Anda'}.` });
    }

    const weight = await computeOrderWeight(order.order_items ?? []);
    const kg = Math.max(1, Math.ceil(weight / 1000));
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

    res.json({ message: `Kurir diganti ke ${chosen.couriers?.name}. Ongkir dihitung ulang.`, order: updated });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

/* ===================================================================
   CUSTOMER KONFIRMASI BARANG DITERIMA (DIKIRIM → SELESAI)
   =================================================================== */
r.put('/orders/:id/received', authMiddleware, async (req: any, res: any) => {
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

export default r;