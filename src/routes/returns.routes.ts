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

cloudinary.config({ cloud_name: CLOUD_NAME, api_key: API_KEY, api_secret: API_SECRET });

const adapter = new PrismaPg({ connectionString: getDatabaseUrl() });
const prisma: any = new PrismaClient({ adapter });

const router = Router();
router.use(authMiddleware);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Hanya file gambar (JPG, PNG, WEBP) yang diperbolehkan'));
  },
});

/* ===================================================================
   CEK APAKAH ORDER SUDAH PUNYA RETUR (customer) — kunci form
   GET /api/returns/check/:orderId
   =================================================================== */
router.get('/check/:orderId', async (req: any, res: any) => {
  try {
    const ret = await prisma.returns.findFirst({
      where: { order_id: req.params.orderId, user_id: req.user.id },
      select: { id: true, status: true, reason: true, refund_amount: true, notes: true, created_at: true },
    });
    res.json({ return: ret });
  } catch (e: any) {
    console.error('[returns.check]', e);
    res.status(500).json({ error: e.message || 'Gagal memeriksa status retur' });
  }
});

/* ===================================================================
   REKENING REFUND DARI PROFIL (customer) — untuk panel read-only
   GET /api/returns/my-refund
   =================================================================== */
router.get('/my-refund', async (req: any, res: any) => {
  try {
    const user = await prisma.users.findUnique({
      where: { id: req.user.id },
      select: { bank_name: true, bank_account: true, account_holder: true },
    });
    res.json({ refund: user });
  } catch (e: any) {
    console.error('[returns.myRefund]', e);
    res.status(500).json({ error: e.message || 'Gagal mengambil data rekening' });
  }
});

/* ===================================================================
   UPLOAD BUKTI RETUR (customer) — dipanggil otomatis saat pilih foto
   POST /api/returns/evidence  (multipart: image)
   =================================================================== */
router.post('/evidence', upload.single('image'), async (req: any, res: any) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Tidak ada file gambar' });

    const uploadResult = await new Promise<any>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: 'sparepart-returns',
          resource_type: 'image',
          transformation: [
            { width: 1000, crop: 'limit' },
            { quality: 'auto', fetch_format: 'auto' },
          ],
        },
        (error, result) => (error ? reject(error) : resolve(result)),
      );
      stream.end(req.file.buffer);
    });

    res.json({ evidence_url: uploadResult.secure_url });
  } catch (e: any) {
    console.error('[returns.evidence]', e);
    res.status(500).json({ error: e.message || 'Gagal mengunggah bukti' });
  }
});

/* ===================================================================
   CREATE RETURN (customer) — rekening otomatis dari profil
   POST /api/returns
   =================================================================== */
router.post('/', async (req: any, res: any) => {
  try {
    const userId = req.user.id;
    const { order_id, reason, evidence_url, evidence_urls, return_items } = req.body;

    if (!order_id) return res.status(400).json({ error: 'order_id wajib diisi' });
    if (!reason || !reason.trim()) return res.status(400).json({ error: 'Alasan retur wajib diisi' });

    let evArray: string[] = [];
    if (Array.isArray(evidence_urls) && evidence_urls.length) {
      evArray = evidence_urls.filter(Boolean).map(String);
    } else if (evidence_url) {
      evArray = [String(evidence_url)];
    }
    if (evArray.length === 0) return res.status(400).json({ error: 'Foto bukti barang rusak wajib diunggah' });

    if (!Array.isArray(return_items) || return_items.length === 0) {
      return res.status(400).json({ error: 'Pilih minimal 1 item yang akan diretur' });
    }

    const order = await prisma.orders.findFirst({
      where: { id: order_id, user_id: userId },
      include: { order_items: true },
    });
    if (!order) return res.status(404).json({ error: 'Order tidak ditemukan' });
    if (order.status !== 'delivered') {
      return res.status(400).json({ error: 'Retur hanya bisa diajukan untuk order yang sudah selesai (status SELESAI)' });
    }

    const existing = await prisma.returns.findFirst({ where: { order_id } });
    if (existing) return res.status(409).json({ error: 'Order ini sudah pernah diajukan retur' });

    const user = await prisma.users.findUnique({
      where: { id: userId },
      select: { bank_name: true, bank_account: true, account_holder: true },
    });
    if (!user?.bank_account) {
      return res.status(400).json({ error: 'Lengkapi data rekening refund di Profil kamu terlebih dahulu.' });
    }

    const orderItemMap = new Map((order.order_items as any[]).map((oi: any) => [oi.id, oi]));
    const validated: any[] = [];
    let refundAmount = 0;
    for (const ri of return_items) {
      const orig = orderItemMap.get(ri.id);
      if (!orig) return res.status(400).json({ error: 'Ada item yang tidak valid untuk order ini' });
      const qty = Math.max(1, Math.min(Number(ri.quantity ?? orig.quantity), Number(orig.quantity)));
      const subtotal = qty * Number(orig.unit_price);
      refundAmount += subtotal;
      validated.push({
        id: orig.id,
        product_id: orig.product_id,
        product_name: orig.product_name,
        sku: orig.sku,
        quantity: qty,
        unit_price: Number(orig.unit_price),
        subtotal,
      });
    }

    const ret = await prisma.returns.create({
      data: {
        order_id,
        user_id: userId,
        admin_id: null,
        reason: reason.trim(),
        evidence_url: evArray[0],
        evidence_urls: evArray,
        return_items: validated,
        status: 'requested',
        refund_amount: refundAmount,
        bank_name: user.bank_name || null,
        bank_account: user.bank_account || null,
        account_holder: user.account_holder || null,
      },
      include: { orders: true },
    });

    res.status(201).json({ return: ret });
  } catch (e: any) {
    console.error('[returns.post]', e);
    res.status(500).json({ error: e.message || 'Gagal mengajukan retur' });
  }
});

/* ===================================================================
   LIST RETURNS (admin only)
   =================================================================== */
router.get('/', async (req: any, res: any) => {
  try {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Khusus admin' });

    const status = req.query.status as string | undefined;
    const where: any = {};
    if (status) where.status = status;

    const returns = await prisma.returns.findMany({
      where,
      include: {
        orders: {
          include: {
            users: { select: { id: true, full_name: true, phone: true, email: true } },
            order_items: true,
          },
        },
        users_returns_user_idTousers: { select: { id: true, full_name: true, phone: true } },
        users_returns_admin_idTousers: { select: { id: true, full_name: true } },
      },
      orderBy: { created_at: 'desc' },
    });

    res.json({ returns });
  } catch (e: any) {
    console.error('[returns.get]', e);
    res.status(500).json({ error: e.message || 'Gagal mengambil daftar retur' });
  }
});

/* ===================================================================
   GET SINGLE RETURN (admin or owner)
   =================================================================== */
router.get('/:id', async (req: any, res: any) => {
  try {
    const ret = await prisma.returns.findUnique({
      where: { id: req.params.id },
      include: {
        orders: {
          include: {
            users: { select: { id: true, full_name: true, phone: true, email: true } },
            order_items: true,
            addresses: true,
          },
        },
        users_returns_user_idTousers: { select: { id: true, full_name: true, phone: true } },
        users_returns_admin_idTousers: { select: { id: true, full_name: true } },
      },
    });

    if (!ret) return res.status(404).json({ error: 'Retur tidak ditemukan' });
    if (req.user.role !== 'admin' && ret.user_id !== req.user.id) {
      return res.status(403).json({ error: 'Akses ditolak' });
    }

    res.json({ return: ret });
  } catch (e: any) {
    console.error('[returns.getOne]', e);
    res.status(500).json({ error: e.message || 'Gagal mengambil detail retur' });
  }
});

/* ===================================================================
   UPDATE RETURN STATUS (admin only)
   =================================================================== */
router.put('/:id', async (req: any, res: any) => {
  try {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Khusus admin' });

    const { status, admin_note, refund_amount } = req.body;
    const validStatuses = ['requested', 'approved', 'rejected', 'completed'];
    if (status && !validStatuses.includes(status)) {
      return res.status(400).json({ error: `Status harus salah satu dari: ${validStatuses.join(', ')}` });
    }

    const ret = await prisma.returns.findUnique({ where: { id: req.params.id } });
    if (!ret) return res.status(404).json({ error: 'Retur tidak ditemukan' });

    const updateData: any = { admin_id: req.user.id };
    if (status) updateData.status = status;
    if (admin_note !== undefined) updateData.notes = admin_note;
    if (refund_amount !== undefined) updateData.refund_amount = Number(refund_amount);

    const updated = await prisma.returns.update({
      where: { id: req.params.id },
      data: updateData,
      include: {
        orders: { include: { order_items: true } },
        users_returns_user_idTousers: { select: { full_name: true } },
      },
    });

    res.json({ return: updated });
  } catch (e: any) {
    console.error('[returns.put]', e);
    res.status(500).json({ error: e.message || 'Gagal memperbarui retur' });
  }
});

export default router;