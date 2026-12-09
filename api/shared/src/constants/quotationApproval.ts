/**
 * The requesting department head's decision on the quotation procurement
 * selected. `not_applicable` is recorded, with a reason, when the RFQ has no
 * requesting department to ask.
 */
export const DEPT_HOD_QUOTATION_STATUSES = ['pending', 'approved', 'rejected', 'not_applicable'] as const;
export type DeptHodQuotationStatus = (typeof DEPT_HOD_QUOTATION_STATUSES)[number];

/**
 * Where the step stands for a selection, as the screens show it. Two states
 * are never stored: `not_required` is an award the Head of Procurement
 * authorized before the step existed, and `none` is a quotation or line with
 * no selection yet.
 */
export const DEPT_HOD_STEP_STATES = [...DEPT_HOD_QUOTATION_STATUSES, 'not_required', 'none'] as const;
export type DeptHodStepState = (typeof DEPT_HOD_STEP_STATES)[number];

export const DEPT_HOD_STEP_LABELS: Record<DeptHodStepState, string> = {
  pending: 'Awaiting department head',
  approved: 'Approved by department head',
  rejected: 'Rejected by department head',
  not_applicable: 'Department head approval not needed',
  not_required: 'Authorized before this step was introduced',
  none: 'No quotation selected yet'
};

/** The Head of Procurement may authorize only once the step is in one of these states. */
export function deptHodStepSatisfied(state: DeptHodStepState | null | undefined): boolean {
  return state === 'approved' || state === 'not_applicable' || state === 'not_required';
}

/** What the department head can answer. */
export const DEPT_HOD_DECISIONS = ['approve', 'reject'] as const;
export type DeptHodDecision = (typeof DEPT_HOD_DECISIONS)[number];
