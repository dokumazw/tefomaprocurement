/**
 * Validators for this feature's forms, run on screen and by the API.
 * Built from the helpers in rules.ts; see that file for the conventions.
 */
import { DEPT_HOD_DECISIONS } from '../constants/quotationApproval.js';
import {
  FormErrors,
  TEXT_LIMITS,
  isBlank,
  maxLength,
  objectId,
  oneOf,
  reason,
  required,
  type FieldErrors
} from './rules.js';

/** One split-award line being decided, with the quotation the head was shown for it. */
export interface QuotationHodDecisionLine {
  rfqLineId?: unknown;
  quotationId?: unknown;
}

export interface QuotationHodDecisionInput {
  decision?: unknown;
  comments?: unknown;
  /** The selected quotation, for a whole-quotation decision. */
  quotationId?: unknown;
  /** The lines decided, for a split award. Given instead of `quotationId`. */
  lines?: unknown;
}

const isId = (value: unknown): boolean => !isBlank(value) && objectId(value, 'x') === '';

/**
 * The requesting department head's answer on a selected quotation, or on
 * selected lines of a split award.
 *
 * The answer names the quotation it is about, so a decision made on a screen
 * that has gone stale (procurement changed the selection meanwhile) is refused
 * rather than applied to a quotation the head never saw. Comments are optional
 * to approve; rejecting needs the reason, which procurement reads before
 * selecting again.
 */
export function validateQuotationHodDecision(input: QuotationHodDecisionInput): FieldErrors {
  const v = new FormErrors();
  v.add(
    'decision',
    required(input.decision, 'Choose to approve or reject'),
    oneOf(input.decision, DEPT_HOD_DECISIONS, 'Choose to approve or reject')
  );

  if (input.decision === 'reject') {
    v.add('comments', reason(input.comments, 'Say why you are rejecting this selection'));
  } else {
    v.add('comments', maxLength(input.comments, TEXT_LIMITS.long, 'Comments'));
  }

  if (isBlank(input.lines)) {
    v.add(
      'quotationId',
      required(input.quotationId, 'Choose the quotation to decide'),
      objectId(input.quotationId, 'Choose the quotation to decide')
    );
  } else {
    const lines = Array.isArray(input.lines) ? (input.lines as QuotationHodDecisionLine[]) : null;
    const ok = lines !== null && lines.every((line) => line && isId(line.rfqLineId) && isId(line.quotationId));
    v.add('lines', ok ? '' : 'Choose the lines to decide');
  }

  return v.errors;
}
