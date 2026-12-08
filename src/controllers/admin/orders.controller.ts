import { Response } from 'express';
import prisma from '../../utils/prisma';
import { AuthRequest } from '../../middleware/auth.middleware';

// Transisi status yang diizinkan
const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  pending: ['paid', 'cancelled'],
  paid: ['shipped', 'cancelled'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
};

// ============================================
// GET /api/admin/orders  (semua order)
// ============================================
export const getAllOrders = async (req: AuthRequest, res: Response) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 20;
    const { status } = req.query;

    const where: any = {};
    if (status) where.status = status;

    const [total, orders] = await Promise.all([
      prisma.orders.count({ where }),
      prisma.orders.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { created_at: 'desc' },
        include: {
          users: { select: { id: true, full_name: true, phone: true } },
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
// PUT /api/admin/orders/:id/status
// ============================================
export const updateOrderStatus = async (req: AuthRequest, res: Response) => {
  try {
    const adminId = req.user!.id;
    const { id } = req.params;
    const { status, notes } = req.body;

    if (!status) return res.status(400).json({ error: 'Status wajib diisi' });

    const order = await prisma.orders.findUnique({ where: { id } });
    if (!order) return res.status(404).json({ error: 'Order tidak ditemukan' });

    const allowed = ALLOWED_TRANSITIONS[order.status] || [];
    if (!allowed.includes(status)) {
      return res.status(400).json({
        error: `Transisi tidak valid: ${order.status} → ${status}. Yang diizinkan: ${allowed.join(', ') || '(tidak ada)'}`,
      });
    }

    // Set timestamp sesuai status
    const timestamps: any = { updated_at: new Date() };
    if (status === 'paid') timestamps.paid_at = new Date();
    if (status === 'shipped') timestamps.shipped_at = new Date();
    if (status === 'delivered') timestamps.delivered_at = new Date();

    const updated = await prisma.orders.update({
      where: { id },
      data: {
        status,
        ...timestamps,
        order_status_history: {
          create: [{ old_status: order.status, new_status: status, changed_by: adminId, notes: notes || null }],
        },
      },
      include: { order_status_history: { orderBy: { changed_at: 'asc' } } },
    });

    return res.json({ message: `Status order diubah ke ${status}`, order: updated });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};