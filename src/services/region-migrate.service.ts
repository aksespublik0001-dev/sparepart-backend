import prisma from '../utils/prisma';

// 3B: auto-migrate couriers.rates (level provinsi) -> courier_rates (level kota)
export async function migrateCourierRatesToCities(): Promise<{ created: number; skipped: number }> {
  let created = 0;
  let skipped = 0;

  const couriers = await prisma.couriers.findMany();
  for (const courier of couriers) {
    const rates = Array.isArray(courier.rates) ? (courier.rates as any[]) : [];
    for (const rate of rates) {
      const provinceName = String(rate?.province ?? '').trim();
      if (!provinceName) { skipped++; continue; }

      const province = await prisma.provinces.findFirst({
        where: { name: { equals: provinceName, mode: 'insensitive' } },
      });
      if (!province) { skipped++; continue; }

      const cities = await prisma.cities.findMany({ where: { province_id: province.id } });
      for (const city of cities) {
        const existing = await prisma.courier_rates.findUnique({
          where: { city_id_courier_id: { city_id: city.id, courier_id: courier.id } },
        });
        if (existing) { skipped++; continue; }

        await prisma.courier_rates.create({
          data: {
            city_id: city.id,
            courier_id: courier.id,
            price_per_kg: Number(rate?.price_per_kg) > 0 ? Number(rate.price_per_kg) : Number(courier.price_per_kg) || 10000,
            eta_days: Number(rate?.eta_days) > 0 ? Number(rate.eta_days) : 2,
            is_active: true,
          },
        });
        created++;
      }
    }
  }
  return { created, skipped };
}