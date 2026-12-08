import { Response } from 'express';
import prisma from '../../utils/prisma';
import { AuthRequest } from '../../middleware/auth.middleware';

// CREATE Product
export const createProduct = async (req: AuthRequest, res: Response) => {
  try {
    const { sku, name, brand_id, category_id, price, weight, is_active, description } = req.body;

    if (!sku || !name || price === undefined || weight === undefined) {
      return res.status(400).json({ error: 'SKU, nama, price, dan weight wajib diisi' });
    }
    if (typeof price !== 'number' || typeof weight !== 'number') {
      return res.status(400).json({ error: 'price dan weight harus berupa angka' });
    }

    // sku UNIQUE -> findUnique valid
    const existingSku = await prisma.products.findUnique({ where: { sku } });
    if (existingSku) return res.status(400).json({ error: 'SKU sudah dipakai produk lain' });

    if (brand_id) {
      const b = await prisma.brands.findUnique({ where: { id: brand_id } });
      if (!b) return res.status(400).json({ error: 'Brand tidak ditemukan' });
    }
    if (category_id) {
      const c = await prisma.categories.findUnique({ where: { id: category_id } });
      if (!c) return res.status(400).json({ error: 'Kategori tidak ditemukan' });
    }

    const product = await prisma.products.create({
      data: {
        sku, name,
        brand_id: brand_id || null,
        category_id: category_id || null,
        price, weight,
        is_active: is_active !== undefined ? is_active : true,
        description: description !== undefined ? (description === null ? null : String(description)) : null,
      },
      include: {
        brands: { select: { id: true, name: true } },
        categories: { select: { id: true, name: true } },
      },
    });
    return res.status(201).json({ message: 'Produk berhasil ditambahkan', product });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// GET All Products (filter + pagination, exclude soft-deleted)
export const getProducts = async (req: AuthRequest, res: Response) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 20;
    const { category_id, brand_id, is_active, q } = req.query;

    const where: any = { deleted_at: null };
    if (category_id) where.category_id = category_id;
    if (brand_id) where.brand_id = brand_id;
    if (is_active !== undefined) where.is_active = is_active === 'true';
    if (q) where.name = { contains: q as string, mode: 'insensitive' };

    const [total, products] = await Promise.all([
      prisma.products.count({ where }),
      prisma.products.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { created_at: 'desc' },
        include: {
          brands: { select: { id: true, name: true } },
          categories: { select: { id: true, name: true } },
          _count: { select: { product_vehicles: true } },
        },
      }),
    ]);

    return res.json({ total, page, limit, total_pages: Math.ceil(total / limit), products });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// GET Product by ID
export const getProductById = async (req: AuthRequest, res: Response) => {
  try {
    const id = String(req.params.id);
    const product = await prisma.products.findUnique({
      where: { id },
      include: {
        brands: { select: { id: true, name: true } },
        categories: { select: { id: true, name: true } },
        product_vehicles: { include: { vehicles: { select: { id: true, name: true } } } },
        price_history: { orderBy: { changed_at: 'desc' }, take: 5 },
      },
    });
    if (!product) return res.status(404).json({ error: 'Produk tidak ditemukan' });
    return res.json({ product });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// UPDATE Product (+ log price_history jika harga berubah)
export const updateProduct = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { sku, name, brand_id, category_id, price, weight, is_active, description } = req.body;

    const existing = await prisma.products.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ error: 'Produk tidak ditemukan' });

    if (sku && sku !== existing.sku) {
      const dup = await prisma.products.findFirst({ where: { sku, id: { not: id } } });
      if (dup) return res.status(400).json({ error: 'SKU sudah dipakai produk lain' });
    }

    const data: any = { updated_at: new Date() };
    if (sku) data.sku = sku;
    if (name) data.name = name;
    if (brand_id !== undefined) data.brand_id = brand_id || null;
    if (category_id !== undefined) data.category_id = category_id || null;
    if (price !== undefined) data.price = price;
    if (weight !== undefined) data.weight = weight;
    if (is_active !== undefined) data.is_active = is_active;
    if (description !== undefined) data.description = description === null ? null : String(description);

    const product = await prisma.products.update({
      where: { id },
      data,
      include: {
        brands: { select: { id: true, name: true } },
        categories: { select: { id: true, name: true } },
      },
    });

    // Log perubahan harga
    if (price !== undefined && price !== existing.price) {
      await prisma.price_history.create({
        data: {
          product_id: id,
          old_price: existing.price,
          new_price: price,
          changed_by: req.user!.id,
        },
      });
    }

    return res.json({ message: 'Produk berhasil diupdate', product });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// DELETE Product = SOFT DELETE (set deleted_at)
export const deleteProduct = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const existing = await prisma.products.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ error: 'Produk tidak ditemukan' });
    if (existing.deleted_at) return res.status(400).json({ error: 'Produk sudah dihapus sebelumnya' });

    await prisma.products.update({
      where: { id },
      data: { deleted_at: new Date(), updated_at: new Date(), is_active: false },
    });
    return res.json({ message: 'Produk berhasil dihapus (soft delete)' });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};