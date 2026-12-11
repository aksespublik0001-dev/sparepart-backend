const fs = require('fs');
let s = fs.readFileSync('src/routes/region.routes.ts', 'utf8');
const before = s;

s = s.replace(
  /r\.get\('\/regions\/city-rates\/:cityId'[\s\S]*?res\.json\(\{ rates \}\);\s*\}\);/,
  `r.get('/regions/city-rates/:cityId', authMiddleware, adminOnly, async (req: any, res: any) => {
  try {
    const rates = await prisma.courier_rates.findMany({
      where: { city_id: req.params.cityId },
      include: { couriers: true },
      orderBy: { created_at: 'asc' },
    });
    const mapped = rates.map((r: any) => ({ ...r, courier: r.couriers }));
    res.json({ rates: mapped });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});`
);

if (s === before) console.log('⚠️ PATTERN TIDAK MATCH — kirim screenshot blok GET city-rates');
else { fs.writeFileSync('src/routes/region.routes.ts', s); console.log('✅ region.routes.ts diperbaiki'); }