import React from 'react';
import {
  CREDIT_DAYS_MAX,
  CREDIT_DAYS_MIN,
  PAYMENT_BASES,
  PAYMENT_BASIS_LABELS,
  PAYMENT_BASIS_NOT_STATED_LABEL,
  creditDaysOverdue,
  creditDueDateKey,
  paymentBasisLabel,
  type FieldErrors
} from '@fossil/shared';
import FieldError from './FieldError';

/** What the two boxes hold. Text, as typed; the validator reads them as they are. */
export type PaymentBasisValues = { paymentBasis: string; creditDays: string };

export const EMPTY_PAYMENT_BASIS: PaymentBasisValues = { paymentBasis: '', creditDays: '' };

const INPUT =
  'w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary';

/**
 * Cash or credit, and the credit period when it is credit. Used on the
 * purchase order form and on the order page's "Payment basis" action, so both
 * ask the same way. Checked by validatePaymentBasis.
 */
export default function PaymentBasisFields({ values, onChange, errors, invalid }: {
  values: PaymentBasisValues;
  onChange: (values: PaymentBasisValues) => void;
  errors: FieldErrors;
  /** The form's `invalid`, which marks a field that failed its check. */
  invalid: (field: string) => Record<string, unknown>;
}) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <div>
        <label htmlFor="po-payment-basis" className="block text-sm font-medium text-gray-700 mb-2">
          Payment <span className="text-gray-400 font-normal">(optional)</span>
        </label>
        <select
          id="po-payment-basis"
          value={values.paymentBasis}
          onChange={(e) => onChange({ ...values, paymentBasis: e.target.value })}
          className={INPUT}
          {...invalid('paymentBasis')}
        >
          <option value="">{PAYMENT_BASIS_NOT_STATED_LABEL}</option>
          {PAYMENT_BASES.map((basis) => (
            <option key={basis} value={basis}>{PAYMENT_BASIS_LABELS[basis]}</option>
          ))}
        </select>
        <FieldError message={errors.paymentBasis} />
      </div>
      {values.paymentBasis === 'credit' && (
        <div>
          <label htmlFor="po-credit-days" className="block text-sm font-medium text-gray-700 mb-2">
            Credit period in days <span className="text-red-500">*</span>
          </label>
          <input
            id="po-credit-days"
            type="number"
            inputMode="numeric"
            min={CREDIT_DAYS_MIN}
            max={CREDIT_DAYS_MAX}
            step={1}
            placeholder="30"
            value={values.creditDays}
            onChange={(e) => onChange({ ...values, creditDays: e.target.value })}
            className={INPUT}
            {...invalid('creditDays')}
          />
          <FieldError message={errors.creditDays} />
          <p className="mt-1 text-xs text-gray-500">Payment falls due this many days after the invoice date.</p>
        </div>
      )}
    </div>
  );
}

/** A day key (YYYY-MM-DD) as a date for reading, e.g. 09 Dec 2026. */
export function formatDayKey(key?: string | null): string {
  if (!key) return '';
  // Noon UTC, so no time zone can move it onto the day before or after.
  return new Date(`${key}T12:00:00Z`).toLocaleDateString('en-ZA', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC'
  });
}

/**
 * When a credit invoice falls due: its invoice date plus the order's credit
 * days. Null for an invoice on an order that is not on credit. `overdue` is
 * for an invoice still owed; a paid one is never overdue.
 */
export function invoiceCreditDue(invoice: any, order: any = invoice?.purchaseOrder) {
  if (!invoice || order?.paymentBasis !== 'credit') return null;
  const dueDate = creditDueDateKey(invoice.invoiceDate, order.creditDays);
  if (!dueDate) return null;
  const owed = !['paid', 'rejected', 'cancelled'].includes(invoice.status);
  const daysOverdue = owed ? creditDaysOverdue(dueDate) : 0;
  return { dueDate, daysOverdue, overdue: daysOverdue > 0, owed };
}

/**
 * "Due 08 Jan 2027", in red with the days once it is overdue. Renders nothing
 * without a due date. `settled` is for a bill already paid: it keeps the date
 * and drops the overdue mark. `paidOn` is for a payment made: it says how many
 * days after the due day it was paid, if it was late. Without `daysOverdue`
 * the days are counted to today.
 */
export function CreditDueNote({ dueDate, daysOverdue, settled = false, paidOn, className = '' }: {
  dueDate?: string | null;
  daysOverdue?: number;
  settled?: boolean;
  paidOn?: string | Date | null;
  className?: string;
}) {
  if (!dueDate) return null;
  const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
  if (paidOn) {
    const late = creditDaysOverdue(dueDate, new Date(paidOn));
    return (
      <span className={`${late > 0 ? 'text-red-700 font-medium' : 'text-gray-600'} ${className}`}>
        Was due {formatDayKey(dueDate)}
        {late > 0 ? ` · paid ${days(late)} late` : ' · paid on time'}
      </span>
    );
  }
  const pastDue = daysOverdue ?? creditDaysOverdue(dueDate);
  const overdue = !settled && pastDue > 0;
  return (
    <span className={`${overdue ? 'text-red-700 font-medium' : 'text-gray-600'} ${className}`}>
      {settled ? 'Was due' : 'Due'} {formatDayKey(dueDate)}
      {overdue && ` · overdue by ${days(pastDue)}`}
    </span>
  );
}

/**
 * The earliest day a payment's credit invoices fell due, from its invoices as
 * the payments list sends them (each with its order's terms). Null when none
 * of them is on credit.
 */
export function paymentCreditDueDate(payment: any): string | null {
  const dates = (payment?.invoices || [])
    .map((invoice: any) => invoiceCreditDue({ ...invoice, status: 'approved' })?.dueDate)
    .filter(Boolean)
    .sort();
  return dates[0] || null;
}

/** "Credit, 30 days", "Cash" or "Not stated", as a small badge for lists. */
export function PaymentBasisBadge({ order }: { order: any }) {
  const basis = order?.paymentBasis;
  const tone =
    basis === 'credit'
      ? 'bg-amber-100 text-amber-800'
      : basis === 'cash'
        ? 'bg-emerald-100 text-emerald-700'
        : 'bg-gray-100 text-gray-500';
  return (
    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${tone}`}>
      {paymentBasisLabel(basis, order?.creditDays)}
    </span>
  );
}
