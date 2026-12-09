/**
 * Validator for an order's payment basis, run on screen and by the API: on the
 * purchase order form (through validatePurchaseOrder) and on the order page's
 * "Payment basis" action.
 * Built from the helpers in rules.ts; see that file for the conventions.
 */
import { CREDIT_DAYS_MAX, CREDIT_DAYS_MIN, PAYMENT_BASES } from '../constants/paymentBasis.js';
import { FormErrors, number, oneOf, required, type FieldErrors } from './rules.js';

export interface PaymentBasisInput {
  /** 'cash', 'credit', or blank for an order that does not state one. */
  paymentBasis?: unknown;
  /** Credit period in whole days. Read only for a credit order. */
  creditDays?: unknown;
}

/**
 * The basis is optional: blank is "Not stated" and is accepted. A credit order
 * must say for how many days; for cash, or no basis, the days are not read, so
 * a figure left in a hidden box does not block the form.
 */
export function validatePaymentBasis(input: PaymentBasisInput): FieldErrors {
  const v = new FormErrors();
  v.add('paymentBasis', oneOf(input?.paymentBasis, PAYMENT_BASES, 'Choose cash or credit'));
  if (input?.paymentBasis === 'credit') {
    v.add(
      'creditDays',
      required(input.creditDays, 'Enter the credit period in days'),
      number(input.creditDays, {
        label: 'Credit period',
        min: CREDIT_DAYS_MIN,
        max: CREDIT_DAYS_MAX,
        integer: true
      })
    );
  }
  return v.errors;
}
