/**
 * Rules and response shapes shared by the RFQ clarification controllers.
 *
 * A clarification is a supplier's question on an RFQ and procurement's answer,
 * kept on the RFQ itself (RFQ.clarifications). The one rule every shape here
 * protects: a supplier never learns who else asked, and never sees another
 * supplier's question unless procurement answered it for everyone.
 */

export const RFQ_NOT_FOUND = 'RFQ not found';
export const RFQ_NOT_INVITED = 'RFQ not found or you are not invited to this RFQ';

/**
 * Most questions one supplier may put on one RFQ. Not a policy limit: it keeps
 * a single RFQ record from growing without bound.
 */
export const MAX_QUESTIONS_PER_SUPPLIER = 50;

/** Procurement answers until the RFQ is awarded or cancelled. */
export const ANSWERING_CLOSED_STATUSES = ['awarded', 'cancelled'] as const;

const sameId = (a: unknown, b: unknown): boolean => !!a && !!b && String(a) === String(b);

export const isAnswered = (clarification: any): boolean => !!clarification?.answeredAt;

/**
 * Why a supplier cannot ask on this RFQ right now; '' when they can. Questions
 * are taken only while quotations are: the RFQ is open and its deadline has
 * not passed.
 */
export function askingClosedReason(rfq: any, now: Date = new Date()): string {
  if (rfq.status !== 'open') {
    return 'This RFQ is no longer open, so questions can no longer be asked';
  }
  const deadline = rfq.submissionDeadline ? new Date(rfq.submissionDeadline) : null;
  if (deadline && deadline.getTime() <= now.getTime()) {
    return 'The submission deadline has passed, so questions can no longer be asked';
  }
  return '';
}

/** Why procurement cannot answer on this RFQ; '' when it can. */
export function answeringClosedReason(rfq: any): string {
  if (rfq.status === 'awarded') return 'This RFQ has been awarded, so its questions can no longer be answered';
  if (rfq.status === 'cancelled') return 'This RFQ was cancelled, so its questions can no longer be answered';
  return '';
}

/** The RFQ's lines as the question form lists them. */
export function rfqLines(rfq: any): Array<{ _id: string; description: string }> {
  return (rfq.items || []).map((item: any) => ({
    _id: String(item._id),
    description: item.description || ''
  }));
}

function lineDescription(rfq: any, rfqLineId: unknown): string | null {
  if (!rfqLineId) return null;
  const line = (rfq.items || []).find((item: any) => sameId(item._id, rfqLineId));
  return line?.description || null;
}

/** A question shortened for a notice or an audit line. */
export function excerpt(value: unknown, max = 160): string {
  const flat = String(value ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/**
 * What one supplier may see of the RFQ's questions: every question of their
 * own, and other suppliers' questions only once answered for everyone.
 */
export function clarificationsForSupplier(rfq: any, supplierId: unknown): any[] {
  const visible = (rfq.clarifications || []).filter(
    (c: any) => sameId(c.supplier, supplierId) || (isAnswered(c) && c.shared !== false)
  );

  return visible
    .map((c: any) => {
      const mine = sameId(c.supplier, supplierId);
      return {
        _id: String(c._id),
        mine,
        topic: c.topic,
        rfqLineId: c.rfqLineId ? String(c.rfqLineId) : null,
        lineDescription: lineDescription(rfq, c.rfqLineId),
        question: c.question,
        // When another supplier asked is theirs alone; only the answer is dated.
        askedAt: mine ? c.askedAt : null,
        answered: isAnswered(c),
        answer: isAnswered(c) ? c.answer : null,
        answeredAt: isAnswered(c) ? c.answeredAt : null,
        // Whether the answer went to every invited supplier or only to the asker.
        shared: isAnswered(c) ? c.shared !== false : null
      };
    })
    .sort((a: any, b: any) => {
      // Newest activity first: the answer's date, or the question's when unanswered.
      const at = new Date(a.answeredAt || a.askedAt || 0).getTime();
      const bt = new Date(b.answeredAt || b.askedAt || 0).getTime();
      return bt - at;
    });
}

const personName = (user: any): string | null => {
  if (!user || typeof user !== 'object') return null;
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  return name || user.email || null;
};

/**
 * Everything procurement sees: who asked, what, and the answer given. Expects
 * `clarifications.supplier` and `clarifications.answeredBy` populated.
 */
export function clarificationsForStaff(rfq: any): any[] {
  return (rfq.clarifications || [])
    .map((c: any) => ({
      _id: String(c._id),
      supplier: c.supplier && typeof c.supplier === 'object' && c.supplier.companyName !== undefined
        ? { _id: String(c.supplier._id), companyName: c.supplier.companyName }
        : { _id: String(c.supplier?._id || c.supplier || ''), companyName: 'Supplier' },
      topic: c.topic,
      rfqLineId: c.rfqLineId ? String(c.rfqLineId) : null,
      lineDescription: lineDescription(rfq, c.rfqLineId),
      question: c.question,
      askedAt: c.askedAt,
      answered: isAnswered(c),
      answer: isAnswered(c) ? c.answer : null,
      answeredAt: isAnswered(c) ? c.answeredAt : null,
      answeredBy: isAnswered(c) ? personName(c.answeredBy) : null,
      shared: c.shared !== false
    }))
    .sort((a: any, b: any) => {
      // Waiting questions first, oldest at the top; then answered, newest first.
      if (a.answered !== b.answered) return a.answered ? 1 : -1;
      const at = new Date((a.answered ? a.answeredAt : a.askedAt) || 0).getTime();
      const bt = new Date((b.answered ? b.answeredAt : b.askedAt) || 0).getTime();
      return a.answered ? bt - at : at - bt;
    });
}
