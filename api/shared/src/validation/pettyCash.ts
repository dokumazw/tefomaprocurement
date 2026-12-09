/**
 * Form validators for petty cash: sending a requisition to petty cash, taking
 * it back, and recording the purchase.
 *
 * Built from the helpers in rules.ts; see that file for the conventions. The
 * unit's petty cash limit is policy, not shape, so the API checks it.
 */
import { SUPPORTED_CURRENCY_CODES } from '../constants/currencies.js';
import { ALLOWED_ATTACHMENT_MIME_TYPES, MAX_ATTACHMENT_BYTES } from '../constants/equipmentDetails.js';
import {
  FormErrors,
  TEXT_LIMITS,
  isBlank,
  maxLength,
  notFuture,
  number,
  oneOf,
  reason,
  required,
  type FieldErrors
} from './rules.js';

/** Rough size of an inline file (a data URI or bare base64), the same sum the API makes: base64 grows by 4/3. */
function approximateBytes(fileData: unknown): number {
  const data = typeof fileData === 'string' ? fileData : '';
  const payload = data.includes(',') ? data.split(',')[1] : data;
  return Math.floor((payload?.length || 0) * 0.75);
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/* ── Sending a requisition to petty cash, and taking it back ─────────── */

export interface PettyCashMarkInput {
  reason?: unknown;
}

/** Why this requisition is bought from petty cash rather than sourced. */
export function validatePettyCashMark(input: PettyCashMarkInput): FieldErrors {
  const v = new FormErrors();
  v.add('reason', reason(input?.reason, 'Say why this is being bought from petty cash'));
  return v.errors;
}

export interface PettyCashUnmarkInput {
  reason?: unknown;
}

/** Returning a requisition to the procurement route. A note is welcome, not required. */
export function validatePettyCashUnmark(input: PettyCashUnmarkInput): FieldErrors {
  const v = new FormErrors();
  v.add('reason', maxLength(input?.reason, TEXT_LIMITS.long, 'Note'));
  return v.errors;
}

/* ── Recording the purchase ──────────────────────────────────────────── */

export interface PettyCashReceiptFileInput {
  fileName?: unknown;
  fileData?: unknown;
  mimeType?: unknown;
}

export interface PettyCashReceiptInput {
  vendorName?: unknown;
  amount?: unknown;
  /** Left empty, the unit's base currency is used. */
  currency?: unknown;
  receiptNumber?: unknown;
  purchasedAt?: unknown;
  purchasedByName?: unknown;
  notes?: unknown;
  /** The receipt's photo or PDF. Optional. */
  receipt?: PettyCashReceiptFileInput | null;
}

/** Whether a receipt file was sent at all: an empty object is none. */
export function hasPettyCashReceiptFile(receipt: unknown): boolean {
  const file = asRecord(receipt);
  return !isBlank(file.fileData) || !isBlank(file.fileName);
}

/** The purchase as it was made: who sold it, for how much, on which receipt, when, and who went to buy it. */
export function validatePettyCashReceipt(input: PettyCashReceiptInput): FieldErrors {
  const v = new FormErrors();
  const megabytes = Math.round(MAX_ATTACHMENT_BYTES / (1024 * 1024));

  v.add(
    'vendorName',
    required(input?.vendorName, 'Enter who it was bought from'),
    maxLength(input?.vendorName, TEXT_LIMITS.name, 'Vendor name')
  );
  v.add(
    'amount',
    required(input?.amount, 'Enter the amount paid'),
    number(input?.amount, { label: 'Amount paid', greaterThan: 0, decimals: 2 })
  );
  v.add('currency', oneOf(input?.currency, SUPPORTED_CURRENCY_CODES, 'Choose a currency from the list'));
  v.add(
    'receiptNumber',
    required(input?.receiptNumber, 'Enter the receipt number'),
    maxLength(input?.receiptNumber, TEXT_LIMITS.name, 'Receipt number')
  );
  v.add(
    'purchasedAt',
    required(input?.purchasedAt, 'Enter the date it was bought'),
    notFuture(input?.purchasedAt, 'Date bought')
  );
  v.add(
    'purchasedByName',
    required(input?.purchasedByName, 'Enter who bought it'),
    maxLength(input?.purchasedByName, TEXT_LIMITS.name, 'Bought by')
  );
  v.add('notes', maxLength(input?.notes, TEXT_LIMITS.long, 'Notes'));

  if (hasPettyCashReceiptFile(input?.receipt)) {
    const file = asRecord(input?.receipt);
    v.add(
      'receipt',
      required(file.fileName, 'Add the receipt file again'),
      required(file.fileData, 'Add the receipt file again'),
      maxLength(file.fileName, TEXT_LIMITS.short, 'File name'),
      required(file.mimeType, 'Use a JPEG, PNG, WebP, HEIC or PDF file'),
      oneOf(file.mimeType, ALLOWED_ATTACHMENT_MIME_TYPES, 'Use a JPEG, PNG, WebP, HEIC or PDF file'),
      approximateBytes(file.fileData) > MAX_ATTACHMENT_BYTES ? `Use a file of ${megabytes}MB or less` : ''
    );
  }
  return v.errors;
}
