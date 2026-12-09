/**
 * Petty cash purchases.
 *
 * A requisition that has reached procurement may be bought from petty cash
 * instead of being sourced: no RFQ, no purchase order and no goods received
 * voucher. Procurement marks it, the purchase is made, and its receipt is
 * recorded against the requisition, which completes it.
 *
 * Everything lives on the requisition itself (`purchaseRoute`, `pettyCash`), so
 * the register is a view of requisitions rather than a collection of its own.
 */
import type { Response } from 'express';
import mongoose from 'mongoose';
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  formatCurrency,
  isProcurementHead,
  pettyCashState
} from '@fossil/shared';

import { PurchaseOrder, PurchaseRequisition, RFQ, User } from '../models/index.js';
import { currentBaseCurrency } from '../tenancy/sbuContext.js';
import { toUsd, unitsPerUsd } from './fx.service.js';
import { createNotification } from './notification.service.js';
import { getPettyCashLimitUsd } from './sbuSettings.service.js';

/* ── Who may do what ─────────────────────────────────────────────────── */

/** Procurement works the register; finance, the COO and the administrator read it. */
export function canReadPettyCashRegister(user: any): boolean {
  const role = user?.role;
  return (
    role === 'procurement_officer' ||
    role === 'finance' ||
    role === 'coo' ||
    role === 'admin' ||
    isProcurementHead(user)
  );
}

/* ── Amounts and the unit's limit ────────────────────────────────────── */

/** What the requisition is expected to cost, from its lines' estimates. */
export function requisitionEstimate(requisition: any): number {
  const total = (requisition?.items || []).reduce((sum: number, item: any) => {
    const line = item?.estimatedTotalPrice ?? (item?.estimatedUnitPrice || 0) * (item?.quantity || 0);
    return sum + (Number.isFinite(line) ? line : 0);
  }, 0);
  return Math.round(total * 100) / 100;
}

/** The currency a requisition's estimates are in: its own, or the unit's. */
export function requisitionCurrency(requisition: any): string {
  return String(requisition?.currency || currentBaseCurrency()).toUpperCase();
}

export interface PettyCashLimitCheck {
  /** False only when the amount is known to be above the unit's limit. */
  allowed: boolean;
  /** The unit's limit in USD; null when it sets none. */
  limitUsd: number | null;
  /** The amount in USD, when it could be converted. */
  amountUsd?: number;
  /** True when no exchange rate is recorded for the currency, so nothing could be compared. */
  unconverted?: boolean;
}

/**
 * Compares an amount with the unit's petty cash limit.
 *
 * Nothing is refused that cannot be judged: a unit with no limit, an amount of
 * zero (a requisition with no estimate), and a currency with no exchange rate
 * on record all pass. The last is reported, so the caller can say so.
 */
export async function checkPettyCashLimit(
  amount: number,
  currency: string,
  at: Date = new Date()
): Promise<PettyCashLimitCheck> {
  const limitUsd = await getPettyCashLimitUsd();
  if (limitUsd === null) return { allowed: true, limitUsd: null };
  if (!(amount > 0)) return { allowed: true, limitUsd };

  const converted = await toUsd(amount, currency, at);
  if (!converted) return { allowed: true, limitUsd, unconverted: true };
  return { allowed: converted.amountUsd <= limitUsd, limitUsd, amountUsd: converted.amountUsd };
}

/** "ZWG 1,300.00 (USD 50.00)", or just the amount when it is already in USD. */
export function describeAmount(amount: number, currency: string, amountUsd?: number): string {
  const shown = formatCurrency(amount, currency);
  if (String(currency).toUpperCase() === 'USD' || amountUsd === undefined) return shown;
  return `${shown} (${formatCurrency(amountUsd, 'USD')})`;
}

/* ── Sourcing ────────────────────────────────────────────────────────── */

/** Whether anything has been sourced for the requisition: a live RFQ or purchase order. */
export async function hasSourcingStarted(requisitionId: unknown): Promise<boolean> {
  const [rfq, order] = await Promise.all([
    RFQ.exists({ purchaseRequisition: requisitionId, isDeleted: { $ne: true }, status: { $ne: 'cancelled' } }),
    PurchaseOrder.exists({
      purchaseRequisition: requisitionId,
      isDeleted: { $ne: true },
      status: { $ne: 'cancelled' }
    })
  ]);
  return Boolean(rfq || order);
}

/** Whether the requisition with this id is on the petty cash route. Asked before an RFQ is raised. */
export async function isPettyCashRequisition(requisitionId: unknown): Promise<boolean> {
  const id = String(requisitionId || '');
  if (!mongoose.Types.ObjectId.isValid(id)) return false;
  const found = await PurchaseRequisition.exists({ _id: id, purchaseRoute: 'petty_cash' });
  return Boolean(found);
}

/** Petty cash requisitions whose purchase has not been recorded yet: procurement's work on the register. */
export function awaitingPettyCashReceiptFilter(): Record<string, unknown> {
  return {
    isDeleted: { $ne: true },
    purchaseRoute: 'petty_cash',
    status: 'accepted',
    'pettyCash.recordedAt': { $exists: false }
  };
}

/* ── What the screens are sent ───────────────────────────────────────── */

const personName = (person: any): string | undefined => {
  if (!person || typeof person !== 'object' || !('firstName' in person || 'lastName' in person)) return undefined;
  return [person.firstName, person.lastName].filter(Boolean).join(' ') || undefined;
};

/**
 * The petty cash details of a requisition as the screens read them. The
 * receipt's file never goes out here: it is fetched from its own endpoint.
 */
export function pettyCashView(requisition: any): Record<string, unknown> | null {
  const state = pettyCashState(requisition);
  const details = requisition?.pettyCash;
  if (!state || !details) return null;

  return {
    state,
    reason: details.reason,
    markedAt: details.markedAt,
    markedBy: personName(details.markedBy),
    vendorName: details.vendorName,
    receiptNumber: details.receiptNumber,
    amount: details.amount,
    currency: details.currency,
    purchasedAt: details.purchasedAt,
    purchasedByName: details.purchasedByName,
    recordedAt: details.recordedAt,
    recordedBy: personName(details.recordedBy),
    notes: details.notes,
    hasReceipt: Boolean(details.receipt?.fileName),
    receiptFileName: details.receipt?.fileName || undefined
  };
}

/* ── The receipt's file ──────────────────────────────────────────────── */

/** Sends a stored receipt (a data URI or bare base64) as a file, or a 404 when there is none. */
export function sendPettyCashReceipt(
  res: Response,
  receipt: { fileName?: string; fileData?: string; mimeType?: string } | undefined
): void {
  const stored = receipt?.fileData;
  if (!stored) {
    res.status(404).json({ success: false, message: 'No receipt file was attached to this purchase' });
    return;
  }

  let declared: string | undefined;
  let payload = stored;
  if (stored.startsWith('data:')) {
    const comma = stored.indexOf(',');
    declared = stored.slice(5, comma === -1 ? undefined : comma).split(';')[0] || undefined;
    payload = comma === -1 ? '' : stored.slice(comma + 1);
  }
  const buffer = Buffer.from(payload, 'base64');

  // Only the types an upload may be are served as themselves; anything else
  // goes out as a download rather than something a browser might render.
  const candidate = String(receipt?.mimeType || declared || '').toLowerCase();
  const mimeType = ALLOWED_ATTACHMENT_MIME_TYPES.includes(candidate) ? candidate : 'application/octet-stream';

  res.setHeader('Content-Type', mimeType);
  res.setHeader('Content-Length', String(buffer.length));
  res.setHeader(
    'Content-Disposition',
    `inline; filename*=UTF-8''${encodeURIComponent(receipt?.fileName || 'receipt')}`
  );
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.status(200).end(buffer);
}

/* ── Telling people ──────────────────────────────────────────────────── */

/**
 * Tells the requester and finance what happened to a petty cash requisition.
 * A requester who works in finance hears once, as the requester.
 */
export async function tellRequesterAndFinance(
  requisition: any,
  actor: any,
  notice: { type: string; title: string; requesterMessage: string; financeMessage: string; metadata?: any }
): Promise<void> {
  const requesterId = String(requisition.requestedBy?._id || requisition.requestedBy || '');
  const common = {
    type: notice.type,
    title: notice.title,
    entity: 'PurchaseRequisition',
    entityId: requisition._id,
    relatedUser: actor?._id,
    metadata: notice.metadata
  };

  try {
    const finance = await User.find({ role: 'finance', status: 'active', isDeleted: false }).select('_id').lean();
    await Promise.all([
      requesterId
        ? createNotification({ ...common, recipient: requesterId, message: notice.requesterMessage })
        : Promise.resolve(null),
      ...finance
        .filter((user: any) => String(user._id) !== requesterId)
        .map((user: any) => createNotification({ ...common, recipient: user._id, message: notice.financeMessage }))
    ]);
  } catch (error) {
    // Telling people never undoes what was done.
    console.error('Petty cash notification error:', error);
  }
}

/* ── Budget ──────────────────────────────────────────────────────────── */

/** An amount in the unit's base currency; left as it is when no exchange rate is on record. */
async function toBaseCurrency(amount: number, currency: string | undefined, at?: Date): Promise<number> {
  const base = currentBaseCurrency().toUpperCase();
  const code = String(currency || base).toUpperCase();
  if (code === base) return amount;
  const [from, to] = await Promise.all([unitsPerUsd(code, at), unitsPerUsd(base, at)]);
  if (!from || !to) return amount;
  return Math.round((amount / from) * to * 100) / 100;
}

/**
 * Money spent from petty cash in a period, by department.
 *
 * A recorded petty cash purchase is money that has left the business, so the
 * budget counts it as utilised, in the year it was bought. Until the receipt is
 * recorded the requisition holds its estimate as committed, like any other
 * accepted requisition.
 */
export async function sumPettyCashSpendByDepartment(
  departmentIds: string[],
  start: Date,
  end: Date
): Promise<Map<string, number>> {
  const totals = new Map<string, number>();
  departmentIds.forEach((id) => totals.set(id, 0));
  const ids = departmentIds
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));
  if (ids.length === 0) return totals;

  const purchases = await PurchaseRequisition.find({
    isDeleted: { $ne: true },
    purchaseRoute: 'petty_cash',
    status: 'completed',
    department: { $in: ids },
    'pettyCash.purchasedAt': { $gte: start, $lt: end }
  })
    .select('department pettyCash.amount pettyCash.currency pettyCash.purchasedAt')
    .lean();

  for (const purchase of purchases as any[]) {
    const amount = Number(purchase.pettyCash?.amount) || 0;
    if (amount <= 0) continue;
    const inBase = await toBaseCurrency(amount, purchase.pettyCash?.currency, purchase.pettyCash?.purchasedAt);
    const key = String(purchase.department);
    totals.set(key, (totals.get(key) || 0) + inBase);
  }
  return totals;
}
