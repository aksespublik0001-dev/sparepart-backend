import { Response } from 'express';
import prisma from '../utils/prisma';
import { AuthRequest } from '../middleware/auth.middleware';

// Helper: buat order number ORD-YYYYMMDD-XXXX
async function generateOrderNumber(): Promise<string> {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const startOfDay = new Date(y, now.getMonth(), now.getDate());

  const count = await prisma.orders.count({ where: { created_at: { gte: startOfDay } } });
  const seq = String(count + 1).padStart(4, '0');
  return `ORD-${y}${m}${d}-${seq}`;
}

// ============================================
// POST /api/orders  (buat order)
// ============================================
export const createOrder = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const { address_id, courier_id, notes, items } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Items wajib diisi (array produk)' });
    }

    // Validasi alamat milik user
    if (address_id) {
      const addr = await prisma.addresses.findFirst({ where: { id: address_id, user_id: userId } });
      if (!addr) return res.status(400).json({ error: 'Alamat tidak ditemukan / bukan milik Anda' });
    }

    // Validasi kurir (opsional)
    if (courier_id) {
      const courier = await prisma.couriers.findUnique({ where: { id: courier_id } });
      if (!courier || !courier.is_active) return res.status(400).json({ error: 'Kurir tidak tersedia' });
    }

    // Proses tiap item: snapshot harga + hitung subtotal & berat
    let subtotal = 0;
    let totalWeight = 0;
    const orderItemsData: any[] = [];

    for (const item of items) {
      const { product_id, quantity } = item;
      if (!product_id || !quantity || quantity < 1) {
        return res.status(400).json({ error: 'Setiap item butuh product_id & quantity >= 1' });
      }

      const product = await prisma.products.findFirst({
        where: { id: product_id, is_active: true, deleted_at: null },
      });
      if (!product) return res.status(400).json({ error: `Produk ${product_id} tidak tersedia` });

      const lineSubtotal = product.price * quantity;
      subtotal += lineSubtotal;
      totalWeight += product.weight * quantity;

      orderItemsData.push({
        product_id: product.id,
        product_name: product.name,   // snapshot
        sku: product.sku,             // snapshot
        quantity,
        unit_price: product.price,    // snapshot harga saat order
        subtotal: lineSubtotal,
      });
    }

    // Ongkir dari berat (Rp10.000 / kg, bulat ke atas)
    const shipping_cost = Math.ceil(totalWeight / 1000) * 10000;
    const total_amount = subtotal + shipping_cost;
    const order_number = await generateOrderNumber();

    // Atomik: order + items + history dalam 1 create
    const order = await prisma.orders.create({
      data: {
        order_number,
        user_id: userId,
        address_id: address_id || null,
        courier_id: courier_id || null,
        notes: notes || null,
        status: 'pending',
        subtotal,
        shipping_cost,
        total_amount,
        order_items: { create: orderItemsData },
        order_status_history: {
          create: [{ old_status: null, new_status: 'pending', changed_by: userId, notes: 'Order dibuat' }],
        },
      },
      include: { order_items: true },
    });

    return res.status(201).json({ message: 'Order berhasil dibuat', order });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// ============================================
// GET /api/orders  (list order milik saya)
// ============================================
export const getMyOrders = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 20;
    const { status } = req.query;

    const where: any = { user_id: userId };
    if (status) where.status = status;

    const [total, orders] = await Promise.all([
      prisma.orders.count({ where }),
      prisma.orders.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { created_at: 'desc' },
        include: {
          order_items: true,
          couriers: { select: { id: true, name: true } },
        },
      }),
    ]);

    return res.json({ total, page, limit, orders });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// ============================================
// GET /api/orders/:id  (detail, hanya milik saya)
// ============================================
export const getMyOrderById = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;

    const order = await prisma.orders.findFirst({
      where: { id:id as string, user_id: userId },
      include: {
        order_items: true,
        order_status_history: { orderBy: { changed_at: 'asc' } },
        couriers: { select: { id: true, name: true, type: true } },
        addresses: true,
      },
    });

    if (!order) return res.status(404).json({ error: 'Order tidak ditemukan' });
    return res.json({ order });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};