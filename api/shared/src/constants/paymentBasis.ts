/**
 * How a purchase order is paid: cash, or on credit with a credit period in
 * days. Lets finance see and report "orders delivered on credit".
 *
 * Optional everywhere. An order raised before this existed, or one nobody
 * marked, has no basis: it reads as "Not stated" and goes through every step
 * exactly as before. The supplier's free-text payment terms are a separate
 * field and are left as they are.
 */
import { dateKey, isBlank, todayKey, toNumber } from '../validation/rules.js';

export const PAYMENT_BASES = ['cash', 'credit'] as const;
export type PaymentBasis = (typeof PAYMENT_BASES)[number];

export const PAYMENT_BASIS_LABELS: Record<PaymentBasis, string> = {
  cash: 'Cash',
  credit: 'Credit'
};

/** What an order with no basis shows. */
export const PAYMENT_BASIS_NOT_STATED_LABEL = 'Not stated';

/** The credit period accepted, in whole days. */
export const CREDIT_DAYS_MIN = 1;
export const CREDIT_DAYS_MAX = 365;

/**
 * The order list's payment filter. `not_stated` finds orders with no basis;
 * `credit_unpaid` is finance's "delivered on credit and not yet fully paid".
 */
export const PAYMENT_BASIS_FILTERS = ['credit', 'cash', 'not_stated', 'credit_unpaid'] as const;
export type PaymentBasisFilter = (typeof PAYMENT_BASIS_FILTERS)[number];

export const PAYMENT_BASIS_FILTER_LABELS: Record<PaymentBasisFilter, string> = {
  credit: 'On credit',
  cash: 'Cash',
  not_stated: 'Not stated',
  credit_unpaid: 'Delivered on credit, not fully paid'
};

/**
 * Order statuses in which procurement may still set or change the basis: up to
 * the point the supplier acknowledges the order (status `issued`). After that
 * the terms are what the supplier accepted and goods may be on the way.
 */
export const PAYMENT_BASIS_EDITABLE_STATUSES: readonly string[] = [
  'draft',
  'pending_hod',
  'pending_dept_hod',
  'pending_proc_hod',
  'pending_finance',
  'pending_coo',
  'pending_approvals',
  'approved',
  'rejected'
];

export function canEditPaymentBasis(status: unknown): boolean {
  return PAYMENT_BASIS_EDITABLE_STATUSES.includes(String(status));
}

/** Statuses in which the supplier already holds the order document. */
export function supplierHasOrderDocument(status: unknown): boolean {
  return ['approved', 'issued', 'partially_received', 'completed'].includes(String(status));
}

export function isPaymentBasis(value: unknown): value is PaymentBasis {
  return (PAYMENT_BASES as readonly unknown[]).includes(value);
}

/**
 * The two fields as they are stored, from what a form or request sent: a blank
 * basis is no basis, and credit days are kept only for a credit order. Run the
 * validator first; this does not check anything.
 */
export function normalisePaymentBasis(input: { paymentBasis?: unknown; creditDays?: unknown }): {
  paymentBasis?: PaymentBasis;
  creditDays?: number;
} {
  const basis = isPaymentBasis(input?.paymentBasis) ? input.paymentBasis : undefined;
  const days = basis === 'credit' ? toNumber(input?.creditDays) : null;
  return {
    paymentBasis: basis,
    creditDays: days !== null && !Number.isNaN(days) ? days : undefined
  };
}

/** "Credit, 30 days", "Cash", or "Not stated" for an order with no basis. */
export function paymentBasisLabel(basis: unknown, creditDays?: unknown): string {
  if (!isPaymentBasis(basis)) return PAYMENT_BASIS_NOT_STATED_LABEL;
  if (basis === 'cash') return PAYMENT_BASIS_LABELS.cash;
  const days = isBlank(creditDays) ? null : toNumber(creditDays);
  if (days === null || Number.isNaN(days)) return PAYMENT_BASIS_LABELS.credit;
  return `${PAYMENT_BASIS_LABELS.credit}, ${days} ${days === 1 ? 'day' : 'days'}`;
}

/**
 * The line printed on the order document: "Payment: credit, 30 days" or
 * "Payment: cash". Empty for an order with no basis, which prints no line.
 */
export function paymentBasisDocumentLine(basis: unknown, creditDays?: unknown): string {
  return isPaymentBasis(basis) ? `Payment: ${paymentBasisLabel(basis, creditDays).toLowerCase()}` : '';
}

/**
 * The day a credit payment falls due: `creditDays` after the day it counts
 * from (the invoice date, or the day the last goods arrived when nothing has
 * been invoiced). Both are calendar days in Zimbabwe time, as YYYY-MM-DD.
 * Null when there is no date or no credit period to count.
 */
export function creditDueDateKey(from: unknown, creditDays: unknown): string | null {
  const start = dateKey(from);
  const days = isBlank(creditDays) ? null : toNumber(creditDays);
  if (!start || days === null || !Number.isInteger(days) || days < 0) return null;
  const due = new Date(`${start}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + days);
  return due.toISOString().slice(0, 10);
}

/**
 * Whole days past the due day, in Zimbabwe time; 0 on the due day itself and
 * before it. A payment is overdue from the day after it fell due.
 */
export function creditDaysOverdue(dueDateKey: string | null | undefined, now: Date = new Date()): number {
  if (!dueDateKey) return 0;
  const due = Date.parse(`${dueDateKey}T00:00:00Z`);
  const today = Date.parse(`${todayKey(now)}T00:00:00Z`);
  if (Number.isNaN(due) || today <= due) return 0;
  return Math.round((today - due) / 86_400_000);
}
