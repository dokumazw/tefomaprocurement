/**
 * How long a requisition may wait for its department head.
 *
 * These are the group defaults; a business unit's own values, when set, are in
 * its approval policy (Sbu.approvalPolicy) and are read with
 * getRequisitionDeadlinePolicy() on the API.
 */

/** Days waiting before the approver is reminded. */
export const REQUISITION_REMINDER_DAYS = 3;

/** Days waiting before the requisition is cancelled. 0 turns cancellation off. */
export const REQUISITION_AUTO_CANCEL_DAYS = 14;

/** The final warning goes out this many days before the cancellation. */
export const REQUISITION_CANCEL_WARNING_DAYS = 2;
