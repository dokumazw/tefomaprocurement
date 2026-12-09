/**
 * How long a requisition or a purchase order spent getting from one step to
 * the next, for the approval timing card and the "waiting 4 days" badges.
 *
 * Everything here is worked out from the record as a page or list loaded it:
 * the requisition's status history and date stamps, its RFQ's sourcing dates
 * (`rfq.sourcing.timing`) and its order; or the order's approval history and
 * stamps. Old records miss some of these, so each step is named by the
 * milestone that ended it and timed from the milestone before: a missing
 * stamp folds its time into the next step rather than inventing a date.
 *
 * Pure functions with no React, so scripts can run them on fixtures.
 */
import {
  REQUISITION_AUTO_CANCEL_DAYS,
  REQUISITION_CANCEL_WARNING_DAYS,
  REQUISITION_REMINDER_DAYS
} from '@fossil/shared';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Milestones closer together than this are the same moment (one save writes several). */
const SAME_MOMENT_MS = MINUTE;

/* ── Dates and durations ─────────────────────────────────────────────── */

type Instant = Date | string | number | null | undefined;

/** A valid Date, or null for anything missing or unreadable. */
export function toDate(value: Instant): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const latestOf = (...values: Instant[]): Date | null =>
  values.map(toDate).reduce<Date | null>((latest, d) => (d && (!latest || d > latest) ? d : latest), null);

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * A length of time as people say it: "under a minute", "40 min", "3 h",
 * "2 days 4 h", "16 days". `coarse` drops the hours once it is a day or more,
 * for badges.
 */
export function formatDuration(ms: number | null | undefined, { coarse = false }: { coarse?: boolean } = {}): string {
  const value = Math.max(0, ms ?? 0);
  if (value < MINUTE) return 'under a minute';
  if (value < HOUR) return `${Math.floor(value / MINUTE)} min`;
  if (value < DAY) return `${Math.floor(value / HOUR)} h`;
  const days = Math.floor(value / DAY);
  const hours = Math.floor((value % DAY) / HOUR);
  if (coarse || days >= 7 || hours === 0) return plural(days, 'day');
  return `${plural(days, 'day')} ${hours} h`;
}

/** Date and time in Zimbabwe time, e.g. "9 Dec 2026, 14:05". */
export function formatWhen(value: Instant): string {
  const date = toDate(value);
  if (!date) return '—';
  return date.toLocaleString('en-ZA', {
    timeZone: 'Africa/Harare',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

/** The day alone in Zimbabwe time, e.g. "9 Dec 2026". */
export function formatDay(value: Instant): string {
  const date = toDate(value);
  if (!date) return '—';
  return date.toLocaleDateString('en-ZA', { timeZone: 'Africa/Harare', day: 'numeric', month: 'short', year: 'numeric' });
}

/* ── How long is too long ────────────────────────────────────────────── */

export type WaitingLevel = 'normal' | 'amber' | 'red';

export interface WaitingThresholds {
  /** Days from which the wait shows amber. */
  amberDays: number;
  /** Days from which it shows red. */
  redDays: number;
  /** Days after which it is cancelled; absent where nothing is cancelled. */
  cancelDays?: number;
}

/**
 * Queues nothing cancels (stores, procurement, order approvals,
 * authorizations): amber once a wait passes the requisition reminder period,
 * red after a week.
 */
export const QUEUE_THRESHOLDS: WaitingThresholds = { amberDays: REQUISITION_REMINDER_DAYS, redDays: 7 };

/** A unit's own deadline days, where the page has them. Group defaults otherwise. */
export interface DeadlinePolicy {
  reminderDays?: number;
  autoCancelDays?: number;
  warningDays?: number;
}

/**
 * A requisition waiting for its department head: amber from the reminder,
 * red from the final warning before it is cancelled. With cancellation
 * turned off (0 days) it is coloured like any other queue.
 */
export function departmentHeadThresholds(policy: DeadlinePolicy = {}): WaitingThresholds {
  const reminderDays = policy.reminderDays ?? REQUISITION_REMINDER_DAYS;
  const cancelDays = policy.autoCancelDays ?? REQUISITION_AUTO_CANCEL_DAYS;
  const warningDays = policy.warningDays ?? REQUISITION_CANCEL_WARNING_DAYS;
  if (!cancelDays) return { amberDays: reminderDays, redDays: QUEUE_THRESHOLDS.redDays };
  return { amberDays: reminderDays, redDays: Math.max(reminderDays, cancelDays - warningDays), cancelDays };
}

export function waitingLevel(ms: number, thresholds: WaitingThresholds = QUEUE_THRESHOLDS): WaitingLevel {
  if (ms >= thresholds.redDays * DAY) return 'red';
  if (ms >= thresholds.amberDays * DAY) return 'amber';
  return 'normal';
}

/* ── Waiting since, for the queues ───────────────────────────────────── */

export interface Waiting {
  since: Date;
  ms: number;
  level: WaitingLevel;
  thresholds: WaitingThresholds;
  /** Who or what it waits on, for the badge's tooltip. */
  waitingFor: string;
}

/** Requisition statuses that wait on someone, and who. */
const REQUISITION_WAITING_FOR: Record<string, string> = {
  pending_hod: 'department head approval',
  stores_review: 'stores review',
  pending_acceptance: 'procurement to accept it'
};

/** History entries that move a requisition on; the rest (item edits, specification flags) do not. */
const REQUISITION_STEP_ACTIONS = new Set([
  'submitted',
  'hod_approved',
  'stores_reviewed',
  'fulfilled_from_stock',
  'forwarded_to_procurement',
  'accepted',
  'rejected',
  'returned',
  'rfq_created',
  'po_created',
  'cancelled',
  'petty_cash_marked',
  'petty_cash_recorded'
]);

/**
 * When the requisition reached the step it is at: the list's `waitingSince`
 * when the API sent one, else its latest step in the history, else the stamp
 * its status implies.
 */
export function requisitionWaitingSince(requisition: any): Date | null {
  if (!requisition) return null;
  const sent = toDate(requisition.waitingSince);
  if (sent) return sent;
  const history: any[] = Array.isArray(requisition.statusHistory) ? requisition.statusHistory : [];
  const fromHistory = latestOf(
    ...history.filter((h) => REQUISITION_STEP_ACTIONS.has(h?.action)).map((h) => h.timestamp)
  );
  if (fromHistory) return fromHistory;
  switch (requisition.status) {
    case 'stores_review':
      return toDate(requisition.hodApprovedAt) ?? toDate(requisition.createdAt);
    case 'pending_acceptance':
      return latestOf(requisition.storesReviewedAt, requisition.hodApprovedAt) ?? toDate(requisition.createdAt);
    default:
      return toDate(requisition.createdAt);
  }
}

/** How long a requisition has waited at an approval step; null when it is not at one. */
export function requisitionWaiting(requisition: any, options: { now?: Date; policy?: DeadlinePolicy } = {}): Waiting | null {
  const waitingFor = REQUISITION_WAITING_FOR[requisition?.status];
  if (!waitingFor) return null;
  const since = requisitionWaitingSince(requisition);
  if (!since) return null;
  const thresholds = requisition.status === 'pending_hod' ? departmentHeadThresholds(options.policy) : QUEUE_THRESHOLDS;
  const ms = Math.max(0, (options.now ?? new Date()).getTime() - since.getTime());
  return { since, ms, level: waitingLevel(ms, thresholds), thresholds, waitingFor };
}

/** Order statuses that wait on an approver, and who. */
const ORDER_WAITING_FOR: Record<string, string> = {
  pending_hod: 'Head of Procurement approval',
  pending_proc_hod: 'Head of Procurement approval',
  pending_dept_hod: 'department head approval',
  pending_finance: 'Finance approval',
  pending_coo: 'COO approval',
  pending_approvals: 'Finance and COO approval'
};

/**
 * When the order reached the approver it waits on: the list's `waitingSince`
 * when sent, else the stamp of the step before (submission for the first
 * approver, the previous approval for the next).
 */
export function purchaseOrderWaitingSince(order: any): Date | null {
  if (!order) return null;
  const sent = toDate(order.waitingSince);
  if (sent) return sent;
  const history: any[] = Array.isArray(order.approvalHistory) ? order.approvalHistory : [];
  const lastSubmitted = latestOf(...history.filter((h) => h?.action === 'submitted').map((h) => h.timestamp));
  let since: Date | null = null;
  switch (order.status) {
    case 'pending_hod':
    case 'pending_dept_hod':
    case 'pending_proc_hod':
      since = latestOf(lastSubmitted, order.deptHodApprovedAt);
      break;
    case 'pending_finance':
      since = latestOf(order.procHodApprovedAt, order.hodApprovedAt);
      break;
    case 'pending_coo':
      since = toDate(order.financeApprovedAt);
      break;
    case 'pending_approvals':
      since = latestOf(order.hodApprovedAt, order.procHodApprovedAt);
      break;
    case 'approved':
      since = latestOf(order.financeApprovedAt, order.cooApprovedAt);
      break;
  }
  return since ?? latestOf(...history.map((h) => h?.timestamp)) ?? toDate(order.createdAt);
}

/** How long an order has waited for its approver; null when it is not waiting on one. */
export function purchaseOrderWaiting(order: any, options: { now?: Date } = {}): Waiting | null {
  const waitingFor = ORDER_WAITING_FOR[order?.status];
  if (!waitingFor) return null;
  const since = purchaseOrderWaitingSince(order);
  if (!since) return null;
  const ms = Math.max(0, (options.now ?? new Date()).getTime() - since.getTime());
  return { since, ms, level: waitingLevel(ms, QUEUE_THRESHOLDS), thresholds: QUEUE_THRESHOLDS, waitingFor };
}

/** A wait from a known start, for queues whose rows carry only a date. */
export function waitingFrom(
  since: Instant,
  options: { now?: Date; thresholds?: WaitingThresholds; waitingFor?: string } = {}
): Waiting | null {
  const start = toDate(since);
  if (!start) return null;
  const thresholds = options.thresholds ?? QUEUE_THRESHOLDS;
  const ms = Math.max(0, (options.now ?? new Date()).getTime() - start.getTime());
  return { since: start, ms, level: waitingLevel(ms, thresholds), thresholds, waitingFor: options.waitingFor ?? 'action' };
}

/* ── Steps ───────────────────────────────────────────────────────────── */

export interface TimingStep {
  key: string;
  /** The milestone that ended the step ("Approved by department head"), or what the current one waits for. */
  label: string;
  /** When the step began: the milestone before it, or when the record was raised. */
  startedAt: Date | null;
  /** When the milestone was reached; null for the current step. */
  at: Date | null;
  /** How long the step took, or for the current one how long it has waited so far. */
  ms: number | null;
  current: boolean;
  /** Rejected or cancelled here. */
  stopped: boolean;
  /** The step's wait is part of the approval delay (not the requester drafting or suppliers quoting). */
  counts: boolean;
  /** The longest step that counts, when it ran a day or more. */
  slowest: boolean;
  /** Colour of the current step's wait. */
  level?: WaitingLevel;
}

export interface TimingHeadline {
  label: string;
  from: Date;
  /** Null while it is still running up to now. */
  to: Date | null;
  ms: number;
}

export interface RecordTiming {
  steps: TimingStep[];
  current: TimingStep | null;
  headlines: TimingHeadline[];
  /** Rejected, cancelled or finished: nothing waits any more. */
  closed: boolean;
}

type Outcome = 'order' | 'stock' | 'petty_cash' | 'rejected' | 'cancelled';

interface Milestone {
  key: string;
  label: string;
  at: Date;
  stopped?: boolean;
  /** Supplier or requester time, not an approval delay. */
  notDelay?: boolean;
  outcome?: Outcome;
  /** Cancels the order before it (the requisition went back to quoting). */
  undoesOrder?: boolean;
}

/** What the record waits for now; `thresholds` null where the wait is nobody's delay (suppliers quoting, delivery). */
interface CurrentWait {
  label: string;
  thresholds: WaitingThresholds | null;
}

function buildSteps(
  start: Date | null,
  milestones: Milestone[],
  current: CurrentWait | null,
  now: Date
): { steps: TimingStep[]; current: TimingStep | null } {
  // Sort by time; the sort is stable, so entries of one save keep their order.
  const ordered = milestones
    .filter((m) => m.at.getTime() <= now.getTime() + SAME_MOMENT_MS)
    .sort((a, b) => a.at.getTime() - b.at.getTime());

  const steps: TimingStep[] = [];
  let previous = start;
  ordered.forEach((m, index) => {
    const from = previous && previous.getTime() <= m.at.getTime() ? previous : null;
    steps.push({
      key: `${m.key}-${index}`,
      label: m.label,
      startedAt: from,
      at: m.at,
      ms: from ? m.at.getTime() - from.getTime() : null,
      current: false,
      stopped: Boolean(m.stopped),
      counts: !m.notDelay && index > 0,
      slowest: false
    });
    previous = m.at;
  });

  // The first step is the requester drafting it (or procurement preparing the
  // order), and suppliers' quoting time is theirs: neither is an approval delay.
  const counted = steps.filter((s) => s.counts && s.ms !== null);
  const slowest = counted.reduce<TimingStep | null>((max, s) => (!max || (s.ms ?? 0) > (max.ms ?? 0) ? s : max), null);
  if (slowest && counted.length > 1 && (slowest.ms ?? 0) >= DAY) slowest.slowest = true;

  let currentStep: TimingStep | null = null;
  if (current && previous) {
    const ms = Math.max(0, now.getTime() - previous.getTime());
    currentStep = {
      key: 'current',
      label: current.label,
      startedAt: previous,
      at: null,
      ms,
      current: true,
      stopped: false,
      counts: Boolean(current.thresholds),
      slowest: false,
      level: current.thresholds ? waitingLevel(ms, current.thresholds) : 'normal'
    };
    steps.push(currentStep);
  }
  return { steps, current: currentStep };
}

/* ── Requisitions ────────────────────────────────────────────────────── */

const REQUISITION_CLOSED = new Set(['completed', 'fulfilled', 'rejected', 'cancelled']);

/** The headline for a request that ended without an order. */
const OUTCOME_HEADLINES: Record<Exclude<Outcome, 'order'>, string> = {
  stock: 'Request raised to issued from stock',
  petty_cash: 'Request raised to petty cash purchase',
  rejected: 'Request raised to rejection',
  cancelled: 'Request raised to cancellation'
};

const REJECTED_BY: Record<string, string> = {
  department_head: 'Rejected by department head',
  stores_officer: 'Rejected by stores',
  procurement_officer: 'Rejected by procurement',
  procurement_head: 'Rejected by procurement'
};

function requisitionMilestoneFromHistory(entry: any, next: any): Milestone | null {
  const at = toDate(entry?.timestamp);
  if (!at) return null;
  const comments = String(entry.comments || '');
  switch (entry.action) {
    case 'submitted':
      return { key: 'submitted', label: 'Submitted', at };
    case 'hod_approved':
      return { key: 'hod_approved', label: 'Approved by department head', at };
    case 'stores_reviewed':
      return { key: 'stores_reviewed', label: 'Reviewed by stores', at };
    case 'fulfilled_from_stock': {
      // A partial issue is followed, in the same save, by the balance going to
      // procurement: it is a note on that step, not the end of the request.
      const nextAt = toDate(next?.timestamp);
      const partial =
        /^partial/i.test(comments) ||
        (next?.action === 'forwarded_to_procurement' && nextAt && nextAt.getTime() - at.getTime() < SAME_MOMENT_MS);
      return partial
        ? { key: 'part_issued', label: 'Part issued from stock', at }
        : { key: 'issued_from_stock', label: 'Issued from stock', at, outcome: 'stock' };
    }
    case 'forwarded_to_procurement':
      return { key: 'forwarded', label: 'Forwarded to procurement', at };
    case 'accepted':
      return { key: 'accepted', label: 'Accepted by procurement', at };
    case 'rejected':
      return { key: 'rejected', label: REJECTED_BY[entry.role] || 'Rejected', at, stopped: true, outcome: 'rejected' };
    case 'returned':
      return { key: 'returned', label: 'Purchase order cancelled', at, undoesOrder: true };
    case 'rfq_created':
      return { key: 'rfq_created', label: 'RFQ created', at };
    case 'po_created':
      // The same action is written when the order's goods are all in.
      if (/completed/i.test(comments)) return { key: 'goods_received', label: 'All goods received', at };
      return {
        key: 'po_created',
        label: /split award/i.test(comments) ? 'Purchase orders created (split award)' : 'Purchase order created',
        at,
        outcome: 'order'
      };
    case 'petty_cash_marked':
      return { key: 'petty_cash_marked', label: 'Sent to petty cash', at };
    case 'petty_cash_recorded':
      return { key: 'petty_cash_recorded', label: 'Petty cash purchase recorded', at, outcome: 'petty_cash' };
    case 'cancelled':
      return {
        key: 'cancelled',
        label: entry.role === 'system' ? 'Cancelled automatically' : 'Cancelled',
        at,
        stopped: true,
        outcome: 'cancelled'
      };
    default:
      // Item edits and specification flags do not move the request on.
      return null;
  }
}

const near = (a: Date, b: Date, ms: number) => Math.abs(a.getTime() - b.getTime()) <= ms;

/** The orders the page has for the requisition, without duplicates. */
function ordersOf(requisition: any, extra: any[] = []): any[] {
  const seen = new Set<string>();
  return [requisition?.purchaseOrder, ...(requisition?.purchaseOrders || []), ...extra].filter((po) => {
    if (!po || typeof po !== 'object') return false;
    const id = String(po._id || po.poNumber || '');
    if (id && seen.has(id)) return false;
    if (id) seen.add(id);
    return true;
  });
}

/** What a requisition still open is waiting for, from its status and what the page knows of its RFQ and order. */
function requisitionCurrentWait(requisition: any, order: any | null, now: Date, policy?: DeadlinePolicy): CurrentWait {
  const t = requisition.rfq?.sourcing?.timing;
  const queue = (label: string): CurrentWait => ({ label, thresholds: QUEUE_THRESHOLDS });
  switch (requisition.status) {
    case 'draft':
      // The requester's own time, not anyone's delay.
      return { label: 'Waiting to be submitted', thresholds: null };
    case 'pending_hod':
      return { label: 'Waiting for department head approval', thresholds: departmentHeadThresholds(policy) };
    case 'stores_review':
      return queue('Waiting for stores review');
    case 'pending_acceptance':
      return queue('Waiting for procurement to accept it');
    case 'accepted':
      return queue(requisition.purchaseRoute === 'petty_cash' ? 'Waiting for the petty cash purchase' : 'Waiting for an RFQ');
    case 'sourcing': {
      if (!t) return queue('Sourcing quotations');
      const deadline = toDate(t.submissionDeadline);
      if (!t.closedAt && deadline && deadline > now) {
        return { label: `Suppliers quoting (closes ${formatDay(deadline)})`, thresholds: null };
      }
      if (!t.selectedAt) return queue('Waiting for a quotation to be selected');
      if (t.deptHodStatus === 'pending') return queue('Waiting for department head to approve the quotation');
      if (t.deptHodStatus === 'rejected') return queue('Waiting for another quotation to be selected');
      if (!t.authorizedAt) return queue('Waiting for Head of Procurement authorisation');
      return queue('Waiting for the purchase order');
    }
    case 'quoted':
      return queue('Waiting for a purchase order');
    case 'ordered':
      return order ? purchaseOrderCurrentWait(order) ?? queue('Order in progress') : queue('Order in progress');
    default:
      return queue('In progress');
  }
}

/**
 * Each step of a requisition from when it was raised, the step it waits at
 * now, and the headline: raised to order created (or to stock issue, petty
 * cash purchase, rejection or cancellation), or raised to now while none of
 * those has happened.
 *
 * `orders` adds orders the page holds beyond `requisition.purchaseOrder`.
 */
export function requisitionTiming(
  requisition: any,
  options: { now?: Date; orders?: any[]; policy?: DeadlinePolicy } = {}
): RecordTiming {
  const now = options.now ?? new Date();
  const raisedAt = toDate(requisition?.createdAt);
  const history: any[] = (Array.isArray(requisition?.statusHistory) ? requisition.statusHistory : [])
    .filter((h: any) => toDate(h?.timestamp))
    .slice()
    .sort((a: any, b: any) => toDate(a.timestamp)!.getTime() - toDate(b.timestamp)!.getTime());

  const milestones: Milestone[] = [];
  history.forEach((entry, i) => {
    const m = requisitionMilestoneFromHistory(entry, history[i + 1]);
    if (m) milestones.push(m);
  });
  const has = (...keys: string[]) => milestones.some((m) => keys.includes(m.key));

  // Stamps stand in for history an old record lacks.
  const hodApprovedAt = toDate(requisition?.hodApprovedAt);
  if (hodApprovedAt && !has('hod_approved')) {
    milestones.push({ key: 'hod_approved', label: 'Approved by department head', at: hodApprovedAt });
  }
  const storesReviewedAt = toDate(requisition?.storesReviewedAt);
  if (storesReviewedAt && !has('forwarded', 'issued_from_stock', 'part_issued', 'stores_reviewed')) {
    milestones.push({ key: 'stores_reviewed', label: 'Reviewed by stores', at: storesReviewedAt });
  }
  const pettyCash = requisition?.pettyCash;
  const markedAt = toDate(pettyCash?.markedAt);
  if (markedAt && !has('petty_cash_marked')) milestones.push({ key: 'petty_cash_marked', label: 'Sent to petty cash', at: markedAt });
  const recordedAt = toDate(pettyCash?.recordedAt);
  if (recordedAt && !has('petty_cash_recorded')) {
    milestones.push({ key: 'petty_cash_recorded', label: 'Petty cash purchase recorded', at: recordedAt, outcome: 'petty_cash' });
  }

  // Sourcing, from the RFQ: the requisition's own history does not record it.
  const t = requisition?.rfq?.sourcing?.timing;
  if (t) {
    const rfqCreated = toDate(t.createdAt);
    if (rfqCreated && !has('rfq_created')) milestones.push({ key: 'rfq_created', label: 'RFQ created', at: rfqCreated });
    const published = toDate(t.publishedAt);
    const createdMark = rfqCreated ?? milestones.find((m) => m.key === 'rfq_created')?.at ?? null;
    if (published && !(createdMark && near(published, createdMark, SAME_MOMENT_MS))) {
      milestones.push({ key: 'rfq_published', label: 'RFQ sent to suppliers', at: published });
    }
    const closed = toDate(t.closedAt);
    const deadline = toDate(t.submissionDeadline);
    if (closed) {
      milestones.push({ key: 'quotes_closed', label: 'Quotations closed', at: closed, notDelay: true });
    } else if (deadline && deadline <= now) {
      milestones.push({ key: 'quotes_closed', label: 'Quotation deadline', at: deadline, notDelay: true });
    }
    const selected = toDate(t.selectedAt);
    if (selected) milestones.push({ key: 'quote_selected', label: 'Quotation selected', at: selected });
    const decided = toDate(t.deptHodDecidedAt);
    if (decided && (t.deptHodStatus === 'approved' || t.deptHodStatus === 'rejected')) {
      milestones.push({
        key: 'quote_dept_hod',
        label: t.deptHodStatus === 'approved' ? 'Quotation approved by department head' : 'Quotation rejected by department head',
        at: decided
      });
    }
    const authorized = toDate(t.authorizedAt);
    if (authorized) milestones.push({ key: 'authorized', label: 'Authorised by Head of Procurement', at: authorized });
  }

  // Orders: one created without a history entry near its date is added.
  const orders = ordersOf(requisition, options.orders);
  const orderEntries = () => milestones.filter((m) => m.outcome === 'order');
  orders.forEach((po) => {
    const created = toDate(po.createdAt);
    if (!created) return;
    if (orderEntries().some((m) => near(m.at, created, 10 * MINUTE))) return;
    milestones.push({
      key: 'po_created',
      label: orders.length > 1 && po.poNumber ? `Purchase order ${po.poNumber} created` : 'Purchase order created',
      at: created,
      outcome: 'order'
    });
  });

  // The standing order: the latest not cancelled. Its approvals follow on.
  const standing = orders
    .filter((po) => po.status !== 'cancelled' && toDate(po.createdAt))
    .sort((a, b) => toDate(b.createdAt)!.getTime() - toDate(a.createdAt)!.getTime())[0];
  if (standing) {
    const prefix = orders.length > 1 && standing.poNumber ? `${standing.poNumber} ` : 'Order ';
    const add = (key: string, label: string, value: Instant) => {
      const at = toDate(value);
      if (at) milestones.push({ key, label: `${prefix}${label}`, at });
    };
    add('po_dept_hod', 'approved by department head', standing.deptHodApprovedAt);
    add('po_proc_hod', 'approved by Head of Procurement', standing.procHodApprovedAt ?? standing.hodApprovedAt);
    add('po_finance', 'approved by Finance', standing.financeApprovedAt);
    add('po_coo', 'approved by COO', standing.cooApprovedAt);
    add('po_issued', 'issued to supplier', standing.issuedAt);
  }

  const closed = REQUISITION_CLOSED.has(requisition?.status);
  const { steps, current } = buildSteps(
    raisedAt,
    milestones,
    closed ? null : requisitionCurrentWait(requisition, standing ?? null, now, options.policy),
    now
  );

  // Headline: to the order that stands (a later return cancels the one
  // before it), else to whatever else ended the request.
  const sorted = milestones
    .filter((m) => m.at.getTime() <= now.getTime() + SAME_MOMENT_MS)
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  let orderAt: Date | null = null;
  let otherOutcome: Milestone | null = null;
  for (const m of sorted) {
    if (m.outcome === 'order') {
      if (!orderAt) orderAt = m.at;
    } else if (m.undoesOrder) {
      orderAt = null;
    } else if (m.outcome && !otherOutcome) {
      otherOutcome = m;
    }
  }

  const headlines: TimingHeadline[] = [];
  if (raisedAt) {
    if (orderAt) {
      headlines.push({ label: 'Request raised to order created', from: raisedAt, to: orderAt, ms: orderAt.getTime() - raisedAt.getTime() });
    } else if (otherOutcome) {
      const label = OUTCOME_HEADLINES[otherOutcome.outcome as Exclude<Outcome, 'order'>];
      headlines.push({ label, from: raisedAt, to: otherOutcome.at, ms: otherOutcome.at.getTime() - raisedAt.getTime() });
    } else if (!closed) {
      headlines.push({ label: 'Request raised, no order yet', from: raisedAt, to: null, ms: Math.max(0, now.getTime() - raisedAt.getTime()) });
    }
  }

  return { steps, current, headlines, closed };
}

/* ── Purchase orders ─────────────────────────────────────────────────── */

const ORDER_CLOSED = new Set(['completed', 'cancelled', 'rejected']);

/** What an open order waits for, by status; null once nothing waits. */
function purchaseOrderCurrentWait(order: any): CurrentWait | null {
  const queue = (label: string): CurrentWait => ({ label, thresholds: QUEUE_THRESHOLDS });
  switch (order?.status) {
    case 'draft':
      return queue('Waiting for procurement to submit the order');
    case 'pending_hod':
    case 'pending_proc_hod':
      return queue('Waiting for Head of Procurement approval');
    case 'pending_dept_hod':
      return queue('Waiting for department head approval');
    case 'pending_finance':
      return queue('Waiting for Finance approval');
    case 'pending_coo':
      return queue('Waiting for COO approval');
    case 'pending_approvals':
      return queue('Waiting for Finance and COO approval');
    case 'approved':
      // An approved order is issued when the supplier acknowledges it.
      return queue('Waiting for the supplier to acknowledge the order');
    case 'issued':
    case 'partially_received':
      // Delivery runs to the supplier's lead time, not an approval.
      return { label: 'Waiting for delivery', thresholds: null };
    default:
      return null;
  }
}

const ORDER_HISTORY_LABELS: Record<string, { label: string; stopped?: boolean }> = {
  submitted: { label: 'Submitted for approval' },
  hod_approved: { label: 'Approved by department head' },
  dept_hod_approved: { label: 'Approved by department head' },
  proc_hod_approved: { label: 'Approved by Head of Procurement' },
  hod_rejected: { label: 'Rejected by Head of Procurement', stopped: true },
  finance_approved: { label: 'Approved by Finance' },
  finance_rejected: { label: 'Rejected by Finance', stopped: true },
  coo_approved: { label: 'Approved by COO' },
  coo_rejected: { label: 'Rejected by COO', stopped: true },
  acknowledged: { label: 'Acknowledged by supplier' },
  issued: { label: 'Issued to supplier' },
  cancelled: { label: 'Cancelled', stopped: true }
};

/**
 * Each step of a purchase order from its creation, the approver it waits on
 * now, and the headlines: the request raised to this order (when the page
 * has the requisition's date) and the order created to issued, or to now.
 */
export function purchaseOrderTiming(order: any, options: { now?: Date } = {}): RecordTiming {
  const now = options.now ?? new Date();
  const history: any[] = (Array.isArray(order?.approvalHistory) ? order.approvalHistory : [])
    .filter((h: any) => toDate(h?.timestamp))
    .slice()
    .sort((a: any, b: any) => toDate(a.timestamp)!.getTime() - toDate(b.timestamp)!.getTime());
  // The order starts when it was created; the earlier of the stamp and the
  // history's own entry, should they differ.
  const createdEntry = history.find((h) => h.action === 'created');
  const createdAt =
    [toDate(order?.createdAt), toDate(createdEntry?.timestamp)]
      .filter((d): d is Date => Boolean(d))
      .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;

  const milestones: Milestone[] = [];
  history.forEach((entry) => {
    const known = ORDER_HISTORY_LABELS[entry.action];
    if (!known) return;
    const at = toDate(entry.timestamp)!;
    // The supplier's acknowledgement issues an approved order in the same save.
    const previous = milestones[milestones.length - 1];
    if (entry.action === 'issued' && previous?.key === 'acknowledged' && near(previous.at, at, SAME_MOMENT_MS)) {
      previous.label = 'Acknowledged by supplier and issued';
      previous.key = 'issued';
      return;
    }
    milestones.push({ key: entry.action, label: known.label, at, stopped: known.stopped });
  });
  const has = (...keys: string[]) => milestones.some((m) => keys.includes(m.key));
  const stamp = (keys: string[], key: string, label: string, value: Instant, stopped = false) => {
    const at = toDate(value);
    if (at && !has(...keys)) milestones.push({ key, label, at, stopped });
  };
  stamp(['dept_hod_approved', 'hod_approved'], 'dept_hod_approved', 'Approved by department head', order?.deptHodApprovedAt);
  stamp(['proc_hod_approved', 'hod_approved'], 'proc_hod_approved', 'Approved by Head of Procurement', order?.procHodApprovedAt ?? order?.hodApprovedAt);
  stamp(['finance_approved'], 'finance_approved', 'Approved by Finance', order?.financeApprovedAt);
  stamp(['coo_approved'], 'coo_approved', 'Approved by COO', order?.cooApprovedAt);
  stamp(['issued'], 'issued', 'Issued to supplier', order?.issuedAt);
  stamp(['cancelled'], 'cancelled', 'Cancelled', order?.cancelledAt, true);

  const closed = ORDER_CLOSED.has(order?.status);
  const { steps, current } = buildSteps(createdAt, milestones, closed ? null : purchaseOrderCurrentWait(order), now);

  const headlines: TimingHeadline[] = [];
  const raisedAt = toDate(order?.purchaseRequisition?.createdAt);
  if (raisedAt && createdAt) {
    headlines.push({ label: 'Request raised to order created', from: raisedAt, to: createdAt, ms: createdAt.getTime() - raisedAt.getTime() });
  }
  if (createdAt) {
    const issued = milestones.find((m) => m.key === 'issued');
    const stop = milestones.filter((m) => m.stopped).sort((a, b) => b.at.getTime() - a.at.getTime())[0];
    if (issued) {
      headlines.push({ label: 'Order created to issued', from: createdAt, to: issued.at, ms: issued.at.getTime() - createdAt.getTime() });
    } else if (closed && stop) {
      const label = stop.key === 'cancelled' ? 'Order created to cancellation' : 'Order created to rejection';
      headlines.push({ label, from: createdAt, to: stop.at, ms: stop.at.getTime() - createdAt.getTime() });
    } else if (!closed) {
      headlines.push({ label: 'Order created, not yet issued', from: createdAt, to: null, ms: Math.max(0, now.getTime() - createdAt.getTime()) });
    }
  }

  return { steps, current, headlines, closed };
}
