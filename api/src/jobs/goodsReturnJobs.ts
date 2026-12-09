import { dateKey, goodsReturnBalance, todayKey } from '@fossil/shared';

import { Delivery, Notification, User } from '../models/index.js';
import { createNotification, notifyUsersByRole } from '../services/notification.service.js';
import { startOfBusinessDay } from '../services/goodsReturn.service.js';
import { logger } from '../lib/logger.js';

const positiveInt = (value: string | undefined, fallback: number): number => {
  const parsed = parseInt(value || '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

/** Hours before the same voucher is alerted again; the other alert jobs use the same setting. */
const DEDUP_HOURS = positiveInt(process.env.ALERT_DEDUP_HOURS, 24);
/** The most overdue vouchers one pass looks at, oldest deadline first. The rest wait for the next pass. */
const MAX_SCANNED_PER_RUN = positiveInt(process.env.GOODS_RETURN_OVERDUE_MAX_SCAN, 200);

const DAY_MS = 24 * 60 * 60 * 1000;

function dedupSince(): Date {
  return new Date(Date.now() - DEDUP_HOURS * 60 * 60 * 1000);
}

/**
 * Alerts stores to rejected goods still on site after their return deadline.
 * Runs inside each SBU's pass of the hourly jobs.
 *
 * The receiving site's stores officers (and those with no home site, who cover
 * every store) and procurement are told, at most once a day per voucher: the
 * check is on the notice's metadata, since stores' and procurement's copies are
 * filed against different records.
 *
 * Returns how many notices it sent. Logs and swallows its own failure so the
 * jobs after it still run.
 */
export async function runGoodsReturnOverdueJob(): Promise<number> {
  try {
    const now = new Date();
    // A deadline is met on its own day (Zimbabwe time); from the next day it is late.
    const startOfToday = startOfBusinessDay(todayKey(now));

    const deliveries = await Delivery.find({
      isDeleted: false,
      status: { $ne: 'pending' },
      returnDeadline: { $lt: startOfToday },
      'items.quantityRejected': { $gt: 0 }
    })
      .select('grvNumber purchaseOrder supplier receivedAtSite returnDeadline items returns')
      .populate('purchaseOrder', 'poNumber')
      .populate('supplier', 'companyName')
      .populate('receivedAtSite', 'name')
      .sort({ returnDeadline: 1 })
      .limit(MAX_SCANNED_PER_RUN)
      .lean();

    let sent = 0;
    for (const delivery of deliveries as any[]) {
      const balance = goodsReturnBalance(delivery);
      if (balance.outstanding <= 0) continue;

      const deliveryId = String(delivery._id);
      const recent = await Notification.exists({
        type: 'goods_return_overdue',
        'metadata.deliveryId': deliveryId,
        createdAt: { $gte: dedupSince() }
      });
      if (recent) continue;

      const deadline = dateKey(delivery.returnDeadline) || '';
      const late = Math.max(1, Math.round((startOfToday.getTime() - startOfBusinessDay(deadline).getTime()) / DAY_MS));
      const siteName = delivery.receivedAtSite?.name || 'the store';
      const supplierName = delivery.supplier?.companyName || 'the supplier';
      const poNumber = delivery.purchaseOrder?.poNumber || '';
      const waiting = balance.lines
        .filter((line) => line.outstanding > 0)
        .map((line) => `${line.description}: ${line.outstanding}`)
        .join('; ');
      const lateText = `${late} day${late === 1 ? '' : 's'}`;
      const metadata = {
        deliveryId,
        grvNumber: delivery.grvNumber,
        poNumber,
        returnDeadline: delivery.returnDeadline,
        daysOverdue: late,
        outstanding: balance.outstanding,
        lines: balance.lines
          .filter((line) => line.outstanding > 0)
          .map((line) => ({ description: line.description, outstanding: line.outstanding }))
      };

      const siteId = delivery.receivedAtSite?._id || delivery.receivedAtSite || null;
      const siteMatch: any[] = [{ homeSite: null }, { homeSite: { $exists: false } }];
      if (siteId) siteMatch.unshift({ homeSite: siteId });
      const storesOfficers = await User.find({
        role: 'stores_officer',
        status: 'active',
        isDeleted: false,
        $or: siteMatch
      }).select('_id');

      for (const officer of storesOfficers) {
        await createNotification({
          recipient: officer._id,
          type: 'goods_return_overdue',
          title: `Rejected goods overdue for return at ${siteName}`,
          message:
            `Rejected goods on GRV ${delivery.grvNumber || ''} (Purchase Order ${poNumber}) are still on site, ` +
            `${lateText} past the return deadline of ${deadline}: ${waiting}. ` +
            `Ask ${supplierName} to collect them, or record the return once they have gone.`,
          entity: 'Delivery',
          entityId: delivery._id,
          metadata
        });
        sent++;
      }

      await notifyUsersByRole('procurement_officer', {
        type: 'goods_return_overdue',
        title: 'Rejected goods not collected',
        message:
          `${supplierName} has not collected rejected goods from GRV ${delivery.grvNumber || ''} ` +
          `(Purchase Order ${poNumber}) at ${siteName}, ${lateText} after the return deadline of ${deadline}: ${waiting}.`,
        entity: delivery.purchaseOrder ? 'PurchaseOrder' : 'Delivery',
        entityId: delivery.purchaseOrder?._id || delivery._id,
        metadata
      });
      sent++;
    }

    if (sent > 0) logger.info(`Goods return overdue job: ${sent} notice(s)`);
    return sent;
  } catch (error: any) {
    logger.error(`Goods return overdue job failed: ${error?.message || error}`);
    return 0;
  }
}
