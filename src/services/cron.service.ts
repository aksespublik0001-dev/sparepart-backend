import cron from 'node-cron';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { getDatabaseUrl } from '../env';

const adapter = new PrismaPg({ connectionString: getDatabaseUrl() });
const prisma = new PrismaClient({ adapter });

const EXPIRE_HOURS = 72;
const EXPIRE_MS = EXPIRE_HOURS * 60 * 60 * 1000;

export async function autoExpirePendingOrders(): Promise<{ expired: number; ids: string[] }> {
  const cutoff = new Date(Date.now() - EXPIRE_MS);

  const orders = await prisma.orders.findMany({
    where: {
      status: 'pending',
      created_at: { lt: cutoff },
    },
    select: { id: true, order_number: true, user_id: true },
  });

  if (orders.length === 0) return { expired: 0, ids: [] };

  const ids: string[] = [];
  for (const order of orders) {
    await prisma.orders.update({
      where: { id: order.id },
      data: {
        status: 'cancelled',
        updated_at: new Date(),
        order_status_history: {
          create: {
            old_status: 'pending',
            new_status: 'cancelled',
            changed_by: null, // sistem, bukan user
            notes: `Auto-cancelled: unpaid for ${EXPIRE_HOURS}h (system)`,
          },
        },
      },
    });
    ids.push(order.order_number);
    console.log(`[cron] Auto-cancelled ${order.order_number} (user ${order.user_id})`);
  }

  return { expired: orders.length, ids };
}

export function startCronJobs() {
  // Jalankan setiap jam di menit ke-5 (hindari bentrok dengan job lain di :00)
  cron.schedule('5 * * * *', async () => {
    try {
      console.log('[cron] Running auto-expire pending orders…');
      const result = await autoExpirePendingOrders();
      console.log(`[cron] Expired ${result.expired} order(s): ${result.ids.join(', ') || 'none'}`);
    } catch (err) {
      console.error('[cron] Auto-expire failed:', err);
    }
  });

  console.log(`[cron] Scheduled auto-expire pending orders every hour (threshold: ${EXPIRE_HOURS}h)`);
}

export async function runAutoExpireNow() {
  return autoExpirePendingOrders();
}