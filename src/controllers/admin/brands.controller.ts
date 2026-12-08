import { Response } from 'express';
import prisma from '../../utils/prisma';
import { AuthRequest } from '../../middleware/auth.middleware';

// CREATE Brand
export const createBrand = async (req: AuthRequest, res: Response) => {
  try {
    const { name } = req.body;
    if (!name) return res.status(400).json({ error: 'Nama brand wajib diisi' });

    const existing = await prisma.brands.findFirst({ where: { name } });
    if (existing) return res.status(400).json({ error: 'Brand dengan nama ini sudah ada' });

    const brand = await prisma.brands.create({ data: { name } });
    return res.status(201).json({ message: 'Brand berhasil ditambahkan', brand });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// GET All Brands
export const getBrands = async (req: AuthRequest, res: Response) => {
  try {
    const brands = await prisma.brands.findMany({
      orderBy: { created_at: 'desc' },
      include: { _count: { select: { products: true, vehicles: true } } },
    });
    return res.json({ total: brands.length, brands });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// GET Brand by ID
export const getBrandById = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const brand = await prisma.brands.findUnique({
      where: { id },
      include: { _count: { select: { products: true, vehicles: true } } },
    });
    if (!brand) return res.status(404).json({ error: 'Brand tidak ditemukan' });
    return res.json({ brand });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// UPDATE Brand
export const updateBrand = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { name } = req.body;

    const existing = await prisma.brands.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ error: 'Brand tidak ditemukan' });

    if (name && name !== existing.name) {
      const duplicate = await prisma.brands.findFirst({ where: { name } });
      if (duplicate) return res.status(400).json({ error: 'Brand dengan nama ini sudah ada' });
    }

    const brand = await prisma.brands.update({
      where: { id },
      data: { name: name || existing.name },
    });
    return res.json({ message: 'Brand berhasil diupdate', brand });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// DELETE Brand (proteksi relasi)
export const deleteBrand = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const existing = await prisma.brands.findUnique({
      where: { id },
      include: { _count: { select: { products: true, vehicles: true } } },
    });
    if (!existing) return res.status(404).json({ error: 'Brand tidak ditemukan' });

    const total = existing._count.products + existing._count.vehicles;
    if (total > 0) {
      return res.status(400).json({
        error: `Tidak bisa hapus brand. Masih ada ${existing._count.products} produk & ${existing._count.vehicles} kendaraan yang memakai brand ini.`,
      });
    }

    await prisma.brands.delete({ where: { id } });
    return res.json({ message: 'Brand berhasil dihapus' });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};