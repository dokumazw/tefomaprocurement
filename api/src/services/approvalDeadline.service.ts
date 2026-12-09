import { Department, User } from '../models/index.js';
import { getRequisitionDeadlinePolicy, type RequisitionDeadlinePolicy } from './sbuSettings.service.js';

/**
 * How long a requisition may wait for its department head, and what is due.
 *
 * The decision itself is `decideApprovalDeadline`: a pure function of when the
 * wait began, the unit's days, what has already been sent and the time now. The
 * job (jobs/approvalDeadlineJobs.ts) acts on it and the requisition page shows
 * its date, so the two can never disagree. It is pinned by fixtures in
 * scripts/check-approval-deadlines.ts.
 *
 * Days are calendar days (weekends and holidays count), measured as whole
 * 24-hour periods from the moment the requisition was submitted.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** The only status the clock runs in. */
export const APPROVAL_WAIT_STATUS = 'pending_hod';

export type ApprovalDeadlineAction = 'none' | 'remind' | 'warn' | 'cancel';

/** What has already been sent for the current wait (PurchaseRequisition.approvalDeadline). */
export interface ApprovalDeadlineBookkeeping {
  remindedAt?: Date | string | null;
  warnedAt?: Date | string | null;
}

export interface ApprovalDeadlineDecision {
  action: ApprovalDeadlineAction;
  /** Whole days waited so far. */
  daysWaiting: number;
  /**
   * When the requisition will be cancelled if nobody decides; null when the
   * unit does not cancel. For `warn` this is the date the warning must name.
   */
  cancelOn: Date | null;
  /**
   * True when the usual date has already passed without a warning having gone
   * out (a backlog). `cancelOn` is then counted from now, and becomes fixed
   * once the warning is sent.
   */
  overdue: boolean;
}

const toMs = (value: Date | string | null | undefined): number | null => {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
};

/**
 * What to do, now, about a requisition waiting on its department head.
 *
 * - One reminder, once it has waited `reminderDays`.
 * - One warning, `warningDays` before the cancellation, naming its date. A
 *   warning that is due takes the place of a reminder that never went out.
 * - Cancellation at `autoCancelDays`, but never before the warning has been
 *   out for `warningDays`. So a request already older than the limit when the
 *   job first meets it is warned first and cancelled that many days later.
 * - `autoCancelDays` of 0 turns warnings and cancellation off; the reminder
 *   still goes.
 *
 * At most one action per call: a requisition is never reminded, warned and
 * cancelled in the same pass.
 */
export function decideApprovalDeadline(input: {
  waitingSince: Date;
  policy: RequisitionDeadlinePolicy;
  bookkeeping?: ApprovalDeadlineBookkeeping | null;
  now: Date;
}): ApprovalDeadlineDecision {
  const { policy } = input;
  const start = input.waitingSince.getTime();
  const now = input.now.getTime();
  const remindedAt = toMs(input.bookkeeping?.remindedAt);
  const warnedAt = toMs(input.bookkeeping?.warnedAt);

  const daysWaiting = Math.max(0, Math.floor((now - start) / DAY_MS));
  const reminderDue = remindedAt === null && now >= start + policy.reminderDays * DAY_MS;

  if (!(policy.autoCancelDays > 0)) {
    return { action: reminderDue ? 'remind' : 'none', daysWaiting, cancelOn: null, overdue: false };
  }

  // The notice the warning gives. It cannot be longer than the whole wait.
  const notice = Math.min(Math.max(policy.warningDays, 0), policy.autoCancelDays) * DAY_MS;
  const scheduled = start + policy.autoCancelDays * DAY_MS;

  if (warnedAt !== null) {
    const cancelAt = Math.max(scheduled, warnedAt + notice);
    return {
      action: now >= cancelAt ? 'cancel' : 'none',
      daysWaiting,
      cancelOn: new Date(cancelAt),
      overdue: false
    };
  }

  if (now >= scheduled - notice) {
    // Late or on time, the warning always buys the full notice.
    return {
      action: 'warn',
      daysWaiting,
      cancelOn: new Date(Math.max(scheduled, now + notice)),
      overdue: now + notice > scheduled
    };
  }

  return { action: reminderDue ? 'remind' : 'none', daysWaiting, cancelOn: new Date(scheduled), overdue: false };
}

/**
 * When the requisition last began waiting for its department head: its latest
 * 'submitted' history entry. Records from before submissions were written to
 * the history fall back to when they were created. Null when neither is known,
 * in which case nothing is ever sent or cancelled.
 */
export function resolveWaitingSince(requisition: {
  statusHistory?: ReadonlyArray<{ action?: string | null; timestamp?: Date | string | null }> | null;
  createdAt?: Date | string | null;
}): Date | null {
  let latest: number | null = null;
  for (const entry of requisition.statusHistory || []) {
    if (entry?.action !== 'submitted') continue;
    const at = toMs(entry.timestamp);
    if (at !== null && (latest === null || at > latest)) latest = at;
  }
  if (latest === null) latest = toMs(requisition.createdAt);
  return latest === null ? null : new Date(latest);
}

const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Harare',
  day: 'numeric',
  month: 'short',
  year: 'numeric'
});

/** A deadline as people in Zimbabwe read it, e.g. "15 Dec 2026". */
export function formatDeadlineDate(date: Date): string {
  return DATE_FORMAT.format(date);
}

const idOf = (value: any): string | null => value?._id?.toString?.() || value?.toString?.() || null;

/**
 * The department head(s) who can approve this requisition: active department
 * heads linked to its department through User.department, Department.head or
 * Department.deputyHead (the same links canActOnDepartment follows). The
 * requester is left out; they are told separately.
 *
 * A requisition with no department falls back to every department head, as its
 * submission notice does.
 */
export async function findRequisitionApprovers(requisition: {
  department?: any;
  requestedBy?: any;
}): Promise<Array<{ _id: any; firstName?: string; lastName?: string }>> {
  const departmentId = idOf(requisition.department);
  const requesterId = idOf(requisition.requestedBy);

  const query: Record<string, unknown> = { role: 'department_head', status: 'active', isDeleted: false };
  if (departmentId) {
    const department = await Department.findById(departmentId).select('head deputyHead').lean();
    const linked: Record<string, unknown>[] = [{ department: departmentId }];
    if (department?.head) linked.push({ _id: department.head });
    if (department?.deputyHead) linked.push({ _id: department.deputyHead });
    query.$or = linked;
  }

  const users = await User.find(query).select('_id firstName lastName').lean();
  return (users as any[]).filter((user) => String(user._id) !== requesterId);
}

/** What the requisition page needs to say when a waiting request will be cancelled. */
export interface ApprovalDeadlineInfo {
  waitingSince: Date;
  daysWaiting: number;
  /** Null when this unit does not cancel waiting requisitions. */
  cancelOn: Date | null;
  /** True while `cancelOn` is counted from today because the final warning has yet to go out. */
  overdue: boolean;
  remindedAt: Date | null;
  warnedAt: Date | null;
  reminderDays: number;
  autoCancelDays: number;
  warningDays: number;
}

/**
 * The deadline of a requisition waiting on its department head, under the
 * current unit's days; null for any other status. Never throws: a requisition
 * page must still open when the registry cannot be read.
 */
export async function describeApprovalDeadline(
  requisition: any,
  now: Date = new Date()
): Promise<ApprovalDeadlineInfo | null> {
  if (!requisition || requisition.status !== APPROVAL_WAIT_STATUS) return null;
  try {
    const waitingSince = resolveWaitingSince(requisition);
    if (!waitingSince) return null;

    const policy = await getRequisitionDeadlinePolicy();
    const bookkeeping: ApprovalDeadlineBookkeeping = requisition.approvalDeadline || {};
    const decision = decideApprovalDeadline({ waitingSince, policy, bookkeeping, now });
    const remindedAt = toMs(bookkeeping.remindedAt);
    const warnedAt = toMs(bookkeeping.warnedAt);

    return {
      waitingSince,
      daysWaiting: decision.daysWaiting,
      cancelOn: decision.cancelOn,
      overdue: decision.overdue,
      remindedAt: remindedAt === null ? null : new Date(remindedAt),
      warnedAt: warnedAt === null ? null : new Date(warnedAt),
      reminderDays: policy.reminderDays,
      autoCancelDays: policy.autoCancelDays,
      warningDays: policy.warningDays
    };
  } catch {
    return null;
  }
}
