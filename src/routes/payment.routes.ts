import { Router } from 'express';
import prisma from '../utils/prisma';
import { authMiddleware } from '../middleware/auth.middleware';

const r = Router();

const adminOnly = (req: any, res: any, next: any) => {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Akses admin diperlukan' });
  next();
};

// ---------- PUBLIC: metode pembayaran aktif ----------
r.get('/payment/methods', async (_req, res) => {
  const methods = await prisma.payment_methods.findMany({
    where: { is_active: true },
    orderBy: [{ sort_order: 'asc' }, { kind: 'asc' }, { created_at: 'asc' }],
  });
  res.json({ methods });
});

// ---------- ADMIN: CRUD metode pembayaran ----------
r.get('/admin/payment-methods', authMiddleware, adminOnly, async (_req, res) => {
  const methods = await prisma.payment_methods.findMany({
    orderBy: [{ sort_order: 'asc' }, { kind: 'asc' }, { created_at: 'asc' }],
  });
  res.json({ methods });
});

r.post('/admin/payment-methods', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const { kind, provider, account_number, account_holder, image_url, instructions, sort_order } = req.body;
    if (!kind || !String(provider ?? '').trim()) {
      return res.status(400).json({ error: 'Tipe & penyedia wajib diisi' });
    }
    if (kind === 'qris' && !String(image_url ?? '').trim()) {
      return res.status(400).json({ error: 'QRIS wajib punya URL gambar' });
    }
    const m = await prisma.payment_methods.create({
      data: {
        kind,
        provider: String(provider).trim(),
        account_number: account_number?.trim() || null,
        account_holder: account_holder?.trim() || null,
        image_url: image_url?.trim() || null,
        instructions: instructions?.trim() || null,
        sort_order: Number(sort_order) || 0,
      },
    });
    res.status(201).json({ method: m });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

r.put('/admin/payment-methods/:id', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const { kind, provider, account_number, account_holder, image_url, instructions, sort_order, is_active } = req.body;
    const m = await prisma.payment_methods.update({
      where: { id: req.params.id },
      data: {
        ...(kind !== undefined ? { kind } : {}),
        ...(provider !== undefined ? { provider: String(provider).trim() } : {}),
        ...(account_number !== undefined ? { account_number: account_number?.trim() || null } : {}),
        ...(account_holder !== undefined ? { account_holder: account_holder?.trim() || null } : {}),
        ...(image_url !== undefined ? { image_url: image_url?.trim() || null } : {}),
        ...(instructions !== undefined ? { instructions: instructions?.trim() || null } : {}),
        ...(sort_order !== undefined ? { sort_order: Number(sort_order) || 0 } : {}),
        ...(is_active !== undefined ? { is_active: !!is_active } : {}),
      },
    });
    res.json({ method: m });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

r.delete('/admin/payment-methods/:id', authMiddleware, adminOnly, async (req: any, res: any) => {
  await prisma.payment_methods.delete({ where: { id: req.params.id } }).catch(() => {});
  res.json({ message: 'Metode pembayaran dihapus' });
});

// ---------- CUSTOMER: konfirmasi pembayaran (1A) ----------
r.post('/orders/:id/confirm-payment', authMiddleware, async (req: any, res: any) => {
  try {
    const userId = req.user!.id;
    const order = await prisma.orders.findFirst({ where: { id: req.params.id, user_id: userId } });
    if (!order) return res.status(404).json({ error: 'Order tidak ditemukan' });
    if (order.status !== 'pending') {
      return res.status(400).json({ error: 'Konfirmasi hanya untuk order Menunggu Bayar' });
    }
    const existing = await prisma.payment_confirmations.findUnique({ where: { order_id: order.id } });
    if (existing) return res.json({ message: 'Konfirmasi sudah tercatat, menunggu verifikasi admin.', confirmation: existing });

    const conf = await prisma.payment_confirmations.create({
      data: { order_id: order.id, user_id: userId, note: String(req.body?.note ?? '').trim() || null },
    });
    res.status(201).json({ message: 'Konfirmasi pembayaran tercatat. Admin akan memverifikasi.', confirmation: conf });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

r.get('/orders/:id/payment-confirmation', authMiddleware, async (req: any, res: any) => {
  const userId = req.user!.id;
  const order = await prisma.orders.findFirst({ where: { id: req.params.id, user_id: userId } });
  if (!order) return res.status(404).json({ error: 'Order tidak ditemukan' });
  const confirmation = await prisma.payment_confirmations.findUnique({ where: { order_id: order.id } });
  res.json({ confirmation });
});

// ---------- ADMIN: lihat konfirmasi untuk sebuah order ----------
r.get('/admin/orders/:id/payment-confirmation', authMiddleware, adminOnly, async (req: any, res: any) => {
  const confirmation = await prisma.payment_confirmations.findUnique({
    where: { order_id: req.params.id },
    include: { users: { select: { full_name: true, phone: true } } },
  });
  res.json({ confirmation });
});

export default r;