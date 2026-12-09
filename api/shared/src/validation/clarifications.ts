/**
 * Form validators for RFQ clarifications: a supplier's question about an RFQ
 * and procurement's answer to it.
 *
 * Built from the helpers in rules.ts; see that file for the conventions.
 */
import { CLARIFICATION_TOPICS } from '../constants/clarifications.js';
import {
  FormErrors,
  TEXT_LIMITS,
  isBlank,
  maxLength,
  objectId,
  oneOf,
  required,
  type FieldErrors
} from './rules.js';

/** Longest question or answer. */
export const CLARIFICATION_TEXT_MAX_LENGTH = TEXT_LIMITS.long;

export interface ClarificationQuestionInput {
  topic?: unknown;
  /** The RFQ line the question is about; empty when it is about the RFQ as a whole. */
  rfqLineId?: unknown;
  question?: unknown;
}

/** A supplier's question on an RFQ. */
export function validateClarificationQuestion(input: ClarificationQuestionInput): FieldErrors {
  const v = new FormErrors();
  v.add(
    'topic',
    required(input.topic, 'Choose what your question is about'),
    oneOf(input.topic, CLARIFICATION_TOPICS, 'Choose a topic from the list')
  );
  v.add('rfqLineId', objectId(input.rfqLineId, 'Choose an item from this RFQ'));
  v.add(
    'question',
    required(input.question, 'Enter your question'),
    maxLength(input.question, CLARIFICATION_TEXT_MAX_LENGTH, 'Question')
  );
  return v.errors;
}

export interface ClarificationAnswerInput {
  answer?: unknown;
  /** True to show the question and answer to every invited supplier; false to answer only the one who asked. */
  shared?: unknown;
}

/** Procurement's answer to a supplier's question. */
export function validateClarificationAnswer(input: ClarificationAnswerInput): FieldErrors {
  const v = new FormErrors();
  v.add(
    'answer',
    required(input.answer, 'Enter the answer'),
    maxLength(input.answer, CLARIFICATION_TEXT_MAX_LENGTH, 'Answer')
  );
  v.add(
    'shared',
    !isBlank(input.shared) && typeof input.shared !== 'boolean'
      ? 'Choose whether every invited supplier sees this answer'
      : ''
  );
  return v.errors;
}
