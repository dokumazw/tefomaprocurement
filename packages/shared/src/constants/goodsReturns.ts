/**
 * Goods rejected at the door and sent back to the supplier.
 *
 * A goods received voucher counts what was rejected and gives the supplier a
 * deadline to take it away. A return records that it actually left: which
 * rejected lines, how much, when, how, and who took it. Returns live on the
 * delivery they belong to, so what is still on site is always the voucher's
 * rejected quantity less what its returns have taken.
 */
import { dateKey, todayKey } from '../validation/rules.js';

/**
 * Prefix of a return's own number, e.g. `DOKUMA-RTS-2026-00001` (return to
 * supplier). Not GRN, which stores people read as "goods received note".
 */
export const GOODS_RETURN_NUMBER_PREFIX = 'RTS';

/** How the goods went back. */
export const GOODS_RETURN_METHODS = ['supplier_collected', 'delivered_to_supplier'] as const;
export type GoodsReturnMethod = (typeof GOODS_RETURN_METHODS)[number];

export const GOODS_RETURN_METHOD_LABELS: Record<GoodsReturnMethod, string> = {
  supplier_collected: 'Collected by the supplier',
  delivered_to_supplier: 'Delivered back to the supplier'
};

/**
 * Where a voucher with rejected goods stands:
 * - outstanding: some rejected goods are still on site;
 * - overdue: still on site after the return deadline (also counts as outstanding);
 * - returned: everything rejected has gone back.
 */
export const GOODS_RETURN_STATES = ['outstanding', 'overdue', 'returned'] as const;
export type GoodsReturnState = (typeof GOODS_RETURN_STATES)[number];

export const GOODS_RETURN_STATE_LABELS: Record<GoodsReturnState, string> = {
  outstanding: 'To go back',
  overdue: 'Overdue',
  returned: 'Returned'
};

export interface GoodsReturnLineBalance {
  /** The delivery line's id. */
  deliveryItem: string;
  description: string;
  rejected: number;
  returned: number;
  outstanding: number;
  rejectionReason?: string;
}

export interface GoodsReturnBalance {
  lines: GoodsReturnLineBalance[];
  rejected: number;
  returned: number;
  outstanding: number;
}

/** A quantity without floating-point dust. */
function tidy(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function idOf(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object' && (value as any)._id !== undefined) return String((value as any)._id);
  return String(value);
}

/**
 * Rejected, returned and still-on-site quantities for a delivery, line by line
 * and in total. Only lines with something rejected are listed. Works on a
 * delivery as stored or as the API sends it.
 */
export function goodsReturnBalance(
  delivery: { items?: any[] | null; returns?: any[] | null } | null | undefined
): GoodsReturnBalance {
  const returnedByLine = new Map<string, number>();
  for (const entry of delivery?.returns || []) {
    for (const line of entry?.items || []) {
      const key = idOf(line?.deliveryItem);
      if (!key) continue;
      returnedByLine.set(key, (returnedByLine.get(key) || 0) + (Number(line?.quantity) || 0));
    }
  }

  const lines: GoodsReturnLineBalance[] = [];
  for (const item of delivery?.items || []) {
    const rejected = Math.max(0, Number(item?.quantityRejected) || 0);
    if (rejected <= 0) continue;
    const key = idOf(item?._id);
    const returned = Math.min(rejected, tidy(returnedByLine.get(key) || 0));
    lines.push({
      deliveryItem: key,
      description: item?.description || 'Item',
      rejected: tidy(rejected),
      returned,
      outstanding: tidy(rejected - returned),
      rejectionReason: item?.rejectionReason || undefined
    });
  }

  return {
    lines,
    rejected: tidy(lines.reduce((sum, line) => sum + line.rejected, 0)),
    returned: tidy(lines.reduce((sum, line) => sum + line.returned, 0)),
    outstanding: tidy(lines.reduce((sum, line) => sum + line.outstanding, 0))
  };
}

/**
 * Whether a return deadline has passed. Days are counted in Zimbabwe time: the
 * deadline day itself is still in time, the day after is late.
 */
export function isGoodsReturnOverdue(returnDeadline: unknown, now: Date = new Date()): boolean {
  const key = dateKey(returnDeadline);
  return !!key && key < todayKey(now);
}

/** Where a delivery stands on its rejected goods; null when nothing was rejected. */
export function goodsReturnState(
  delivery: { items?: any[] | null; returns?: any[] | null; returnDeadline?: unknown } | null | undefined,
  now: Date = new Date()
): GoodsReturnState | null {
  const balance = goodsReturnBalance(delivery);
  if (balance.rejected <= 0) return null;
  if (balance.outstanding <= 0) return 'returned';
  return isGoodsReturnOverdue(delivery?.returnDeadline, now) ? 'overdue' : 'outstanding';
}
