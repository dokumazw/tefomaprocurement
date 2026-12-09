/**
 * Form validators for requests flagged as lacking specification: asking for
 * more detail, supplying it, closing a flag, and the filters on the list of
 * flags.
 *
 * Built from the helpers in rules.ts; see that file for the conventions.
 */
import { EQUIPMENT_FIELDS, MAX_ATTACHMENTS_PER_LINE, hasEquipmentDetails } from '../constants/equipmentDetails.js';
import { SPEC_FLAG_STATUS_FILTERS } from '../constants/specFlags.js';
import { validateRequisitionAttachments } from './requisitions.js';
import {
  FormErrors,
  TEXT_LIMITS,
  date,
  isBlank,
  maxLength,
  notBefore,
  objectId,
  oneOf,
  reason,
  required,
  type FieldErrors
} from './rules.js';

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/* ── Asking for more detail ──────────────────────────────────────────── */

export interface SpecFlagInput {
  reason?: unknown;
  /** The line it is about; empty when it is about the whole request. */
  lineId?: unknown;
}

/** A department head, stores or procurement saying what a supplier would still need to know. */
export function validateSpecFlag(input: SpecFlagInput): FieldErrors {
  const v = new FormErrors();
  v.add('reason', reason(input.reason, 'Say what detail is missing'));
  v.add('lineId', objectId(input.lineId, 'Choose the item again'));
  return v.errors;
}

/* ── Supplying the detail ────────────────────────────────────────────── */

export interface SpecDetailInput {
  specification?: unknown;
  equipment?: unknown;
  attachments?: unknown;
  note?: unknown;
}

export interface SpecDetailOptions {
  /** The flag is about the whole request, so the answer is a note and not a line's detail. */
  wholeRequest?: boolean;
  /** Photos already on the line, which count towards its limit. */
  existingAttachments?: number;
}

/**
 * The requester's answer to a flag. For a line, at least one of specification
 * text, equipment details or a photo; for the whole request, a note.
 */
export function validateSpecDetail(input: SpecDetailInput, options: SpecDetailOptions = {}): FieldErrors {
  const v = new FormErrors();

  if (options.wholeRequest) {
    v.add(
      'note',
      required(input.note, 'Write the detail that was asked for'),
      maxLength(input.note, TEXT_LIMITS.long, 'Detail')
    );
    return v.errors;
  }

  const equipment = asRecord(input.equipment);
  const attachments = Array.isArray(input.attachments) ? input.attachments : [];
  const nothingGiven =
    isBlank(input.specification) && !hasEquipmentDetails(equipment) && attachments.length === 0;

  v.add(
    'specification',
    nothingGiven ? 'Add a specification, equipment details or a photo' : '',
    maxLength(input.specification, TEXT_LIMITS.long, 'Specification')
  );
  for (const field of EQUIPMENT_FIELDS) {
    v.add(`equipment.${field.key}`, maxLength(equipment[field.key], TEXT_LIMITS.name, field.label));
  }

  // The line's limit counts the photos it already has.
  const existing = Math.max(0, Number(options.existingAttachments) || 0);
  const room = Math.max(0, MAX_ATTACHMENTS_PER_LINE - existing);
  if (existing > 0 && attachments.length > room) {
    v.add(
      'attachments',
      room === 0
        ? `This item already has ${MAX_ATTACHMENTS_PER_LINE} photos, the most one item can carry`
        : `This item already has ${existing} ${existing === 1 ? 'photo' : 'photos'}; attach no more than ${room} more`
    );
  }
  v.merge(validateRequisitionAttachments(input.attachments));

  v.add('note', maxLength(input.note, TEXT_LIMITS.long, 'Note'));
  return v.errors;
}

/* ── Closing a flag without more detail ──────────────────────────────── */

/** Whoever raised the flag, or procurement, saying why nothing more is needed. */
export function validateSpecFlagClosure(input: { note?: unknown }): FieldErrors {
  const v = new FormErrors();
  v.add('note', reason(input.note, 'Say why no more detail is needed'));
  return v.errors;
}

/* ── The list of flags ───────────────────────────────────────────────── */

export interface SpecFlagListInput {
  status?: unknown;
  department?: unknown;
  /** Flags raised on or after this day, in Zimbabwe time. */
  from?: unknown;
  /** Flags raised on or before this day, in Zimbabwe time. */
  to?: unknown;
}

export function validateSpecFlagList(input: SpecFlagListInput): FieldErrors {
  const v = new FormErrors();
  v.add('status', oneOf(input.status, SPEC_FLAG_STATUS_FILTERS, 'Choose open, resolved or all'));
  v.add('department', objectId(input.department, 'Choose the department again'));
  v.add('from', date(input.from, 'Start date'));
  v.add(
    'to',
    date(input.to, 'End date'),
    notBefore(input.to, input.from, 'The end date cannot be before the start date')
  );
  return v.errors;
}
