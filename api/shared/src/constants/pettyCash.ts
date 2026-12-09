/**
 * How an approved requisition is bought: through procurement (RFQ, quotations
 * and a purchase order) or from petty cash, where the purchase is made
 * directly and its receipt is recorded against the requisition.
 */
export const PURCHASE_ROUTES = ['procurement', 'petty_cash'] as const;
export type PurchaseRoute = (typeof PURCHASE_ROUTES)[number];

export const PURCHASE_ROUTE_LABELS: Record<PurchaseRoute, string> = {
  procurement: 'Procurement',
  petty_cash: 'Petty cash'
};

/**
 * Where a requisition may be when procurement sends it to petty cash: it has
 * reached them, and nothing has been sourced for it yet.
 */
export const PETTY_CASH_MARKABLE_STATUSES: readonly string[] = Object.freeze(['pending_acceptance', 'accepted']);

/** A petty cash purchase waits for its receipt, then is recorded. */
export const PETTY_CASH_STATES = ['awaiting_receipt', 'recorded'] as const;
export type PettyCashState = (typeof PETTY_CASH_STATES)[number];

export const PETTY_CASH_STATE_LABELS: Record<PettyCashState, string> = {
  awaiting_receipt: 'Awaiting receipt',
  recorded: 'Recorded'
};

/** The part of a requisition these helpers read. */
export interface PettyCashRouteFields {
  purchaseRoute?: string | null;
  status?: string | null;
  pettyCash?: { recordedAt?: unknown } | null;
}

/** Whether the requisition is being bought from petty cash. Old records carry no route and are not. */
export function isPettyCashRoute(requisition: PettyCashRouteFields | null | undefined): boolean {
  return requisition?.purchaseRoute === 'petty_cash';
}

/** Where a petty cash requisition stands; null for one on the procurement route. */
export function pettyCashState(requisition: PettyCashRouteFields | null | undefined): PettyCashState | null {
  if (!isPettyCashRoute(requisition)) return null;
  return requisition?.pettyCash?.recordedAt ? 'recorded' : 'awaiting_receipt';
}

/** Said wherever sourcing is refused for a petty cash requisition. */
export const PETTY_CASH_NO_SOURCING_MESSAGE =
  'This requisition is being bought from petty cash, so it cannot be sourced through an RFQ or purchase order. ' +
  'Return it to the procurement route first.';
