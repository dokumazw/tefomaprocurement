import { Department, PurchaseRequisition, Quotation, RFQ, User } from '../models/index.js';
import {
  deptHodStepSatisfied,
  isProcurementDepartment,
  isProcurementHead,
  type DeptHodStepState
} from '@fossil/shared';
import { resolveUserDepartmentIds } from '../lib/departmentScope.js';
import { isRfqSealed } from '../lib/rfqVisibility.js';
import { createNotifications } from './notification.service.js';

/**
 * The requesting department head's approval of the quotation procurement
 * selected.
 *
 * Order of an award: procurement selects (a whole quotation, or a supplier per
 * line on the award matrix), the head of the department that raised the
 * requisition approves or rejects that selection, and only then may the Head
 * of Procurement authorize it. The decision is kept on the RFQ
 * (`deptHodApproval`) or on the line award, next to the selection it is about.
 *
 * This file imports no other sourcing service, so the compliance and
 * line-award services can use its state functions without a cycle.
 */

const idStr = (v: any): string => (v?._id ? v._id.toString() : v?.toString?.() ?? '');

const fullName = (u: any): string | null =>
  u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || null : null;

/* ------------------------------------------------------------------ */
/* Where the step stands (no database reads)                           */
/* ------------------------------------------------------------------ */

/** The decision on record for this quotation, or null when there is none for it. */
export function quotationHodRecord(rfq: any, quotationId?: any): any | null {
  const record = rfq?.deptHodApproval;
  if (!record?.status) return null;
  const qid = idStr(quotationId) || idStr(rfq?.hodSelection?.quotation) || idStr(rfq?.pmAuthorization?.quotation);
  return qid && idStr(record.quotation) === qid ? record : null;
}

/**
 * Where the department head's step stands for a whole-quotation award.
 * `quotationId` defaults to the selected quotation.
 *
 * An award authorized (or an RFQ awarded) with no decision on record was made
 * before the step existed and stays valid: `not_required`. A selection with no
 * decision on record that is not yet authorized counts as `pending`, so
 * selections made just before the change still go to the department head.
 */
export function quotationHodState(rfq: any, quotationId?: any): DeptHodStepState {
  const selected = idStr(rfq?.hodSelection?.quotation);
  const authorized = idStr(rfq?.pmAuthorization?.quotation);
  const qid = idStr(quotationId) || selected || authorized;
  if (!qid) return 'none';

  const record = quotationHodRecord(rfq, qid);
  if (record) return record.status;

  // Legacy only while nothing is on record at all: since the step exists, every
  // authorization is preceded by a decision for that same quotation.
  const legacy = !rfq?.deptHodApproval?.status;
  if (legacy && (authorized === qid || rfq?.status === 'awarded')) return 'not_required';
  if (selected === qid) return 'pending';
  return 'none';
}

/** The decision on record for a line's current award, or null. */
export function lineHodRecord(award: any): any | null {
  const record = award?.deptHodApproval;
  if (!record?.status || award?.status !== 'awarded') return null;
  const qid = idStr(award.awardedQuotation);
  // A decision is about one quotation; a line re-awarded to another needs a new one.
  return !qid || !record.quotation || idStr(record.quotation) === qid ? record : null;
}

/** Where the department head's step stands for one line of a split award. Same rules as quotationHodState. */
export function lineHodState(award: any): DeptHodStepState {
  if (!award || award.status !== 'awarded') return 'none';
  const record = lineHodRecord(award);
  if (record) return record.status;
  if (!award.deptHodApproval?.status && (award.pmAuthorization?.by || award.poGenerated)) return 'not_required';
  return 'pending';
}

/* ------------------------------------------------------------------ */
/* Who is asked                                                        */
/* ------------------------------------------------------------------ */

export interface HodApprovalContext {
  /** False when there is nobody to ask; `reason` then says why. */
  applicable: boolean;
  reason?: string;
  requisitionId?: string;
  requisitionNumber?: string;
  departmentId?: string;
  departmentName?: string;
  /** The requesting department's active heads. */
  heads: any[];
}

const NO_REQUISITION = 'This RFQ was not raised from a requisition, so there is no requesting department to ask.';
const NO_DEPARTMENT = 'The requisition has no department, so there is no department head to ask.';
const PROCUREMENT_IS_REQUESTER =
  'Procurement is the requesting department, so the Head of Procurement\'s authorization covers it.';
const NO_ACTIVE_HEAD = 'The requesting department has no active head to ask.';

/**
 * Active users who head a department. A head is linked to their department by
 * `User.department` or by `Department.head` / `deputyHead`, so both are read,
 * as lib/departmentScope does. Only users holding the department_head role
 * count: the decision endpoints admit no other role.
 */
export async function findDepartmentHeads(departmentId: any, department?: any): Promise<any[]> {
  const dept = department ?? (await Department.findById(departmentId).select('head deputyHead').lean());
  const linked = [dept?.head, dept?.deputyHead].filter(Boolean).map(idStr);
  const match: any[] = [{ department: departmentId }];
  if (linked.length) match.push({ _id: { $in: linked } });
  return User.find({ role: 'department_head', status: 'active', isDeleted: false, $or: match })
    .select('_id email firstName lastName role department')
    .lean();
}

/**
 * Whose approval a selection on this RFQ needs: the head of the department on
 * the RFQ's requisition. Not applicable, with the reason recorded, when the RFQ
 * has no requisition, the requisition has no department, the requester is
 * Procurement itself (its head authorizes next anyway), or the department has
 * no active head, so an award is never left waiting on nobody.
 */
export async function resolveHodApprovalContext(rfq: any): Promise<HodApprovalContext> {
  const requisitionId = idStr(rfq?.purchaseRequisition);
  if (!requisitionId) return { applicable: false, reason: NO_REQUISITION, heads: [] };

  const pr: any = await PurchaseRequisition.findById(requisitionId)
    .select('requisitionNumber department isDeleted')
    .populate('department', 'name code head deputyHead')
    .lean();
  if (!pr || pr.isDeleted) return { applicable: false, reason: NO_REQUISITION, heads: [] };

  const base = { requisitionId, requisitionNumber: pr.requisitionNumber as string };
  const dept = pr.department;
  if (!dept?._id) return { applicable: false, reason: NO_DEPARTMENT, heads: [], ...base };

  const named = { ...base, departmentId: idStr(dept._id), departmentName: dept.name as string };
  if (isProcurementDepartment(dept)) {
    return { applicable: false, reason: PROCUREMENT_IS_REQUESTER, heads: [], ...named };
  }

  const heads = await findDepartmentHeads(dept._id, dept);
  if (!heads.length) return { applicable: false, reason: NO_ACTIVE_HEAD, heads, ...named };
  return { applicable: true, heads, ...named };
}

/* ------------------------------------------------------------------ */
/* Opening the step when procurement selects                           */
/* ------------------------------------------------------------------ */

/**
 * The decision record to store with a selection.
 *
 * Every selection puts the decision back to pending (or not applicable), with
 * one exception: when the quotation being selected is the one already approved,
 * or already waiting on the head, that decision is kept. That is the case when
 * a second officer confirms the Head of Procurement's selection; the quotation
 * the department head is asked about has not changed, so they are not asked
 * twice. A rejected quotation selected again is asked about afresh.
 *
 * `context` is null when the previous decision was kept: nobody is to be told.
 */
export async function openHodDecision(
  rfq: any,
  quotationId: any,
  previous?: any | null
): Promise<{ record: any; context: HodApprovalContext | null; kept: boolean }> {
  const qid = idStr(quotationId);
  if ((previous?.status === 'approved' || previous?.status === 'pending') && idStr(previous.quotation) === qid) {
    return { record: previous, context: null, kept: true };
  }
  const context = await resolveHodApprovalContext(rfq);
  const record = context.applicable
    ? { status: 'pending', quotation: quotationId, department: context.departmentId, requestedAt: new Date() }
    : { status: 'not_applicable', quotation: quotationId, reason: context.reason };
  return { record, context, kept: false };
}

/** Tell the requesting department's heads a selection waits on them. Never the selector. */
export async function notifyHodApprovalRequired(opts: {
  rfq: any;
  context: HodApprovalContext;
  selectorId: any;
  /** What was selected, to finish "procurement selected ...". */
  what: string;
}): Promise<void> {
  const { rfq, context, selectorId, what } = opts;
  const heads = context.heads.filter((h: any) => idStr(h._id) !== idStr(selectorId));
  if (!heads.length) return;
  const requisition = context.requisitionNumber ? ` (requisition ${context.requisitionNumber})` : '';
  // Filed against the RFQ, which a department head cannot open: the client
  // sends this notice type to the Approvals page, where the decision is made.
  await createNotifications(heads, {
    type: 'quotation_hod_approval_required',
    title: 'Quotation selected: your approval is needed',
    message: `RFQ ${rfq.rfqNumber}${requisition}: procurement selected ${what}. Approve or reject it so the Head of Procurement can authorize the award.`,
    entity: 'RFQ',
    entityId: rfq._id,
    relatedUser: selectorId
  });
}

/** Tell the selecting officer(s) and the Head(s) of Procurement what the department head decided. */
export async function notifyHodDecision(opts: {
  rfq: any;
  decision: 'approved' | 'rejected';
  deciderId: any;
  deciderName: string | null;
  selectorIds: string[];
  /** Set for a whole-quotation decision; a split-award decision is filed against the RFQ. */
  quotationId?: string | null;
  departmentName?: string | null;
  comments?: string | null;
  lineCount?: number;
}): Promise<void> {
  const { rfq, decision, deciderId, deciderName, selectorIds, quotationId, departmentName, comments, lineCount } = opts;

  const [procHeads, selectors] = await Promise.all([
    User.find({ role: 'department_head', status: 'active', isDeleted: false })
      .select('_id email firstName lastName role department')
      .populate('department', 'name code')
      .lean(),
    selectorIds.length
      ? User.find({ _id: { $in: selectorIds }, status: 'active', isDeleted: false })
          .select('_id email firstName lastName role')
          .lean()
      : Promise.resolve([])
  ]);

  const recipients = new Map<string, any>();
  for (const u of [...selectors, ...procHeads.filter((u: any) => isProcurementHead(u))]) {
    if (idStr(u._id) !== idStr(deciderId)) recipients.set(idStr(u._id), u);
  }
  if (!recipients.size) return;

  const who = `${deciderName || 'The department head'}${departmentName ? ` (${departmentName})` : ''}`;
  const subject = lineCount
    ? `${lineCount} selected ${lineCount === 1 ? 'line' : 'lines'}`
    : 'the selected quotation';
  const approved = decision === 'approved';
  await createNotifications([...recipients.values()], {
    type: approved ? 'quotation_hod_approved' : 'quotation_hod_rejected',
    title: approved ? 'Department head approved the selection' : 'Department head rejected the selection',
    message: approved
      ? `RFQ ${rfq.rfqNumber}: ${who} approved ${subject}. The Head of Procurement can now authorize it.`
      : `RFQ ${rfq.rfqNumber}: ${who} rejected ${subject}${comments ? `: "${comments}"` : ''}. Procurement must select again.`,
    entity: quotationId ? 'Quotation' : 'RFQ',
    entityId: quotationId || rfq._id,
    relatedUser: deciderId
  });
}

/* ------------------------------------------------------------------ */
/* The step as the screens show it                                     */
/* ------------------------------------------------------------------ */

export interface HodStep {
  state: DeptHodStepState;
  record: any | null;
  departmentName?: string | null;
}

export interface DeptHodStepSummary {
  state: DeptHodStepState;
  /** The Head of Procurement may authorize. */
  satisfied: boolean;
  quotationId: string | null;
  departmentName: string | null;
  requestedAt: Date | null;
  decidedBy: string | null;
  decidedAt: Date | null;
  comments: string | null;
  /** Why no decision is needed, for `not_applicable`. */
  reason: string | null;
}

/**
 * The step for an RFQ's whole-quotation selection and for each awarded line.
 *
 * A selection made before the step existed has nothing on record. It is
 * resolved here against the requisition, without writing, so the screens show
 * "not needed" rather than "waiting" when there is nobody to ask. That read
 * happens only for those selections.
 */
export async function rfqHodSteps(
  rfq: any,
  quotationId?: any
): Promise<{ quotation: HodStep; lines: Map<string, HodStep> }> {
  let context: HodApprovalContext | null = null;
  const unrecorded = async (qid: string): Promise<HodStep> => {
    context = context ?? (await resolveHodApprovalContext(rfq));
    return context.applicable
      ? {
          state: 'pending',
          record: { status: 'pending', quotation: qid, department: context.departmentId },
          departmentName: context.departmentName
        }
      : { state: 'not_applicable', record: { status: 'not_applicable', quotation: qid, reason: context.reason } };
  };

  const qid = idStr(quotationId) || idStr(rfq?.hodSelection?.quotation) || idStr(rfq?.pmAuthorization?.quotation);
  let quotation: HodStep = { state: quotationHodState(rfq, qid), record: quotationHodRecord(rfq, qid) };
  if (quotation.state === 'pending' && !quotation.record) quotation = await unrecorded(qid);

  const lines = new Map<string, HodStep>();
  for (const award of rfq?.lineAwards || []) {
    let step: HodStep = { state: lineHodState(award), record: lineHodRecord(award) };
    if (step.state === 'pending' && !step.record) step = await unrecorded(idStr(award.awardedQuotation));
    lines.set(idStr(award.rfqLineId), step);
  }
  return { quotation, lines };
}

/** Steps with the names the screens show. One user read and one department read for the whole batch. */
export async function summarizeHodSteps(steps: HodStep[]): Promise<DeptHodStepSummary[]> {
  const userIds = new Set<string>();
  const departmentIds = new Set<string>();
  for (const step of steps) {
    if (step.record?.decidedBy) userIds.add(idStr(step.record.decidedBy));
    if (step.record?.department && !step.departmentName) departmentIds.add(idStr(step.record.department));
  }

  const [users, departments] = await Promise.all([
    userIds.size ? User.find({ _id: { $in: [...userIds] } }).select('firstName lastName').lean() : [],
    departmentIds.size ? Department.find({ _id: { $in: [...departmentIds] } }).select('name').lean() : []
  ]);
  const userName = new Map((users as any[]).map((u) => [idStr(u._id), fullName(u)]));
  const departmentName = new Map((departments as any[]).map((d) => [idStr(d._id), d.name as string]));

  return steps.map((step) => {
    const r = step.record;
    return {
      state: step.state,
      satisfied: deptHodStepSatisfied(step.state),
      quotationId: r?.quotation ? idStr(r.quotation) : null,
      departmentName: step.departmentName ?? departmentName.get(idStr(r?.department)) ?? null,
      requestedAt: r?.requestedAt ?? null,
      decidedBy: r?.decidedBy ? userName.get(idStr(r.decidedBy)) ?? null : null,
      decidedAt: r?.decidedAt ?? null,
      comments: r?.comments || null,
      reason: r?.reason || null
    };
  });
}

/** The whole-quotation step for one RFQ, summarized. */
export async function describeQuotationHodStep(rfq: any, quotationId?: any): Promise<DeptHodStepSummary> {
  const { quotation } = await rfqHodSteps({ ...plain(rfq), lineAwards: [] }, quotationId);
  return (await summarizeHodSteps([quotation]))[0];
}

/** A plain copy of the few RFQ fields the state functions read, from a document or a lean object. */
function plain(rfq: any): any {
  return {
    _id: rfq?._id,
    status: rfq?.status,
    purchaseRequisition: rfq?.purchaseRequisition,
    hodSelection: rfq?.hodSelection,
    pmAuthorization: rfq?.pmAuthorization,
    deptHodApproval: rfq?.deptHodApproval,
    lineAwards: rfq?.lineAwards
  };
}

/* ------------------------------------------------------------------ */
/* The Head of Procurement's gate                                      */
/* ------------------------------------------------------------------ */

export type HodGate = { allowed: true } | { allowed: false; status: number; message: string };

const refuse = (status: number, message: string): HodGate => ({ allowed: false, status, message });

async function departmentLabel(record: any, context?: HodApprovalContext | null): Promise<string> {
  if (context?.departmentName) return context.departmentName;
  if (!record?.department) return 'the requesting department';
  const dept: any = await Department.findById(idStr(record.department)).select('name').lean();
  return dept?.name || 'the requesting department';
}

const rejectedMessage = (record: any, subject: string) =>
  `The requesting department's head rejected ${subject}${record?.comments ? `: "${record.comments}"` : ''}. Procurement must select again before it can be authorized.`;

/**
 * Whether the Head of Procurement may authorize this quotation now: only once
 * the requesting department's head has approved it, or no approval applies.
 *
 * May change `rfq.deptHodApproval`. When it allows, the caller's save stores
 * that with the authorization. When a selection made before the step existed
 * turns out to need a decision, it is opened and saved here and the department
 * head is told, since nobody asked them when it was selected.
 */
export async function gateQuotationAuthorization(rfq: any, quotationId: any, actorId: any): Promise<HodGate> {
  const qid = idStr(quotationId);
  const state = quotationHodState(rfq, qid);
  if (deptHodStepSatisfied(state)) return { allowed: true };

  const record = quotationHodRecord(rfq, qid);
  if (state === 'rejected') return refuse(409, rejectedMessage(record, 'this selection'));
  if (record) {
    return refuse(
      409,
      `The head of ${await departmentLabel(record)} has not approved this selection yet. You can authorize it once they have.`
    );
  }

  // Nothing on record for this quotation: it was selected before the step
  // existed, or (under a waiver) it was never selected at all.
  const context = await resolveHodApprovalContext(rfq);
  if (!context.applicable) {
    rfq.deptHodApproval = { status: 'not_applicable', quotation: quotationId, reason: context.reason };
    return { allowed: true };
  }

  if (idStr(rfq.hodSelection?.quotation) !== qid) {
    // A waiver excepts the three-quote rule, not the requesting department's say.
    return refuse(
      400,
      `Even with a waiver, procurement must select this quotation first, so the head of ${context.departmentName} can approve it before you authorize.`
    );
  }

  rfq.deptHodApproval = {
    status: 'pending',
    quotation: quotationId,
    department: context.departmentId,
    requestedAt: new Date()
  };
  await rfq.save();
  await notifyHodApprovalRequired({
    rfq,
    context,
    selectorId: rfq.hodSelection?.approvedBy ?? actorId,
    what: 'a quotation'
  });
  return refuse(
    409,
    `The head of ${context.departmentName} must approve this selection before you authorize it. They have been notified.`
  );
}

/** gateQuotationAuthorization for one awarded line of a split award. */
export async function gateLineAuthorization(rfq: any, award: any, actorId: any): Promise<HodGate> {
  const state = lineHodState(award);
  if (deptHodStepSatisfied(state)) return { allowed: true };

  const record = lineHodRecord(award);
  if (state === 'rejected') return refuse(409, rejectedMessage(record, 'the supplier selected for this line'));
  if (record) {
    return refuse(
      409,
      `The head of ${await departmentLabel(record)} has not approved this line's supplier yet. You can authorize it once they have.`
    );
  }

  const context = await resolveHodApprovalContext(rfq);
  if (!context.applicable) {
    award.deptHodApproval = { status: 'not_applicable', quotation: award.awardedQuotation, reason: context.reason };
    return { allowed: true };
  }

  award.deptHodApproval = {
    status: 'pending',
    quotation: award.awardedQuotation,
    department: context.departmentId,
    requestedAt: new Date()
  };
  await rfq.save();
  await notifyHodApprovalRequired({
    rfq,
    context,
    selectorId: award.hodSelection?.by ?? actorId,
    what: `a supplier for "${award.description}"`
  });
  return refuse(
    409,
    `The head of ${context.departmentName} must approve this line's supplier before you authorize it. They have been notified.`
  );
}

/* ------------------------------------------------------------------ */
/* The department head's queue                                         */
/* ------------------------------------------------------------------ */

interface PendingHodWork {
  rfq: any;
  requisition: any;
  /** The whole-quotation selection waits on this head. */
  whole: boolean;
  /** The awarded lines that wait on this head. */
  lines: any[];
}

/**
 * Selections waiting on this department head, unadorned.
 *
 * The list and the sidebar badge both come from here, so they cannot disagree.
 * Everything returned can be decided by this user: the decision endpoint
 * applies the same conditions (their department's requisition, not sealed, not
 * yet authorized, still pending, not selected by them).
 */
async function findPendingHodWork(user: any): Promise<PendingHodWork[]> {
  if (user?.role !== 'department_head') return [];
  const departmentIds = await resolveUserDepartmentIds(user);
  if (!departmentIds.length) return [];
  const me = idStr(user._id);

  // The same narrow set the Head of Procurement's queue reads: selected and
  // not yet authorized. Whether the decision is pending is settled in memory,
  // because a selection made before the step existed has no record to query.
  const rfqs: any[] = await RFQ.find({
    isDeleted: false,
    status: { $ne: 'cancelled' },
    purchaseRequisition: { $ne: null },
    $or: [
      { 'hodSelection.quotation': { $ne: null }, 'pmAuthorization.quotation': null },
      {
        lineAwards: {
          $elemMatch: { status: 'awarded', 'pmAuthorization.by': null, poGenerated: { $ne: true } }
        }
      }
    ]
  })
    .select('rfqNumber title status submissionDeadline purchaseRequisition hodSelection deptHodApproval pmAuthorization lineAwards')
    .lean();

  const candidates: Array<Omit<PendingHodWork, 'requisition'>> = [];
  for (const rfq of rfqs) {
    if (isRfqSealed(rfq)) continue;
    const whole =
      rfq.status !== 'awarded' &&
      Boolean(rfq.hodSelection?.quotation) &&
      !rfq.pmAuthorization?.quotation &&
      quotationHodState(rfq) === 'pending' &&
      idStr(rfq.hodSelection.approvedBy) !== me;
    const lines = (rfq.lineAwards || []).filter(
      (la: any) =>
        la.status === 'awarded' &&
        !la.pmAuthorization?.by &&
        !la.poGenerated &&
        lineHodState(la) === 'pending' &&
        idStr(la.hodSelection?.by) !== me
    );
    if (whole || lines.length) candidates.push({ rfq, whole, lines });
  }
  if (!candidates.length) return [];

  const requisitions: any[] = await PurchaseRequisition.find({
    _id: { $in: candidates.map((c) => c.rfq.purchaseRequisition) },
    department: { $in: departmentIds },
    isDeleted: { $ne: true }
  })
    .select('requisitionNumber title department')
    .populate('department', 'name code')
    .lean();
  const requisitionById = new Map(requisitions.map((r) => [idStr(r._id), r]));

  const work: PendingHodWork[] = [];
  for (const c of candidates) {
    const requisition = requisitionById.get(idStr(c.rfq.purchaseRequisition));
    // Procurement's own requisitions need no department decision.
    if (!requisition || isProcurementDepartment(requisition.department)) continue;
    work.push({ ...c, requisition });
  }
  return work;
}

/** How many rows listPendingHodApprovals returns for this user, for the Approvals badge. */
export async function countPendingHodApprovals(user: any): Promise<number> {
  const work = await findPendingHodWork(user);
  return work.reduce((n, w) => n + (w.whole ? 1 : 0) + (w.lines.length ? 1 : 0), 0);
}

export interface PendingHodApproval {
  rfqId: string;
  rfqNumber: string;
  title: string;
  kind: 'quotation' | 'lines';
  requisitionId: string;
  requisitionNumber?: string;
  departmentName?: string | null;
  quotationId?: string;
  quotationNumber?: string;
  supplierName?: string | null;
  totalAmount?: number | null;
  currency?: string | null;
  justification?: string | null;
  /** The lines waiting (split awards), each with the quotation selected for it. */
  lines?: Array<{ rfqLineId: string; quotationId: string }>;
  lineCount?: number;
  /** Null when the lines span currencies or a price is missing. */
  linesTotal?: number | null;
  selectedBy: string | null;
  selectedAt: Date | null;
}

/** Selections waiting on this department head's approval, oldest first. */
export async function listPendingHodApprovals(user: any): Promise<PendingHodApproval[]> {
  const work = await findPendingHodWork(user);
  if (!work.length) return [];

  const quotationIds = new Set<string>();
  const userIds = new Set<string>();
  for (const w of work) {
    if (w.whole) {
      quotationIds.add(idStr(w.rfq.hodSelection.quotation));
      if (w.rfq.hodSelection.approvedBy) userIds.add(idStr(w.rfq.hodSelection.approvedBy));
    }
    for (const la of w.lines) {
      if (la.awardedQuotation) quotationIds.add(idStr(la.awardedQuotation));
      if (la.hodSelection?.by) userIds.add(idStr(la.hodSelection.by));
    }
  }

  const [quotations, users] = await Promise.all([
    Quotation.find({ _id: { $in: [...quotationIds] } })
      .select('quotationNumber totalAmount currency supplier')
      .populate('supplier', 'companyName')
      .lean(),
    User.find({ _id: { $in: [...userIds] } }).select('firstName lastName').lean()
  ]);
  const quoteById = new Map((quotations as any[]).map((q) => [idStr(q._id), q]));
  const nameById = new Map((users as any[]).map((u) => [idStr(u._id), fullName(u)]));

  const items: PendingHodApproval[] = [];
  for (const { rfq, requisition, whole, lines } of work) {
    const common = {
      rfqId: idStr(rfq._id),
      rfqNumber: rfq.rfqNumber as string,
      title: rfq.title as string,
      requisitionId: idStr(requisition._id),
      requisitionNumber: requisition.requisitionNumber as string,
      departmentName: requisition.department?.name ?? null
    };

    if (whole) {
      const sel = rfq.hodSelection;
      const q: any = quoteById.get(idStr(sel.quotation));
      items.push({
        ...common,
        kind: 'quotation',
        quotationId: idStr(sel.quotation),
        quotationNumber: q?.quotationNumber,
        supplierName: q?.supplier?.companyName ?? null,
        totalAmount: q?.totalAmount ?? null,
        currency: q?.currency ?? null,
        justification: sel.justification ?? null,
        selectedBy: nameById.get(idStr(sel.approvedBy)) ?? null,
        selectedAt: sel.approvedAt ?? null
      });
    }

    if (lines.length) {
      let total: number | null = 0;
      const currencies = new Set<string>();
      for (const la of lines) {
        const q: any = quoteById.get(idStr(la.awardedQuotation));
        if (q?.currency) currencies.add(q.currency);
        if (typeof la.awardedUnitPrice !== 'number' || typeof la.quantity !== 'number') total = null;
        else if (total !== null) total += la.awardedUnitPrice * la.quantity;
      }
      if (currencies.size > 1) total = null;
      const latest = lines.reduce((a: any, b: any) =>
        new Date(b.hodSelection?.at || 0) > new Date(a.hodSelection?.at || 0) ? b : a
      );
      items.push({
        ...common,
        kind: 'lines',
        lines: lines.map((la: any) => ({ rfqLineId: idStr(la.rfqLineId), quotationId: idStr(la.awardedQuotation) })),
        lineCount: lines.length,
        linesTotal: total,
        currency: currencies.size === 1 ? [...currencies][0] : null,
        justification: lines.length === 1 ? lines[0].hodSelection?.justification ?? null : null,
        selectedBy: nameById.get(idStr(latest.hodSelection?.by)) ?? null,
        selectedAt: latest.hodSelection?.at ?? null
      });
    }
  }

  // Oldest first: the longest-waiting selection is the one holding up an award.
  items.sort((a, b) => new Date(a.selectedAt || 0).getTime() - new Date(b.selectedAt || 0).getTime());
  return items;
}

/* ------------------------------------------------------------------ */
/* Deciding                                                            */
/* ------------------------------------------------------------------ */

/** A refusal with the HTTP status the controller should answer with. */
export class HodApprovalRefusal extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Loads an RFQ for a department head and checks it is theirs to see: the
 * requisition behind it belongs to a department they head, and a department
 * decision applies to it at all.
 */
export async function loadRfqForHead(user: any, rfqId: any): Promise<{ rfq: any; context: HodApprovalContext }> {
  const rfq = /^[a-f\d]{24}$/i.test(String(rfqId)) ? await RFQ.findById(rfqId) : null;
  if (!rfq || rfq.isDeleted) throw new HodApprovalRefusal(404, 'RFQ not found');

  const context = await resolveHodApprovalContext(rfq);
  const mine = context.departmentId
    ? (await resolveUserDepartmentIds(user)).includes(context.departmentId)
    : false;
  // The same answer whether the RFQ belongs to another department or to none,
  // so the endpoint does not reveal which RFQs exist.
  if (!mine) {
    throw new HodApprovalRefusal(403, 'Only the head of the requesting department can see or decide this selection');
  }
  if (!context.applicable) {
    throw new HodApprovalRefusal(409, `No department head approval is needed here. ${context.reason}`);
  }
  return { rfq, context };
}

export interface HodDecisionInput {
  decision: 'approve' | 'reject';
  comments?: string;
  quotationId?: string;
  lines?: Array<{ rfqLineId: string; quotationId: string }>;
}

export interface HodDecisionResult {
  rfq: any;
  context: HodApprovalContext;
  kind: 'quotation' | 'lines';
  status: 'approved' | 'rejected';
  quotationId: string | null;
  lineIds: string[];
  /** Whoever made the selections decided, to be told the outcome. */
  selectorIds: string[];
}

const STALE = 'Procurement changed this selection after you opened it. Open it again to see what is selected now.';
const settled = (state: DeptHodStepState, subject: string): string =>
  state === 'approved'
    ? `${subject} has already been approved.`
    : state === 'rejected'
    ? `${subject} was rejected. Procurement must select again before it can be decided.`
    : `${subject} is not waiting on a department head's decision.`;

/**
 * Records the department head's approval or rejection.
 *
 * Only a pending decision can be answered, and only by a head of the
 * requesting department who did not make the selection. Once the Head of
 * Procurement has authorized, nothing here changes. A split-award answer
 * covers the lines named and is all or nothing: one line that cannot be
 * decided refuses the whole request, so the head never half-decides a screen.
 */
export async function decideHodApproval(user: any, rfqId: any, input: HodDecisionInput): Promise<HodDecisionResult> {
  const { rfq, context } = await loadRfqForHead(user, rfqId);
  const me = idStr(user._id);

  if (rfq.status === 'cancelled') throw new HodApprovalRefusal(409, 'This RFQ was cancelled');
  if (isRfqSealed(rfq)) {
    throw new HodApprovalRefusal(403, 'Bids are sealed until the submission deadline passes or the RFQ is closed');
  }

  const status = input.decision === 'approve' ? 'approved' : 'rejected';
  const comments = (input.comments || '').trim() || undefined;
  const now = new Date();
  const decided = (previous: any, quotation: any, requestedAt: any) => ({
    status,
    quotation,
    department: context.departmentId,
    requestedAt: previous?.requestedAt ?? requestedAt ?? now,
    decidedBy: user._id,
    decidedAt: now,
    comments
  });

  if (input.lines?.length) {
    const awards: any[] = [];
    for (const line of input.lines) {
      const award = (rfq.lineAwards as any[]).find((la) => idStr(la.rfqLineId) === String(line.rfqLineId));
      if (!award) throw new HodApprovalRefusal(404, 'RFQ line not found');
      const label = `"${award.description}"`;
      if (award.status !== 'awarded') throw new HodApprovalRefusal(409, `No supplier is selected for ${label}`);
      if (award.pmAuthorization?.by || award.poGenerated) {
        throw new HodApprovalRefusal(409, `${label} has already been authorized, so its decision can no longer change`);
      }
      if (idStr(award.awardedQuotation) !== String(line.quotationId)) throw new HodApprovalRefusal(409, STALE);
      const state = lineHodState(award);
      if (state !== 'pending') throw new HodApprovalRefusal(409, settled(state, `The selection for ${label}`));
      if (idStr(award.hodSelection?.by) === me) {
        throw new HodApprovalRefusal(403, `You selected the supplier for ${label}, so someone else must decide it`);
      }
      awards.push(award);
    }
    for (const award of awards) {
      award.deptHodApproval = decided(lineHodRecord(award), award.awardedQuotation, award.hodSelection?.at);
    }
    await rfq.save();
    return {
      rfq,
      context,
      kind: 'lines',
      status,
      quotationId: null,
      lineIds: awards.map((a) => idStr(a.rfqLineId)),
      selectorIds: [...new Set(awards.map((a) => idStr(a.hodSelection?.by)).filter(Boolean))]
    };
  }

  const selected = idStr(rfq.hodSelection?.quotation);
  if (!selected) throw new HodApprovalRefusal(409, 'No quotation is selected on this RFQ');
  if (rfq.pmAuthorization?.quotation || rfq.status === 'awarded') {
    throw new HodApprovalRefusal(
      409,
      'The Head of Procurement has already authorized this award, so the decision can no longer change'
    );
  }
  if (selected !== String(input.quotationId)) throw new HodApprovalRefusal(409, STALE);
  const state = quotationHodState(rfq);
  if (state !== 'pending') throw new HodApprovalRefusal(409, settled(state, 'This selection'));
  if (idStr(rfq.hodSelection.approvedBy) === me) {
    throw new HodApprovalRefusal(403, 'You made this selection, so someone else must decide it');
  }

  rfq.deptHodApproval = decided(quotationHodRecord(rfq), rfq.hodSelection.quotation, rfq.hodSelection.approvedAt);
  await rfq.save();
  return {
    rfq,
    context,
    kind: 'quotation',
    status,
    quotationId: selected,
    lineIds: [],
    selectorIds: [idStr(rfq.hodSelection.approvedBy)].filter(Boolean)
  };
}
