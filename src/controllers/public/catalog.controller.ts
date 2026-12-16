import { Request, Response } from 'express';
import prisma from '../../utils/prisma';

// Hanya produk aktif & belum dihapus
const activeWhere = { is_active: true, deleted_at: null };

// ============================================
// GET /api/products  (list + filter + search + pagination)
// ============================================
export const getPublicProducts = async (req: Request, res: Response) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 20;
    const { category_id, brand_id, vehicle_id, q, sort } = req.query;

    const where: any = { ...activeWhere };
    if (category_id) where.category_id = category_id;
    if (brand_id) where.brand_id = brand_id;
    if (vehicle_id) where.product_vehicles = { some: { vehicle_id } };
    if (q) {
      const search = q as string;
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { sku: { contains: search, mode: 'insensitive' } },
        { categories: { name: { contains: search, mode: 'insensitive' } } },
        { brands: { name: { contains: search, mode: 'insensitive' } } },
      ];
    }

    let orderBy: any = { created_at: 'desc' };
    if (sort === 'price_asc') orderBy = { price: 'asc' };
    if (sort === 'price_desc') orderBy = { price: 'desc' };

    const [total, products] = await Promise.all([
      prisma.products.count({ where }),
      prisma.products.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy,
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

// ============================================
// GET /api/products/:id  (detail + kompatibilitas kendaraan)
// ============================================
export const getPublicProductById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const product = await prisma.products.findFirst({
      where: { id, ...activeWhere },
      include: {
        brands: { select: { id: true, name: true } },
        categories: { select: { id: true, name: true } },
        product_vehicles: {
          include: {
            vehicles: {
              select: { id: true, name: true, brands: { select: { id: true, name: true } } },
            },
          },
        },
      },
    });

    if (!product) return res.status(404).json({ error: 'Produk tidak ditemukan' });
    return res.json({ product });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// ============================================
// GET /api/categories  (publik, hitung produk aktif)
// ============================================
export const getPublicCategories = async (req: Request, res: Response) => {
  try {
    const categories = await prisma.categories.findMany({
      orderBy: { name: 'asc' },
      include: {
        _count: { select: { products: { where: activeWhere } } },
      },
    });
    return res.json({ total: categories.length, categories });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// ============================================
// GET /api/brands  (publik)
// ============================================
export const getPublicBrands = async (req: Request, res: Response) => {
  try {
    const brands = await prisma.brands.findMany({
      orderBy: { name: 'asc' },
      include: {
        _count: { select: { products: { where: activeWhere } } },
      },
    });
    return res.json({ total: brands.length, brands });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// ============================================
// GET /api/vehicles  (publik, optional filter brand)
// ============================================
export const getPublicVehicles = async (req: Request, res: Response) => {
  try {
    const { brand_id } = req.query;
    const vehicles = await prisma.vehicles.findMany({
      where: brand_id ? { brand_id: brand_id as string } : {},
      orderBy: { name: 'asc' },
      include: { brands: { select: { id: true, name: true } } },
    });
    return res.json({ total: vehicles.length, vehicles });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};