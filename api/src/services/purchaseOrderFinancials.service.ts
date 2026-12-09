import mongoose from 'mongoose';
import { creditDaysOverdue, creditDueDateKey, dateKey } from '@fossil/shared';
import { Delivery, Invoice, PurchaseOrder } from '../models/index.js';

export async function syncPurchaseOrderFinancials(
  poId: mongoose.Types.ObjectId | string
): Promise<void> {
  const invoices = await Invoice.find({
    purchaseOrder: poId,
    isDeleted: false,
    status: { $nin: ['rejected', 'cancelled', 'draft'] }
  });

  const totalInvoiced = invoices.reduce((sum, inv) => sum + inv.totalAmount, 0);
  const totalPaid = invoices.reduce((sum, inv) => sum + (inv.amountPaid || 0), 0);

  await PurchaseOrder.findByIdAndUpdate(poId, { totalInvoiced, totalPaid });
}

/*
 * Orders bought on credit: what is still owed, and when it falls due.
 *
 * Nothing here is stored. Everything is read from the order's `paymentBasis`,
 * `creditDays`, `status`, `totalAmount` and `totalPaid`, its invoices and its
 * goods received vouchers, so a report can use the same functions and get the
 * same answer as the screens.
 */

/** Orders whose goods have arrived, in part or in full. */
export const DELIVERED_PO_STATUSES = ['partially_received', 'completed'] as const;

/** Invoices that bill the order: not a draft, and not turned down or withdrawn. */
const LIVE_INVOICE_FILTER = { isDeleted: false, status: { $nin: ['rejected', 'cancelled', 'draft'] } };

/**
 * How far short of its total an order may be and still count as paid. The
 * same allowance the three-way match gives an invoice (2%, or 1 in the order's
 * currency if that is more), so an invoice approved a few cents under the
 * order does not leave it "unpaid" for ever. Capped at half the total so a
 * very small order is not paid before anything is.
 */
const PAID_ALLOWANCE_PERCENT = 0.02;
const PAID_ALLOWANCE_ABSOLUTE = 1;

function paidAllowance(totalAmount: number): number {
  return Math.min(totalAmount / 2, Math.max(PAID_ALLOWANCE_ABSOLUTE, totalAmount * PAID_ALLOWANCE_PERCENT));
}

/** Whether the order's payments cover its total. */
export function isPurchaseOrderFullyPaid(order: { totalAmount?: number; totalPaid?: number }): boolean {
  const total = Number(order?.totalAmount) || 0;
  const paid = Number(order?.totalPaid) || 0;
  return total - paid <= paidAllowance(total);
}

/**
 * Query for "delivered on credit and not yet fully paid": a credit order with
 * goods received, in part or in full, whose payments do not yet cover its
 * total. Spread it into a PurchaseOrder filter. The same test as
 * isPurchaseOrderFullyPaid, written for the database.
 */
export function creditDeliveredUnpaidFilter(): Record<string, any> {
  return {
    paymentBasis: 'credit',
    status: { $in: [...DELIVERED_PO_STATUSES] },
    $expr: {
      $gt: [
        { $subtract: ['$totalAmount', { $ifNull: ['$totalPaid', 0] }] },
        {
          $min: [
            { $divide: ['$totalAmount', 2] },
            { $max: [PAID_ALLOWANCE_ABSOLUTE, { $multiply: ['$totalAmount', PAID_ALLOWANCE_PERCENT] }] }
          ]
        }
      ]
    }
  };
}

/** When payment on a credit order falls due. Worked out on read, never stored. */
export interface CreditPaymentDue {
  /** What the credit period is counted from. */
  countedFrom: 'invoice' | 'goods_received';
  /** The unpaid invoice it is counted from, when there is one. */
  invoiceNumber?: string;
  /** The day it is counted from: YYYY-MM-DD, Zimbabwe time. */
  fromDate: string;
  /** The day payment falls due: YYYY-MM-DD, Zimbabwe time. */
  dueDate: string;
  /** True from the day after the due day, while the order is not fully paid. */
  overdue: boolean;
  /** Whole days past the due day; 0 when not overdue. */
  daysOverdue: number;
}

/**
 * When payment falls due on each credit order given, keyed by order id.
 *
 * Counted from the invoice date: the earliest invoice not yet paid. Before
 * anything unpaid is on file it is counted from the day the goods were fully
 * received, the date on the last goods received voucher. An order has no
 * entry when it is not on credit, is fully paid or cancelled, or has neither
 * an unpaid invoice nor all its goods in.
 */
export async function creditPaymentDueForOrders(
  orders: any[],
  now: Date = new Date()
): Promise<Map<string, CreditPaymentDue>> {
  const due = new Map<string, CreditPaymentDue>();
  const credit = (orders || []).filter(
    (o) =>
      o &&
      o.paymentBasis === 'credit' &&
      Number(o.creditDays) > 0 &&
      o.status !== 'cancelled' &&
      !isPurchaseOrderFullyPaid(o)
  );
  if (!credit.length) return due;

  const entry = (order: any, countedFrom: CreditPaymentDue['countedFrom'], from: unknown, invoiceNumber?: string) => {
    const fromDate = dateKey(from);
    const dueDate = creditDueDateKey(from, order.creditDays);
    if (!fromDate || !dueDate) return;
    const daysOverdue = creditDaysOverdue(dueDate, now);
    due.set(String(order._id), {
      countedFrom,
      ...(invoiceNumber ? { invoiceNumber } : {}),
      fromDate,
      dueDate,
      overdue: daysOverdue > 0,
      daysOverdue
    });
  };

  // The earliest unpaid invoice on each order: that payment falls due first.
  const invoices: any[] = await Invoice.find({
    ...LIVE_INVOICE_FILTER,
    purchaseOrder: { $in: credit.map((o) => o._id) },
    status: { $nin: [...LIVE_INVOICE_FILTER.status.$nin, 'paid'] }
  })
    .select('purchaseOrder invoiceNumber invoiceDate')
    .sort({ invoiceDate: 1 })
    .lean();
  const earliestUnpaid = new Map<string, any>();
  for (const invoice of invoices) {
    const key = String(invoice.purchaseOrder);
    if (!earliestUnpaid.has(key)) earliestUnpaid.set(key, invoice);
  }

  const awaitingInvoice: any[] = [];
  for (const order of credit) {
    const invoice = earliestUnpaid.get(String(order._id));
    if (invoice) entry(order, 'invoice', invoice.invoiceDate, invoice.invoiceNumber);
    else if (order.status === 'completed') awaitingInvoice.push(order);
  }

  if (awaitingInvoice.length) {
    // Fully received and not yet billed for the balance: counted from the day
    // the last goods arrived, as written on the goods received voucher.
    const deliveries: any[] = await Delivery.find({
      purchaseOrder: { $in: awaitingInvoice.map((o) => o._id) },
      isDeleted: false,
      status: { $nin: ['pending', 'rejected'] }
    })
      .select('purchaseOrder deliveryDate')
      .sort({ deliveryDate: -1 })
      .lean();
    const lastDelivery = new Map<string, any>();
    for (const delivery of deliveries) {
      const key = String(delivery.purchaseOrder);
      if (!lastDelivery.has(key)) lastDelivery.set(key, delivery);
    }
    for (const order of awaitingInvoice) {
      const delivery = lastDelivery.get(String(order._id));
      if (delivery) entry(order, 'goods_received', delivery.deliveryDate);
    }
  }

  return due;
}

/** The same for one order; null when nothing is due on it. */
export async function creditPaymentDue(order: any, now: Date = new Date()): Promise<CreditPaymentDue | null> {
  if (!order) return null;
  return (await creditPaymentDueForOrders([order], now)).get(String(order._id)) || null;
}

/**
 * Narrow an order list query by its payment filter: ?payment=credit, cash,
 * not_stated (no basis on the order) or credit_unpaid (delivered on credit and
 * not yet fully paid). Any other value leaves the query as it was. Added under
 * $and so it cannot overwrite a status the caller already filtered on.
 */
export function applyPaymentFilter(query: Record<string, any>, payment: unknown): void {
  const fragment =
    payment === 'credit' || payment === 'cash'
      ? { paymentBasis: payment }
      : payment === 'not_stated'
        ? // Matches a missing field as well as a null one.
          { paymentBasis: null }
        : payment === 'credit_unpaid'
          ? creditDeliveredUnpaidFilter()
          : null;
  if (fragment) query.$and = [...(query.$and || []), fragment];
}

/**
 * The orders as they would be sent, each with `creditPaymentDue`: when payment
 * falls due on a credit order, or null when nothing is due on it. The orders
 * must carry paymentBasis, creditDays, status, totalAmount and totalPaid.
 */
export async function withCreditPaymentDue(orders: any[]): Promise<any[]> {
  const due = await creditPaymentDueForOrders(orders);
  return orders.map((order) => ({
    ...(typeof order?.toJSON === 'function' ? order.toJSON() : order),
    creditPaymentDue: due.get(String(order._id)) || null
  }));
}
