import { Router } from 'express';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import prisma from '../utils/prisma';
import { authMiddleware } from '../middleware/auth.middleware';

// ============================================
// CLOUDINARY CONFIG
// ============================================
const CLOUD_NAME = process.env.CLOUDINARY_CLOUD_NAME || 'r2izogq7';
const API_KEY = process.env.CLOUDINARY_API_KEY || '826914698598894';
const API_SECRET = process.env.CLOUDINARY_API_SECRET || 'ahiuCm1RgIA8qjs8BUwqFrUkPy4';

cloudinary.config({
  cloud_name: CLOUD_NAME,
  api_key: API_KEY,
  api_secret: API_SECRET,
});

// ============================================
// ROUTER & MULTER
// ============================================
const router = Router();

// Multer: terima SEMUA tipe file (gambar, ZIP, PDF, DOC, dll)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB (cukup untuk ZIP/PDF)
});

// ============================================
// HELPERS
// ============================================

/** Cek apakah URL Cloudinary adalah gambar (untuk render di frontend) */
function isCloudinaryImage(url: string): boolean {
  if (!url) return false;
  return url.includes('/image/upload/');
}

// ============================================
// GET /api/chat/conversations
// ============================================
router.get('/conversations', authMiddleware, async (req: any, res: any) => {
  try {
    const userId = req.user.id;
    const role = req.user.role;

    // Admin: semua conversation. Customer: hanya miliknya.
    const where = role === 'admin' ? {} : { user_id: userId };

    const conversations = await prisma.conversations.findMany({
      where,
      include: {
        users_conversations_user_idTousers: {
          select: { id: true, full_name: true, phone: true },
        },
        users_conversations_admin_idTousers: {
          select: { id: true, full_name: true },
        },
        messages: {
          orderBy: { created_at: 'desc' },
          take: 1,
        },
        _count: {
          select: {
            messages: {
              where: {
                is_read: false,
                sender_id: { not: userId },
              },
            },
          },
        },
      },
      orderBy: { updated_at: 'desc' },
    });

    return res.json({ conversations });
  } catch (e: any) {
    console.error('[chat.conversations]', e);
    return res.status(500).json({ error: e.message || 'Gagal memuat conversations' });
  }
});

// ============================================
// POST /api/chat/conversations
// ============================================
router.post('/conversations', authMiddleware, async (req: any, res: any) => {
  try {
    const userId = req.user.id;

    if (req.user.role !== 'customer') {
      return res.status(403).json({ error: 'Hanya customer yang bisa membuat percakapan' });
    }

    // Cek conversation aktif — kalau ada, return yang ada (tidak buat baru)
    const existing = await prisma.conversations.findFirst({
      where: { user_id: userId, status: 'open' },
    });
    if (existing) return res.json({ conversation: existing, created: false });

    const conversation = await prisma.conversations.create({
      data: { user_id: userId },
    });

    return res.status(201).json({ conversation, created: true });
  } catch (e: any) {
    console.error('[chat.create]', e);
    return res.status(500).json({ error: e.message || 'Gagal membuat conversation' });
  }
});

// ============================================
// GET /api/chat/conversations/:id/messages
// ============================================
router.get('/conversations/:id/messages', authMiddleware, async (req: any, res: any) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const conversation = await prisma.conversations.findUnique({
      where: { id },
      select: { user_id: true, admin_id: true },
    });

    if (!conversation) {
      return res.status(404).json({ error: 'Conversation tidak ditemukan' });
    }

    // Guard: admin bisa akses semua, customer hanya miliknya
    if (req.user.role !== 'admin' && conversation.user_id !== userId) {
      return res.status(403).json({ error: 'Akses ditolak' });
    }

    const messages = await prisma.messages.findMany({
      where: { conversation_id: id },
      orderBy: { created_at: 'asc' },
      include: {
        users_messages_sender_idTousers: {
          select: { id: true, full_name: true },
        },
      },
    });

    return res.json({ messages });
  } catch (e: any) {
    console.error('[chat.messages]', e);
    return res.status(500).json({ error: e.message || 'Gagal memuat messages' });
  }
});

// ============================================
// POST /api/chat/conversations/:id/messages
// ============================================
router.post('/conversations/:id/messages', authMiddleware, async (req: any, res: any) => {
  try {
    const { id } = req.params;
    const { content, image_url } = req.body;
    const userId = req.user.id;
    const senderRole = req.user.role;

    if (!content?.trim() && !image_url) {
      return res.status(400).json({ error: 'Konten atau gambar wajib diisi' });
    }

    const conversation = await prisma.conversations.findUnique({
      where: { id },
      select: { user_id: true, admin_id: true },
    });

    if (!conversation) {
      return res.status(404).json({ error: 'Conversation tidak ditemukan' });
    }

    // Guard: admin bisa akses semua, customer hanya miliknya
    if (req.user.role !== 'admin' && conversation.user_id !== userId) {
      return res.status(403).json({ error: 'Akses ditolak' });
    }

    const message = await prisma.messages.create({
      data: {
        conversation_id: id,
        sender_id: userId,
        sender_role: senderRole,
        content: content?.trim() || null,
        image_url: image_url || null,
      },
      include: {
        users_messages_sender_idTousers: {
          select: { id: true, full_name: true },
        },
      },
    });

    // Admin pertama yang balas → auto-claim conversation
    if (senderRole === 'admin' && !conversation.admin_id) {
      await prisma.conversations.update({
        where: { id },
        data: { admin_id: userId, updated_at: new Date() },
      });
    } else {
      await prisma.conversations.update({
        where: { id },
        data: { updated_at: new Date() },
      });
    }

    return res.status(201).json({ message });
  } catch (e: any) {
    console.error('[chat.send]', e);
    return res.status(500).json({ error: e.message || 'Gagal mengirim pesan' });
  }
});

// ============================================
// POST /api/chat/conversations/:id/read
// ============================================
router.post('/conversations/:id/read', authMiddleware, async (req: any, res: any) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    await prisma.messages.updateMany({
      where: {
        conversation_id: id,
        sender_id: { not: userId },
        is_read: false,
      },
      data: { is_read: true },
    });

    return res.json({ success: true });
  } catch (e: any) {
    console.error('[chat.read]', e);
    return res.status(500).json({ error: e.message || 'Gagal menandai dibaca' });
  }
});

// ============================================
// GET /api/chat/unread-count
// ============================================
router.get('/unread-count', authMiddleware, async (req: any, res: any) => {
  try {
    const userId = req.user.id;
    const role = req.user.role;

    // Admin: hitung unread dari SEMUA conversation
    // Customer: hitung unread dari conversation miliknya
    const where = role === 'admin' ? {} : { user_id: userId };

    const convs = await prisma.conversations.findMany({
      where,
      select: {
        messages: {
          where: {
            is_read: false,
            sender_id: { not: userId },
          },
          select: { id: true },
        },
      },
    });

    const count = convs.reduce((sum, c) => sum + c.messages.length, 0);

    return res.json({ count });
  } catch (e: any) {
    console.error('[chat.unread]', e);
    return res.status(500).json({ error: e.message || 'Gagal menghitung unread' });
  }
});

// ============================================
// POST /api/chat/upload
// Support SEMUA tipe file: gambar, ZIP, RAR, PDF, DOC, dll
// ============================================
router.post('/upload', authMiddleware, upload.single('file'), async (req: any, res: any) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Tidak ada file' });
    }

    // ✅ Deteksi tipe file dinamis
    const isImage = req.file.mimetype.startsWith('image/');
    const resourceType = isImage ? 'image' : 'raw';

    // ✅ Cloudinary options: transformation HANYA untuk image
    // (raw akan error kalau ada transformation)
    const uploadOptions: any = {
      folder: 'sparepart-chat',
      resource_type: resourceType,
    };

    if (isImage) {
      uploadOptions.transformation = [
        { width: 1000, crop: 'limit' },
        { quality: 'auto', fetch_format: 'auto' },
      ];
    }

    const uploadResult = await new Promise<any>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        uploadOptions,
        (error, result) => (error ? reject(error) : resolve(result)),
      );
      stream.end(req.file.buffer);
    });

    return res.json({
      image_url: uploadResult.secure_url,
      resource_type: resourceType,
      original_name: req.file.originalname,
      mimetype: req.file.mimetype,
      size: req.file.size,
    });
  } catch (e: any) {
    console.error('[chat.upload]', e);
    return res.status(500).json({ error: e.message || 'Gagal mengunggah file' });
  }
});

export default router;