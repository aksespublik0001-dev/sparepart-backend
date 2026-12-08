import { Response } from 'express';
import prisma from '../../utils/prisma';
import { AuthRequest } from '../../middleware/auth.middleware';

// ============================================
// CREATE Category
// ============================================
export const createCategory = async (req: AuthRequest, res: Response) => {
  try {
    const { name, description } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'Nama kategori wajib diisi' });
    }

    // Cek duplikat nama
    const existing = await prisma.categories.findFirst({ where: { name } }); // ✅ FIX: findUnique -> findFirst
    if (existing) {
      return res.status(400).json({ error: 'Kategori dengan nama ini sudah ada' });
    }

    const category = await prisma.categories.create({
      data: { name, description },
    });

    return res.status(201).json({
      message: 'Kategori berhasil ditambahkan',
      category,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// ============================================
// GET All Categories
// ============================================
export const getCategories = async (req: AuthRequest, res: Response) => {
  try {
    const categories = await prisma.categories.findMany({
      orderBy: { created_at: 'desc' },
      include: { _count: { select: { products: true } } },
    });

    return res.json({ total: categories.length, categories });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// ============================================
// GET Category by ID
// ============================================
export const getCategoryById = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;

    const category = await prisma.categories.findUnique({ where: { id } }); // ✅ OK: id = primary key
    if (!category) {
      return res.status(404).json({ error: 'Kategori tidak ditemukan' });
    }

    return res.json({ category });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// ============================================
// UPDATE Category
// ============================================
export const updateCategory = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { name, description } = req.body;

    const existing = await prisma.categories.findUnique({ where: { id } }); // ✅ OK: id
    if (!existing) {
      return res.status(404).json({ error: 'Kategori tidak ditemukan' });
    }

    if (name && name !== existing.name) {
      const duplicate = await prisma.categories.findFirst({ where: { name } }); // ✅ FIX: findUnique -> findFirst
      if (duplicate) {
        return res.status(400).json({ error: 'Kategori dengan nama ini sudah ada' });
      }
    }

    const category = await prisma.categories.update({
      where: { id },
      data: {
        name: name || existing.name,
        description: description !== undefined ? description : existing.description,
      },
    });

    return res.json({ message: 'Kategori berhasil diupdate', category });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// ============================================
// DELETE Category
// ============================================
export const deleteCategory = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;

    const existing = await prisma.categories.findUnique({
      where: { id },
      include: { _count: { select: { products: true } } },
    });
    if (!existing) {
      return res.status(404).json({ error: 'Kategori tidak ditemukan' });
    }

    if (existing._count.products > 0) {
      return res.status(400).json({
        error: `Tidak bisa hapus kategori. Masih ada ${existing._count.products} produk yang menggunakan kategori ini.`,
      });
    }

    await prisma.categories.delete({ where: { id } });

    return res.json({ message: 'Kategori berhasil dihapus' });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};