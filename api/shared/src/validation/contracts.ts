/**
 * Validators for the supplier contract forms, run on screen and by the API.
 * Built from the helpers in rules.ts; see that file for the conventions.
 */
import {
  CONTRACT_DOCUMENT_MAX_BYTES,
  CONTRACT_MAX_NOTICE_DAYS,
  CONTRACT_TYPES
} from '../constants/contracts.js';
import { SUPPORTED_CURRENCY_CODES } from '../constants/currencies.js';
import {
  FormErrors,
  TEXT_LIMITS,
  date,
  isBlank,
  maxLength,
  money,
  notBefore,
  notFuture,
  number,
  oneOf,
  reason,
  required,
  text,
  type FieldErrors
} from './rules.js';

/** Longest contract reference: room for a supplier's own numbering as well as ours. */
export const CONTRACT_REFERENCE_MAX_LENGTH = 60;

/** Bytes in a data URL or raw base64 string, estimated as the API does; null when there is none. */
function base64Bytes(fileData: unknown): number | null {
  if (typeof fileData !== 'string' || !fileData) return null;
  const payload = fileData.includes(',') ? fileData.split(',')[1] : fileData;
  return Math.floor((payload?.length || 0) * 0.75);
}

export interface ContractDocumentInput {
  fileName?: unknown;
  /** The file as a data URL or base64, as sent to the API. */
  fileData?: unknown;
  /** The chosen file's size in bytes, for the screen's check before the file is read. */
  fileSize?: unknown;
}

/**
 * The signed document's own checks, shared by the contract form (where the
 * document is optional) and by replacing the document (where it is the point).
 * At most 5 MB, as for a supplier's compliance documents; the type is not
 * restricted, and a type the viewer cannot show is served as a download.
 */
function documentErrors(v: FormErrors, values: ContractDocumentInput, isRequired: boolean): void {
  // The screen checks the chosen file's size before reading it; the API
  // checks the file that arrived.
  const checkingChosenFile = values.fileData === undefined && typeof values.fileSize === 'number';
  const present = checkingChosenFile || !isBlank(values.fileData) || !isBlank(values.fileName);
  if (!present && !isRequired) return;

  const bytes = checkingChosenFile ? (values.fileSize as number) : base64Bytes(values.fileData);
  v.add(
    'fileData',
    checkingChosenFile ? '' : required(values.fileData, 'Choose the signed document to upload'),
    !checkingChosenFile && !isBlank(values.fileData) && typeof values.fileData !== 'string'
      ? 'Choose the signed document to upload'
      : '',
    required(values.fileName, 'Choose the signed document to upload'),
    maxLength(values.fileName, 255, 'File name'),
    bytes !== null && bytes > CONTRACT_DOCUMENT_MAX_BYTES ? 'Choose a file of 5 MB or less' : ''
  );
}

export interface ContractInput extends ContractDocumentInput {
  title?: unknown;
  reference?: unknown;
  type?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  value?: unknown;
  currency?: unknown;
  paymentTerms?: unknown;
  noticeDays?: unknown;
  notes?: unknown;
}

/**
 * Add a contract, or edit its details. The end date may be left empty for a
 * contract that runs until it is terminated, and the signed document may
 * follow later. Dates in the past are accepted, since contracts already
 * running, and ones that have ended, are captured for the record.
 */
export function validateContract(input: ContractInput | null | undefined): FieldErrors {
  const v = new FormErrors();
  const values = input || {};

  v.add('title', required(values.title, 'Enter the contract title'), maxLength(values.title, TEXT_LIMITS.short, 'Title'));
  v.add('reference', maxLength(values.reference, CONTRACT_REFERENCE_MAX_LENGTH, 'Reference number'));
  v.add(
    'type',
    required(values.type, 'Choose the contract type'),
    oneOf(values.type, CONTRACT_TYPES, 'Choose a contract type from the list')
  );
  v.add('startDate', required(values.startDate, 'Enter the start date'), date(values.startDate, 'Start date'));
  v.add(
    'endDate',
    date(values.endDate, 'End date'),
    notBefore(values.endDate, values.startDate, 'End date cannot be before the start date')
  );
  v.add('value', money(values.value, 'Contract value'));
  v.add(
    'currency',
    // A value means nothing without its currency; the currency alone is harmless.
    !isBlank(values.value) ? required(values.currency, 'Choose the currency') : '',
    isBlank(values.currency) ? '' : oneOf(text(values.currency).toUpperCase(), SUPPORTED_CURRENCY_CODES, 'Choose a currency from the list')
  );
  v.add('paymentTerms', maxLength(values.paymentTerms, TEXT_LIMITS.long, 'Payment terms'));
  v.add(
    'noticeDays',
    number(values.noticeDays, { label: 'Warning period', integer: true, min: 0, max: CONTRACT_MAX_NOTICE_DAYS })
  );
  v.add('notes', maxLength(values.notes, TEXT_LIMITS.long, 'Notes'));
  documentErrors(v, values, false);
  return v.errors;
}

/** Attach the signed document to a contract, or replace the one it has. */
export function validateContractDocument(input: ContractDocumentInput | null | undefined): FieldErrors {
  const v = new FormErrors();
  documentErrors(v, input || {}, true);
  return v.errors;
}

export interface ContractTerminationInput {
  /** The day the contract ended. */
  date?: unknown;
  reason?: unknown;
}

/**
 * Terminate a contract before its end date. The date is the day it ended, so
 * it cannot be in the future: a contract due to end later is given that end
 * date instead. It may fall before the start date, for a contract called off
 * before it began.
 */
export function validateContractTermination(
  input: ContractTerminationInput | null | undefined,
  { now = new Date() }: { now?: Date } = {}
): FieldErrors {
  const v = new FormErrors();
  const values = input || {};
  v.add(
    'date',
    required(values.date, 'Enter the date the contract was terminated'),
    date(values.date, 'Termination date'),
    notFuture(values.date, 'Termination date', now)
  );
  v.add('reason', reason(values.reason, 'Give the reason for terminating this contract'));
  return v.errors;
}
