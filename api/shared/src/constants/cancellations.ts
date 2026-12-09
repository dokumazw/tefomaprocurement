import { isProcurementHead } from './roles.js';

export const PR_CANCELLATION_REASONS = [
  { code: 'no_longer_required', label: 'No longer required' },
  { code: 'duplicate_request', label: 'Duplicate request' },
  { code: 'budget_unavailable', label: 'Budget no longer available' },
  { code: 'specification_changed', label: 'Specification changed — will re-raise' },
  { code: 'sourced_elsewhere', label: 'Sourced elsewhere / fulfilled manually' },
  { code: 'project_cancelled', label: 'Project or work order cancelled' },
  { code: 'other', label: 'Other (explain below)' }
] as const;

export const PO_CANCELLATION_REASONS = [
  { code: 'supplier_unable', label: 'Supplier unable to deliver' },
  { code: 'price_changed', label: 'Price or terms changed' },
  { code: 'no_longer_required', label: 'Goods no longer required' },
  { code: 'duplicate_po', label: 'Duplicate purchase order' },
  { code: 'requisition_cancelled', label: 'Linked requisition cancelled' },
  { code: 'supplier_default', label: 'Supplier default / contract ended' },
  { code: 'other', label: 'Other (explain below)' }
] as const;

export type PrCancellationReasonCode = (typeof PR_CANCELLATION_REASONS)[number]['code'];
export type PoCancellationReasonCode = (typeof PO_CANCELLATION_REASONS)[number]['code'];

/** PR statuses that can never be cancelled. */
export const PR_TERMINAL_STATUSES = ['fulfilled', 'completed', 'cancelled', 'rejected'] as const;

/** PO statuses that can never be cancelled. */
export const PO_TERMINAL_STATUSES = ['cancelled', 'completed', 'partially_received', 'issued'] as const;

/** PR statuses each role may cancel (subject to ownership / department checks). */
export const PR_CANCEL_BY_ROLE: Record<string, readonly string[]> = {
  end_user: ['draft', 'pending_hod'],
  // Their own restock requisitions, before the department head has decided.
  stores_officer: ['draft', 'pending_hod'],
  department_head: ['draft', 'pending_hod', 'stores_review'],
  procurement_officer: ['pending_acceptance', 'accepted', 'sourcing', 'quoted', 'ordered'],
  admin: [
    'draft',
    'pending_hod',
    'stores_review',
    'pending_acceptance',
    'accepted',
    'sourcing',
    'quoted',
    'ordered'
  ]
};

/** PO statuses each role may cancel (subject to invoice/delivery checks). */
export const PO_CANCEL_BY_ROLE: Record<string, readonly string[]> = {
  procurement_officer: [
    'draft',
    'pending_dept_hod',
    'pending_proc_hod',
    'pending_hod',
    'pending_finance',
    'pending_coo',
    'pending_approvals',
    'rejected',
    'approved'
  ],
  finance: ['pending_finance', 'pending_approvals', 'approved'],
  coo: ['pending_coo'],
  admin: [
    'draft',
    'pending_dept_hod',
    'pending_proc_hod',
    'pending_hod',
    'pending_finance',
    'pending_coo',
    'pending_approvals',
    'rejected',
    'approved'
  ]
};

/**
 * The rule sets above that apply to a user. The Head of Procurement is stored
 * as a department_head but carries procurement authority, so they are judged
 * as both: procurement's stages on any record, and a department head's stages
 * on their own department's requisitions (callers apply that scope).
 */
export function cancellationRolesFor(
  user: { role?: string | null; department?: any } | null | undefined
): string[] {
  if (!user?.role) return [];
  return isProcurementHead(user) ? ['procurement_officer', 'department_head'] : [user.role];
}

function unionOf(map: Record<string, readonly string[]>, roles: string[]): string[] {
  return Array.from(new Set(roles.flatMap((role) => map[role] || [])));
}

/** Every PR status this user may cancel at, before ownership/department checks. */
export function prCancelStatusesFor(user: Parameters<typeof cancellationRolesFor>[0]): string[] {
  return unionOf(PR_CANCEL_BY_ROLE, cancellationRolesFor(user));
}

/** Every PO status this user may cancel at. */
export function poCancelStatusesFor(user: Parameters<typeof cancellationRolesFor>[0]): string[] {
  return unionOf(PO_CANCEL_BY_ROLE, cancellationRolesFor(user));
}

export function isValidPrCancellationReason(code: string): boolean {
  return PR_CANCELLATION_REASONS.some((r) => r.code === code);
}

export function isValidPoCancellationReason(code: string): boolean {
  return PO_CANCELLATION_REASONS.some((r) => r.code === code);
}

export function getPrCancellationReasonLabel(code: string): string {
  return PR_CANCELLATION_REASONS.find((r) => r.code === code)?.label || code;
}

export function getPoCancellationReasonLabel(code: string): string {
  return PO_CANCELLATION_REASONS.find((r) => r.code === code)?.label || code;
}

/**
 * The role written on a history entry the system makes. Such an entry names no
 * user, and the screens show its author as SYSTEM_ACTOR_LABEL.
 */
export const SYSTEM_ACTOR_ROLE = 'system';
export const SYSTEM_ACTOR_LABEL = 'System';

/**
 * Reasons only the system gives. They are kept out of PR_CANCELLATION_REASONS
 * on purpose: that list is what a person picks from, and what a person's choice
 * is checked against, so nobody can cancel "as the system".
 */
export const PR_SYSTEM_CANCELLATION_REASONS = [
  { code: 'approval_timeout', label: 'Not approved in time: cancelled automatically' }
] as const;

/** The reason recorded on a requisition that waited too long for its department head. */
export function approvalTimeoutCancellationReason(days: number): string {
  return `Not approved within ${days} day${days === 1 ? '' : 's'}: cancelled automatically`;
}

/** Whether the system, and not a person, cancelled this record. */
export function isSystemCancellation(
  record:
    | {
        status?: string | null;
        cancelledBy?: unknown;
        statusHistory?: ReadonlyArray<{ action?: string | null; role?: string | null }> | null;
      }
    | null
    | undefined
): boolean {
  if (!record || record.status !== 'cancelled' || record.cancelledBy) return false;
  return (record.statusHistory || []).some(
    (entry) => entry?.action === 'cancelled' && entry?.role === SYSTEM_ACTOR_ROLE
  );
}
