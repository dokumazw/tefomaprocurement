import { hasEquipmentDetails } from './equipmentDetails.js';

/**
 * Who said a requisition lacks the detail a supplier needs to quote.
 * `system` is the check made when the request is submitted; `supplier_query`
 * is a supplier asking for more information on the RFQ.
 */
export const SPEC_FLAG_SOURCES = ['system', 'department_head', 'stores', 'procurement', 'supplier_query'] as const;
export type SpecFlagSource = (typeof SPEC_FLAG_SOURCES)[number];

export const SPEC_FLAG_SOURCE_LABELS: Record<SpecFlagSource, string> = {
  system: 'Checked on submission',
  department_head: 'Department head',
  stores: 'Stores',
  procurement: 'Procurement',
  supplier_query: 'Supplier asked for more information'
};

/** The badge and filter wording on the requisition lists. */
export const SPEC_INCOMPLETE_LABEL = 'Needs specification';

/** Which flags a list of them shows. */
export const SPEC_FLAG_STATUS_FILTERS = ['open', 'resolved', 'all'] as const;
export type SpecFlagStatusFilter = (typeof SPEC_FLAG_STATUS_FILTERS)[number];

/**
 * A requisition in one of these states is finished with: nobody is going to
 * quote on it, so nothing more is asked of it and its open flags stop counting.
 */
export const SPEC_FLAG_CLOSED_REQUISITION_STATUSES: readonly string[] = Object.freeze([
  'cancelled',
  'rejected',
  'fulfilled',
  'completed'
]);

/** Whether a requisition in this status can still be flagged, or have detail added. */
export function canFlagRequisitionStatus(status?: string | null): boolean {
  return !!status && !SPEC_FLAG_CLOSED_REQUISITION_STATUSES.includes(status);
}

/** A requisition line as the form holds it, as the API is sent it, or as it is stored. */
export interface SpecCheckLine {
  /** The catalogue item: `item` when stored, `itemId` when sent, `catalogItem` in the form. */
  item?: unknown;
  itemId?: unknown;
  catalogItem?: unknown;
  specification?: unknown;
  specifications?: unknown;
  equipment?: Record<string, any> | null;
  attachments?: unknown;
}

/**
 * Whether a line says anything about what is wanted beyond its name: a
 * specification, a catalogue item (which carries its own), equipment details
 * or a photo. Any one of them is enough; this is the check made on submission.
 */
export function lineHasSpecification(line?: SpecCheckLine | null): boolean {
  if (!line) return false;
  if (line.item || line.itemId || line.catalogItem) return true;
  if (String(line.specification ?? '').trim() || String(line.specifications ?? '').trim()) return true;
  if (hasEquipmentDetails(line.equipment)) return true;
  return Array.isArray(line.attachments) && line.attachments.length > 0;
}
