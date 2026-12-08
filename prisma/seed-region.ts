import prisma from '../src/utils/prisma';
import { migrateCourierRatesToCities } from '../src/services/region-migrate.service';

const DATA: Record<string, Record<string, string[]>> = {
  'DKI Jakarta': {
    'Jakarta Selatan': ['Kebayoran Baru', 'Tebet', 'Setiabudi', 'Cilandak', 'Pasar Minggu'],
    'Jakarta Pusat': ['Menteng', 'Tanah Abang', 'Gambir', 'Senen'],
    'Jakarta Barat': ['Kebon Jeruk', 'Grogol Petamburan', 'Taman Sari'],
    'Jakarta Timur': ['Matraman', 'Pulo Gadung', 'Duren Sawit'],
    'Jakarta Utara': ['Tanjung Priok', 'Kelapa Gading', 'Penjaringan'],
  },
  'Jawa Barat': {
    'Bandung': ['Coblong', 'Sumur Bandung', 'Cicendo', 'Sukajadi'],
    'Bekasi': ['Bekasi Selatan', 'Bekasi Barat', 'Bekasi Timur'],
    'Depok': ['Beji', 'Pancoran Mas', 'Cimanggis'],
    'Bogor': ['Bogor Selatan', 'Bogor Tengah', 'Tanah Sareal'],
    'Cirebon': ['Kejaksan', 'Lemahwungkuk', 'Pekalipan'],
  },
  'Banten': {
    'Tangerang': ['Tangerang', 'Cipondoh', 'Karawaci'],
    'Tangerang Selatan': ['Serpong', 'Pamulang', 'Ciputat'],
    'Serang': ['Serang', 'Cipocok Jaya', 'Curug'],
  },
  'Jawa Tengah': {
    'Semarang': ['Semarang Selatan', 'Semarang Tengah', 'Gajahmungkur'],
    'Surakarta': ['Laweyan', 'Serengan', 'Banjarsari'],
    'Magelang': ['Magelang Selatan', 'Magelang Utara'],
  },
  'Jawa Timur': {
    'Surabaya': ['Genteng', 'Gubeng', 'Wonokromo', 'Tegalsari'],
    'Malang': ['Klojen', 'Blimbing', 'Lowokwaru'],
    'Sidoarjo': ['Sidoarjo', 'Candi', 'Taman'],
  },
  'Sumatera Utara': {
    'Medan': ['Medan Polonia', 'Medan Maimun', 'Medan Baru'],
    'Binjai': ['Binjai Kota', 'Binjai Selatan'],
  },
  'Bali': {
    'Denpasar': ['Denpasar Selatan', 'Denpasar Barat', 'Denpasar Timur'],
    'Badung': ['Kuta', 'Mengwi', 'Abiansemal'],
  },
  'Sulawesi Selatan': {
    'Makassar': ['Ujung Pandang', 'Mariso', 'Panakkukang'],
    'Gowa': ['Somba Opu', 'Pallangga', 'Barombong'],
  },
};

async function main() {
  for (const [provName, cities] of Object.entries(DATA)) {
    const province = await prisma.provinces.upsert({
      where: { name: provName },
      update: {},
      create: { name: provName },
    });
    for (const [cityName, districts] of Object.entries(cities)) {
      const city = await prisma.cities.upsert({
        where: { province_id_name: { province_id: province.id, name: cityName } },
        update: {},
        create: { province_id: province.id, name: cityName },
      });
      for (const dName of districts) {
        await prisma.districts.upsert({
          where: { city_id_name: { city_id: city.id, name: dName } },
          update: {},
          create: { city_id: city.id, name: dName },
        });
      }
    }
  }
  console.log('Seed wilayah selesai.');

  const result = await migrateCourierRatesToCities();
  console.log(`Migrasi tarif kurir: ${result.created} dibuat, ${result.skipped} dilewati.`);
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());