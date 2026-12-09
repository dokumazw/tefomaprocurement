/**
 * When a requisition or purchase order reached the step it waits at, for the
 * "waiting 4 days" badges on the queues. The lists do not send a record's
 * history, so they send this instead as `waitingSince`.
 *
 * The client works out the same from a full record in
 * client/src/lib/approvalTiming.ts; keep the two in step.
 */

/** Add to a requisition list's select so requisitionWaitingSince has what it reads. */
export const REQUISITION_WAITING_FIELDS = 'statusHistory.action statusHistory.timestamp hodApprovedAt storesReviewedAt';

/** History entries that move a requisition on; item edits and specification flags do not. */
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

const toDate = (value: unknown): Date | null => {
  if (!value) return null;
  const date = new Date(value as any);
  return Number.isNaN(date.getTime()) ? null : date;
};

const latestOf = (values: unknown[]): Date | null =>
  values.map(toDate).reduce<Date | null>((latest, d) => (d && (!latest || d > latest) ? d : latest), null);

/** The requisition's latest step in its history, else the stamp its status implies. */
export function requisitionWaitingSince(requisition: any): Date | null {
  const history: any[] = Array.isArray(requisition?.statusHistory) ? requisition.statusHistory : [];
  const fromHistory = latestOf(history.filter((h) => REQUISITION_STEP_ACTIONS.has(h?.action)).map((h) => h.timestamp));
  if (fromHistory) return fromHistory;
  if (requisition?.status === 'stores_review') return toDate(requisition.hodApprovedAt) ?? toDate(requisition.createdAt);
  if (requisition?.status === 'pending_acceptance') {
    return latestOf([requisition.storesReviewedAt, requisition.hodApprovedAt]) ?? toDate(requisition.createdAt);
  }
  return toDate(requisition?.createdAt);
}

/**
 * The order's wait for its approver: from its submission for the first
 * approver, from the approval before for the next. `approvalHistory` needs
 * only each entry's action and timestamp.
 */
export function purchaseOrderWaitingSince(order: any): Date | null {
  const history: any[] = Array.isArray(order?.approvalHistory) ? order.approvalHistory : [];
  const lastSubmitted = latestOf(history.filter((h) => h?.action === 'submitted').map((h) => h.timestamp));
  let since: Date | null = null;
  switch (order?.status) {
    case 'pending_hod':
    case 'pending_dept_hod':
    case 'pending_proc_hod':
      since = latestOf([lastSubmitted, order.deptHodApprovedAt]);
      break;
    case 'pending_finance':
      since = latestOf([order.procHodApprovedAt, order.hodApprovedAt]);
      break;
    case 'pending_coo':
      since = toDate(order.financeApprovedAt);
      break;
    case 'pending_approvals':
      since = latestOf([order.hodApprovedAt, order.procHodApprovedAt]);
      break;
    case 'approved':
      since = latestOf([order.financeApprovedAt, order.cooApprovedAt]);
      break;
  }
  return since ?? latestOf(history.map((h) => h?.timestamp)) ?? toDate(order?.createdAt);
}
