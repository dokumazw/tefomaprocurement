/**
 * Rejected goods going back to the supplier.
 *
 * A goods received voucher counts what was rejected at the door and gives the
 * supplier a deadline to take it away; until now nothing recorded that it had
 * actually left. A return does: it is kept on the delivery it belongs to
 * (Delivery.returns), numbered on its own sequence, and printed as a Goods
 * Return Note for whoever takes the goods to sign.
 *
 * Rejected goods never enter stock (receiveGoods takes in only what was
 * accepted), so recording a return moves no stock and writes no ledger line.
 */
import {
  GOODS_RETURN_METHOD_LABELS,
  GOODS_RETURN_NUMBER_PREFIX,
  dateKey,
  goodsReturnBalance,
  goodsReturnState,
  todayKey,
  type GoodsReturnBalance,
  type GoodsReturnMethod,
  type GoodsReturnState
} from '@fossil/shared';

import { Delivery, SupplierProfile } from '../models/index.js';
import { nextNumber } from './numbering.service.js';
import { notifySupplier, notifyUsersByRole } from './notification.service.js';

/** Most deliveries one read of the returns register will go through. */
const REGISTER_MAX_DELIVERIES = 5000;

const DAY_MS = 24 * 60 * 60 * 1000;

/** A refusal with the HTTP status the controller should answer with. */
export class GoodsReturnError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function idOf(value: any): string {
  if (value === null || value === undefined) return '';
  return String(value._id ?? value);
}

function fullName(user: any): string {
  return user && (user.firstName || user.lastName) ? `${user.firstName || ''} ${user.lastName || ''}`.trim() : '';
}

/** A quantity without floating-point dust. */
function tidy(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** The first moment of a day in Zimbabwe (UTC+2), from its YYYY-MM-DD key. */
export function startOfBusinessDay(key: string): Date {
  return new Date(`${key}T00:00:00+02:00`);
}

/**
 * The stored date for a day the user picked. A bare date is kept at midday in
 * Zimbabwe so it reads as the same day wherever it is shown; a full date-time
 * is kept as sent.
 */
export function returnDateFrom(value: unknown): Date {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return new Date(`${value.trim()}T12:00:00+02:00`);
  }
  return new Date(value as any);
}

/** Rejected quantity still on site for each delivery line, by line id: what the validator caps a return at. */
export function returnableByLine(delivery: any): Record<string, number> {
  const out: Record<string, number> = {};
  for (const line of goodsReturnBalance(delivery).lines) out[line.deliveryItem] = line.outstanding;
  return out;
}

/** The supplier profile a signed-in supplier user belongs to, or null. */
export async function supplierProfileIdFor(user: any): Promise<string | null> {
  if (!user?._id) return null;
  const profile = await SupplierProfile.findOne({ user: user._id }).select('_id').lean();
  return profile ? String((profile as any)._id) : null;
}

/** The populates every read of a delivery's returns needs: order (with line units), supplier, site and people. */
export function withReturnDetails<Q extends { populate: (...args: any[]) => Q }>(query: Q): Q {
  return query
    .populate('purchaseOrder', 'poNumber items._id items.unit')
    .populate('supplier', 'companyName')
    .populate('receivedAtSite', 'name code')
    .populate('receivedBy', 'firstName lastName role')
    .populate('returns.recordedBy', 'firstName lastName role');
}

/** Units of the order's lines, by line id; the delivery itself does not store them. */
function unitsByPoItem(delivery: any): Map<string, string> {
  const units = new Map<string, string>();
  for (const item of delivery?.purchaseOrder?.items || []) {
    if (item?._id && item.unit) units.set(String(item._id), item.unit);
  }
  return units;
}

function daysOverdue(returnDeadline: unknown, now: Date): number {
  const due = dateKey(returnDeadline);
  if (!due) return 0;
  const late = (startOfBusinessDay(todayKey(now)).getTime() - startOfBusinessDay(due).getTime()) / DAY_MS;
  return Math.max(0, Math.round(late));
}

function returnEntryView(entry: any, units: Map<string, string>) {
  return {
    _id: entry._id,
    returnNumber: entry.returnNumber,
    returnedAt: entry.returnedAt,
    method: entry.method as GoodsReturnMethod,
    methodLabel: GOODS_RETURN_METHOD_LABELS[entry.method as GoodsReturnMethod] || entry.method,
    takenBy: entry.takenBy || {},
    notes: entry.notes || '',
    items: (entry.items || []).map((line: any) => ({
      deliveryItem: idOf(line.deliveryItem),
      poItem: line.poItem ? idOf(line.poItem) : undefined,
      description: line.description || 'Item',
      quantity: line.quantity,
      unit: line.poItem ? units.get(idOf(line.poItem)) : undefined
    })),
    quantity: tidy((entry.items || []).reduce((sum: number, line: any) => sum + (Number(line.quantity) || 0), 0)),
    recordedBy: entry.recordedBy?._id
      ? { _id: entry.recordedBy._id, firstName: entry.recordedBy.firstName, lastName: entry.recordedBy.lastName }
      : entry.recordedBy || null,
    recordedByName: fullName(entry.recordedBy),
    recordedAt: entry.recordedAt
  };
}

/**
 * One delivery's rejected goods as the screens and reports read them: what was
 * rejected, what has gone back (each return with its note number), and what is
 * still on site. Expects the populates of withReturnDetails.
 */
export function goodsReturnRow(delivery: any, now: Date = new Date()) {
  const units = unitsByPoItem(delivery);
  const unitOfLine = new Map<string, string | undefined>();
  for (const item of delivery.items || []) {
    unitOfLine.set(idOf(item), item.poItem ? units.get(idOf(item.poItem)) : undefined);
  }
  const balance = goodsReturnBalance(delivery);
  const state = goodsReturnState(delivery, now);

  return {
    _id: delivery._id,
    grvNumber: delivery.grvNumber || null,
    deliveryNoteNumber: delivery.deliveryNoteNumber || null,
    deliveryDate: delivery.deliveryDate,
    status: delivery.status,
    purchaseOrder: delivery.purchaseOrder
      ? { _id: idOf(delivery.purchaseOrder), poNumber: delivery.purchaseOrder.poNumber }
      : null,
    supplier: delivery.supplier
      ? { _id: idOf(delivery.supplier), companyName: delivery.supplier.companyName }
      : null,
    receivedAtSite: delivery.receivedAtSite
      ? { _id: idOf(delivery.receivedAtSite), name: delivery.receivedAtSite.name, code: delivery.receivedAtSite.code }
      : null,
    returnDeadline: delivery.returnDeadline || null,
    state,
    overdue: state === 'overdue',
    daysOverdue: state === 'overdue' ? daysOverdue(delivery.returnDeadline, now) : 0,
    rejected: balance.rejected,
    returned: balance.returned,
    outstanding: balance.outstanding,
    lines: balance.lines.map((line) => ({ ...line, unit: unitOfLine.get(line.deliveryItem) })),
    // The stored lines the balance is worked from, so a screen holding this
    // row can run the same sums as one holding the delivery itself.
    items: (delivery.items || []).map((item: any) => ({
      _id: idOf(item),
      poItem: item.poItem ? idOf(item.poItem) : undefined,
      description: item.description,
      quantityReceived: item.quantityReceived,
      quantityRejected: item.quantityRejected,
      rejectionReason: item.rejectionReason,
      unit: unitOfLine.get(idOf(item))
    })),
    returns: (delivery.returns || []).map((entry: any) => returnEntryView(entry, units))
  };
}

export type GoodsReturnRow = ReturnType<typeof goodsReturnRow>;

export interface GoodsReturnFilters {
  /** First and last delivery day (YYYY-MM-DD, Zimbabwe time), inclusive. */
  from?: string | null;
  to?: string | null;
  supplierId?: string | null;
  /** `outstanding` includes overdue vouchers; `overdue` is only those past their deadline. */
  state?: GoodsReturnState | null;
}

export interface GoodsReturnSupplierTotals {
  supplier: { _id: string; companyName: string } | null;
  deliveries: number;
  overdueDeliveries: number;
  rejected: number;
  returned: number;
  outstanding: number;
}

/**
 * The returns register: every voucher with rejected goods that matches the
 * filters, with totals overall and by supplier. The date range is on the
 * delivery date, the day the goods were rejected.
 */
export async function listGoodsReturns(filters: GoodsReturnFilters, now: Date = new Date()) {
  const query: any = {
    isDeleted: false,
    status: { $ne: 'pending' },
    'items.quantityRejected': { $gt: 0 }
  };
  if (filters.supplierId) query.supplier = filters.supplierId;
  if (filters.from || filters.to) {
    query.deliveryDate = {};
    if (filters.from) query.deliveryDate.$gte = startOfBusinessDay(filters.from);
    if (filters.to) query.deliveryDate.$lt = new Date(startOfBusinessDay(filters.to).getTime() + DAY_MS);
  }

  const deliveries = await withReturnDetails(Delivery.find(query))
    .sort({ deliveryDate: -1, createdAt: -1 })
    .limit(REGISTER_MAX_DELIVERIES)
    .lean();

  const rows = deliveries
    .map((delivery: any) => goodsReturnRow(delivery, now))
    .filter((row: GoodsReturnRow) => {
      if (!filters.state) return true;
      if (filters.state === 'outstanding') return row.outstanding > 0;
      return row.state === filters.state;
    });

  const bySupplier = new Map<string, GoodsReturnSupplierTotals>();
  for (const row of rows) {
    const key = row.supplier?._id || '';
    const entry =
      bySupplier.get(key) ||
      ({ supplier: row.supplier, deliveries: 0, overdueDeliveries: 0, rejected: 0, returned: 0, outstanding: 0 } as GoodsReturnSupplierTotals);
    entry.deliveries += 1;
    if (row.overdue) entry.overdueDeliveries += 1;
    entry.rejected = tidy(entry.rejected + row.rejected);
    entry.returned = tidy(entry.returned + row.returned);
    entry.outstanding = tidy(entry.outstanding + row.outstanding);
    bySupplier.set(key, entry);
  }
  const suppliers = [...bySupplier.values()].sort(
    (a, b) =>
      b.outstanding - a.outstanding ||
      String(a.supplier?.companyName || '').localeCompare(String(b.supplier?.companyName || ''))
  );

  const totals = {
    deliveries: rows.length,
    outstandingDeliveries: rows.filter((row: GoodsReturnRow) => row.outstanding > 0).length,
    overdueDeliveries: rows.filter((row: GoodsReturnRow) => row.overdue).length,
    rejected: tidy(rows.reduce((sum: number, row: GoodsReturnRow) => sum + row.rejected, 0)),
    returned: tidy(rows.reduce((sum: number, row: GoodsReturnRow) => sum + row.returned, 0)),
    outstanding: tidy(rows.reduce((sum: number, row: GoodsReturnRow) => sum + row.outstanding, 0))
  };

  return { totals, suppliers, deliveries: rows };
}

export interface RecordedGoodsReturn {
  entry: any;
  balance: GoodsReturnBalance;
}

/**
 * Add a return to a delivery. The caller has already run validateGoodsReturn
 * against returnableByLine(delivery); this numbers the return and saves it.
 *
 * The save insists the delivery is as it was read: two people recording the
 * same goods at the same moment cannot both succeed and send back more than
 * was rejected.
 */
export async function recordGoodsReturn(delivery: any, input: any, user: any): Promise<RecordedGoodsReturn> {
  const returnable = returnableByLine(delivery);

  // Lines with nothing going back are left off; a line sent twice is one line.
  const quantities = new Map<string, number>();
  for (const line of Array.isArray(input.items) ? input.items : []) {
    const quantity = Number(line?.quantity) || 0;
    if (quantity <= 0) continue;
    const key = String(line.deliveryItem);
    quantities.set(key, tidy((quantities.get(key) || 0) + quantity));
  }

  const items = [...quantities.entries()].map(([key, quantity]) => {
    const line = (delivery.items as any).id(key);
    if (!line || !(key in returnable)) throw new GoodsReturnError('Nothing was rejected on one of these lines');
    if (quantity > returnable[key] + 1e-9) {
      throw new GoodsReturnError(`Only ${returnable[key]} still to go back for ${line.description || 'this line'}`);
    }
    return { deliveryItem: line._id, poItem: line.poItem, description: line.description, quantity };
  });
  if (items.length === 0) throw new GoodsReturnError('Enter the quantity going back on at least one line');

  const takenBy = input.takenBy && typeof input.takenBy === 'object' ? input.takenBy : {};
  const returnNumber = await nextNumber(delivery, { type: 'goodsReturn', prefix: GOODS_RETURN_NUMBER_PREFIX });

  delivery.returns.push({
    returnNumber,
    returnedAt: returnDateFrom(input.returnedAt),
    method: input.method,
    takenBy: {
      name: String(takenBy.name || '').trim(),
      idNumber: takenBy.idNumber ? String(takenBy.idNumber).trim() : undefined,
      vehicleRegistration: takenBy.vehicleRegistration ? String(takenBy.vehicleRegistration).trim() : undefined
    },
    items,
    notes: input.notes ? String(input.notes).trim() : undefined,
    recordedBy: user._id,
    recordedAt: new Date()
  });
  // Makes the save conditional on the version read above (see the note on this function).
  delivery.increment();

  try {
    await delivery.save();
  } catch (error: any) {
    if (error?.name === 'VersionError') {
      throw new GoodsReturnError(
        'This voucher changed while you were recording the return. Check what is still to go back and try again.',
        409
      );
    }
    throw error;
  }

  return { entry: delivery.returns[delivery.returns.length - 1], balance: goodsReturnBalance(delivery) };
}

/** `Item A: 2; Item B: 1` for a notice. */
function listed(lines: Array<{ description?: string; quantity: number }>): string {
  return lines.map((line) => `${line.description || 'Item'}: ${line.quantity}`).join('; ');
}

/**
 * Tell the supplier and procurement that rejected goods have gone back, and
 * what, if anything, is still waiting. Expects purchaseOrder and supplier
 * populated on the delivery.
 */
export async function notifyGoodsReturned(delivery: any, entry: any, balance: GoodsReturnBalance, user: any): Promise<void> {
  const poNumber = delivery.purchaseOrder?.poNumber || '';
  const grv = delivery.grvNumber || '';
  const day = dateKey(entry.returnedAt) || '';
  const who = entry.takenBy?.name || '';
  const gone = listed(entry.items || []);
  const waiting = balance.lines
    .filter((line) => line.outstanding > 0)
    .map((line) => ({ description: line.description, quantity: line.outstanding }));
  const deadline = dateKey(delivery.returnDeadline);
  const collected = entry.method === 'supplier_collected';

  const metadata = {
    returnNumber: entry.returnNumber,
    returnId: String(entry._id),
    deliveryId: String(delivery._id),
    grvNumber: grv,
    poNumber,
    method: entry.method,
    returnedAt: entry.returnedAt,
    returned: balance.returned,
    outstanding: balance.outstanding,
    lines: (entry.items || []).map((line: any) => ({ description: line.description, quantity: line.quantity }))
  };

  const supplierId = idOf(delivery.supplier);
  if (supplierId) {
    await notifySupplier(supplierId, {
      type: 'goods_returned',
      title: 'Rejected goods returned',
      message:
        `Rejected goods from your delivery for Purchase Order ${poNumber} (GRV ${grv}) were ` +
        (collected ? `collected on ${day}${who ? ` by ${who}` : ''}` : `delivered back to you on ${day}${who ? `, received by ${who}` : ''}`) +
        `: ${gone}. Goods return note ${entry.returnNumber}.` +
        (waiting.length > 0
          ? ` Still waiting for you to collect: ${listed(waiting)}${deadline ? ` (by ${deadline})` : ''}.`
          : ' Nothing more is waiting to be collected from this delivery.'),
      entity: 'Delivery',
      entityId: delivery._id,
      relatedUser: user?._id,
      metadata
    });
  }

  // Filed against the order, which procurement can open; the deliveries screen is for stores.
  await notifyUsersByRole('procurement_officer', {
    type: 'goods_returned',
    title: 'Rejected goods returned to supplier',
    message:
      `Rejected goods from GRV ${grv} (Purchase Order ${poNumber}) went back to ` +
      `${delivery.supplier?.companyName || 'the supplier'} on ${day}` +
      ` (${collected ? 'collected by the supplier' : 'delivered back to the supplier'}): ${gone}.` +
      ` Goods return note ${entry.returnNumber}.` +
      (waiting.length > 0
        ? ` Still on site: ${listed(waiting)}${deadline ? ` (return deadline ${deadline})` : ''}.`
        : ' All rejected goods on this voucher have now gone back.'),
    entity: delivery.purchaseOrder ? 'PurchaseOrder' : 'Delivery',
    entityId: delivery.purchaseOrder ? idOf(delivery.purchaseOrder) : delivery._id,
    relatedUser: user?._id,
    metadata
  });
}
