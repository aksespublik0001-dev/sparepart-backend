import { Response } from 'express';
import prisma from '../../utils/prisma';
import { AuthRequest } from '../../middleware/auth.middleware';

// CREATE Vehicle
export const createVehicle = async (req: AuthRequest, res: Response) => {
  try {
    const { name, brand_id } = req.body;
    if (!name) return res.status(400).json({ error: 'Nama kendaraan wajib diisi' });

    // Validasi brand jika diisi
    if (brand_id) {
      const brand = await prisma.brands.findUnique({ where: { id: brand_id } });
      if (!brand) return res.status(400).json({ error: 'Brand tidak ditemukan' });
    }

    const existing = await prisma.vehicles.findFirst({ where: { name, brand_id: brand_id || null } });
    if (existing) return res.status(400).json({ error: 'Kendaraan dengan nama & brand ini sudah ada' });

    const vehicle = await prisma.vehicles.create({
      data: { name, brand_id: brand_id || null },
      include: { brands: { select: { id: true, name: true } } },
    });
    return res.status(201).json({ message: 'Kendaraan berhasil ditambahkan', vehicle });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// GET All Vehicles
export const getVehicles = async (req: AuthRequest, res: Response) => {
  try {
    const { brand_id } = req.query;
    const vehicles = await prisma.vehicles.findMany({
      where: brand_id ? { brand_id: brand_id as string } : {},
      orderBy: { created_at: 'desc' },
      include: {
        brands: { select: { id: true, name: true } },
        _count: { select: { product_vehicles: true } },
      },
    });
    return res.json({ total: vehicles.length, vehicles });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// GET Vehicle by ID
export const getVehicleById = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const vehicle = await prisma.vehicles.findUnique({
      where: { id },
      include: {
        brands: { select: { id: true, name: true } },
        product_vehicles: { include: { products: { select: { id: true, name: true, sku: true } } }, take: 20 },
      },
    });
    if (!vehicle) return res.status(404).json({ error: 'Kendaraan tidak ditemukan' });
    return res.json({ vehicle });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// UPDATE Vehicle
export const updateVehicle = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { name, brand_id } = req.body;

    const existing = await prisma.vehicles.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ error: 'Kendaraan tidak ditemukan' });

    if (brand_id) {
      const brand = await prisma.brands.findUnique({ where: { id: brand_id } });
      if (!brand) return res.status(400).json({ error: 'Brand tidak ditemukan' });
    }

    const vehicle = await prisma.vehicles.update({
      where: { id },
      data: {
        name: name || existing.name,
        brand_id: brand_id !== undefined ? (brand_id || null) : existing.brand_id,
      },
      include: { brands: { select: { id: true, name: true } } },
    });
    return res.json({ message: 'Kendaraan berhasil diupdate', vehicle });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};

// DELETE Vehicle (proteksi relasi)
export const deleteVehicle = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const existing = await prisma.vehicles.findUnique({
      where: { id },
      include: { _count: { select: { product_vehicles: true } } },
    });
    if (!existing) return res.status(404).json({ error: 'Kendaraan tidak ditemukan' });

    if (existing._count.product_vehicles > 0) {
      return res.status(400).json({
        error: `Tidak bisa hapus kendaraan. Masih ada ${existing._count.product_vehicles} produk yang cocok dengan kendaraan ini.`,
      });
    }

    await prisma.vehicles.delete({ where: { id } });
    return res.json({ message: 'Kendaraan berhasil dihapus' });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
};