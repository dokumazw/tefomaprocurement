import { RFQ, Quotation } from '../models/index.js';
import { canSeeBids } from '../lib/rfqVisibility.js';
import { rfqHodSteps, summarizeHodSteps, type DeptHodStepSummary } from './quotationHodApproval.service.js';
import { lineHodRecord, lineHodState, quotationHodRecord, quotationHodState } from './quotationHodApproval.service.js';

const idStr = (v: any): string => (v?._id ? v._id.toString() : v?.toString?.() ?? '');

export interface RfqSourcingProgress {
  status: string;
  quotationCount: number;
  /** Bids are still sealed for this viewer; nothing below the count is given. */
  sealed: boolean;
  splitAward: boolean;
  winner: {
    quotationId: string;
    quotationNumber?: string;
    supplierName?: string | null;
    justification?: string | null;
    selectedAt?: Date | null;
  } | null;
  authorized: boolean;
  authorizedAt: Date | null;
  /** The requesting department head's approval of the winning quotation (whole-quotation awards). */
  deptHod: DeptHodStepSummary | null;
  lines: {
    total: number;
    awarded: number;
    authorized: number;
    awaitingAuthorization: number;
    poGenerated: number;
    /** Awarded lines still waiting on the department head, and lines they rejected. */
    awaitingDepartmentHead: number;
    rejectedByDepartmentHead: number;
  } | null;
  /** When each sourcing step was reached, for the approval timing card. */
  timing: RfqSourcingTiming;
}

/**
 * Dates only, never bids, so it is given while bids are sealed too (nothing
 * is selected then). For a split award the selection, decision and
 * authorization are those of the last awarded line to reach them.
 */
export interface RfqSourcingTiming {
  createdAt: Date | null;
  publishedAt: Date | null;
  closedAt: Date | null;
  submissionDeadline: Date | null;
  selectedAt: Date | null;
  /** The department head's step on that selection; null with no selection. */
  deptHodStatus: string | null;
  deptHodDecidedAt: Date | null;
  /** Null until the whole award is authorized. */
  authorizedAt: Date | null;
}

const latestDate = (values: any[]): Date | null =>
  values.reduce<Date | null>((latest, value) => {
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime()) && (!latest || date > latest) ? date : latest;
  }, null);

function sourcingTiming(rfq: any): RfqSourcingTiming {
  const base = {
    createdAt: rfq.createdAt ?? null,
    publishedAt: rfq.publishedAt ?? null,
    closedAt: rfq.closedAt ?? null,
    submissionDeadline: rfq.submissionDeadline ?? null
  };

  if (rfq.splitAward && rfq.lineAwards?.length) {
    const awarded = rfq.lineAwards.filter((la: any) => la.status === 'awarded');
    const states = awarded.map((la: any) => lineHodState(la));
    // The step is waiting while any line waits, and needs a new selection while any was rejected.
    const deptHodStatus = !awarded.length
      ? null
      : (['pending', 'rejected', 'approved'].find((s) => states.includes(s)) ?? states[0]);
    const decided = deptHodStatus === 'approved' || deptHodStatus === 'rejected';
    const allAuthorized = awarded.length > 0 && awarded.every((la: any) => la.pmAuthorization?.by);
    return {
      ...base,
      selectedAt: latestDate(awarded.map((la: any) => la.hodSelection?.at)),
      deptHodStatus,
      deptHodDecidedAt: decided ? latestDate(awarded.map((la: any) => lineHodRecord(la)?.decidedAt)) : null,
      authorizedAt: allAuthorized ? latestDate(awarded.map((la: any) => la.pmAuthorization?.at)) : null
    };
  }

  const quotationId = rfq.hodSelection?.quotation || rfq.pmAuthorization?.quotation;
  const state = quotationId ? quotationHodState(rfq, quotationId) : null;
  return {
    ...base,
    selectedAt: rfq.hodSelection?.approvedAt ?? null,
    deptHodStatus: state && state !== 'none' ? state : null,
    deptHodDecidedAt: quotationId ? quotationHodRecord(rfq, quotationId)?.decidedAt ?? null : null,
    authorizedAt: rfq.pmAuthorization?.authorizedAt ?? null
  };
}

/**
 * How far sourcing has got on a requisition's RFQ, for the requisition page.
 *
 * Shown to requesters and department heads as well as procurement, so it
 * carries the outcome (who won, whether it is authorized) and never the
 * competing bids. While bids are sealed it gives the count alone, matching
 * what getRFQById exposes.
 */
export async function getRfqSourcingProgress(rfqId: any, user: any): Promise<RfqSourcingProgress | null> {
  if (!rfqId) return null;
  const rfq: any = await RFQ.findById(idStr(rfqId))
    .select('status submissionDeadline isDeleted splitAward purchaseRequisition hodSelection deptHodApproval pmAuthorization lineAwards createdAt publishedAt closedAt')
    .lean();
  if (!rfq || rfq.isDeleted) return null;

  // Same statuses getRFQById counts as bids received.
  const quotationCount = await Quotation.countDocuments({
    rfq: rfq._id,
    status: { $in: ['submitted', 'under_review', 'accepted', 'rejected'] },
    isDeleted: false
  });

  const progress: RfqSourcingProgress = {
    status: rfq.status,
    quotationCount,
    sealed: !canSeeBids(user, rfq),
    splitAward: Boolean(rfq.splitAward),
    winner: null,
    authorized: false,
    authorizedAt: null,
    deptHod: null,
    lines: null,
    timing: sourcingTiming(rfq)
  };
  if (progress.sealed) return progress;

  const hodSteps = await rfqHodSteps(rfq);

  if (rfq.splitAward && rfq.lineAwards?.length) {
    const awarded = rfq.lineAwards.filter((la: any) => la.status === 'awarded');
    const authorized = awarded.filter((la: any) => la.pmAuthorization?.by);
    const lineState = (la: any) => hodSteps.lines.get(idStr(la.rfqLineId))?.state;
    progress.lines = {
      total: rfq.lineAwards.length,
      awarded: awarded.length,
      authorized: authorized.length,
      awaitingAuthorization: awarded.length - authorized.length,
      poGenerated: rfq.lineAwards.filter((la: any) => la.poGenerated).length,
      awaitingDepartmentHead: awarded.filter((la: any) => lineState(la) === 'pending').length,
      rejectedByDepartmentHead: awarded.filter((la: any) => lineState(la) === 'rejected').length
    };
    progress.authorized = awarded.length > 0 && authorized.length === awarded.length;
    return progress;
  }

  // Under an approved waiver the Head of Procurement may authorize without a
  // prior selection, so the authorized quotation stands in as the winner.
  const winnerId = rfq.hodSelection?.quotation || rfq.pmAuthorization?.quotation;
  if (winnerId) {
    const q: any = await Quotation.findById(winnerId)
      .select('quotationNumber supplier')
      .populate('supplier', 'companyName')
      .lean();
    progress.winner = {
      quotationId: idStr(winnerId),
      quotationNumber: q?.quotationNumber,
      supplierName: q?.supplier?.companyName ?? null,
      justification: rfq.hodSelection?.justification ?? null,
      selectedAt: rfq.hodSelection?.approvedAt ?? null
    };
    progress.authorized =
      Boolean(rfq.pmAuthorization?.quotation) && idStr(rfq.pmAuthorization.quotation) === idStr(winnerId);
    progress.authorizedAt = progress.authorized ? rfq.pmAuthorization?.authorizedAt ?? null : null;
    progress.deptHod = (await summarizeHodSteps([hodSteps.quotation]))[0];
  }

  return progress;
}
