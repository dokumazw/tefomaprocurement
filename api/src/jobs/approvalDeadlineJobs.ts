import { approvalTimeoutCancellationReason } from '@fossil/shared';
import { PurchaseRequisition } from '../models/index.js';
import { createAuditLog } from '../middleware/index.js';
import { createNotification } from '../services/notification.service.js';
import { cancelRequisitionBySystem } from '../services/cancellation.service.js';
import { getRequisitionDeadlinePolicy, type RequisitionDeadlinePolicy } from '../services/sbuSettings.service.js';
import {
  APPROVAL_WAIT_STATUS,
  decideApprovalDeadline,
  findRequisitionApprovers,
  formatDeadlineDate,
  resolveWaitingSince
} from '../services/approvalDeadline.service.js';
import { logger } from '../lib/logger.js';

const DAY_MS = 24 * 60 * 60 * 1000;

const positiveInt = (value: string | undefined, fallback: number): number => {
  const parsed = parseInt(value || '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

/** The most reminders, warnings and cancellations one pass makes for a unit. The rest wait for the next pass. */
const MAX_ACTIONS_PER_RUN = positiveInt(process.env.APPROVAL_DEADLINE_MAX_PER_RUN, 50);
/** The most waiting requisitions one pass looks at, oldest first. */
const MAX_SCANNED_PER_RUN = positiveInt(process.env.APPROVAL_DEADLINE_MAX_SCAN, 500);

const days = (count: number): string => `${count} day${count === 1 ? '' : 's'}`;

const idOf = (value: any): any => value?._id || value || null;

const requesterName = (requisition: any): string => {
  const user = requisition.requestedBy;
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
  return name || 'a member of your department';
};

/**
 * Marks a notice as sent, in one write that only succeeds while the
 * requisition is still waiting and the notice has not been marked before. The
 * notice is sent only by the caller whose write succeeded, so two passes that
 * overlap (the timer and the HTTP trigger, or two instances) cannot both send
 * it. `updatedAt` is left alone: sending a reminder is not a change to the
 * request.
 */
async function claimNotice(requisitionId: unknown, field: 'remindedAt' | 'warnedAt', at: Date): Promise<boolean> {
  const result = await PurchaseRequisition.updateOne(
    {
      _id: requisitionId,
      status: APPROVAL_WAIT_STATUS,
      isDeleted: false,
      [`approvalDeadline.${field}`]: null
    },
    { $set: { [`approvalDeadline.${field}`]: at } },
    { timestamps: false }
  );
  return result.modifiedCount === 1;
}

/** One notice to each department head who can approve, and one to the requester. */
async function notifyBoth(
  requisition: any,
  type: string,
  forApprover: { title: string; message: string },
  forRequester: { title: string; message: string },
  metadata: Record<string, unknown>
): Promise<void> {
  const requesterId = idOf(requisition.requestedBy);
  const approvers = await findRequisitionApprovers(requisition);

  if (approvers.length === 0) {
    logger.warn(
      `Approval deadline: requisition ${requisition.requisitionNumber} has no department head to notify`
    );
  }

  const base = { type, entity: 'PurchaseRequisition', entityId: requisition._id, metadata };
  for (const approver of approvers) {
    await createNotification({ ...base, ...forApprover, recipient: approver._id, relatedUser: requesterId });
  }
  if (requesterId) {
    await createNotification({ ...base, ...forRequester, recipient: requesterId });
  }
}

async function sendReminder(requisition: any, daysWaiting: number, cancelOn: Date | null): Promise<void> {
  const number = requisition.requisitionNumber;
  const consequence = cancelOn
    ? ` It will be cancelled automatically on ${formatDeadlineDate(cancelOn)} if no decision is made.`
    : '';
  await notifyBoth(
    requisition,
    'requisition_approval_reminder',
    {
      title: 'Requisition still waiting for your approval',
      message: `Requisition ${number} from ${requesterName(requisition)} has waited ${days(daysWaiting)} for your approval.${consequence}`
    },
    {
      title: 'Your requisition is still waiting for approval',
      message: `Requisition ${number} has waited ${days(daysWaiting)} for your department head, who has been reminded.${consequence}`
    },
    { daysWaiting, cancelOn }
  );
}

async function sendWarning(requisition: any, daysWaiting: number, cancelOn: Date): Promise<void> {
  const number = requisition.requisitionNumber;
  const date = formatDeadlineDate(cancelOn);
  await notifyBoth(
    requisition,
    'requisition_cancel_warning',
    {
      title: `Requisition will be cancelled on ${date}`,
      message: `Requisition ${number} from ${requesterName(requisition)} has waited ${days(daysWaiting)} for your approval. It will be cancelled automatically on ${date} unless you approve or reject it before then.`
    },
    {
      title: `Your requisition will be cancelled on ${date}`,
      message: `Requisition ${number} has waited ${days(daysWaiting)} for your department head. It will be cancelled automatically on ${date} unless it is approved or rejected before then.`
    },
    { daysWaiting, cancelOn }
  );
}

async function sendCancelled(requisition: any, reason: string): Promise<void> {
  const number = requisition.requisitionNumber;
  await notifyBoth(
    requisition,
    'requisition_auto_cancelled',
    {
      title: 'Requisition cancelled automatically',
      message: `Requisition ${number} from ${requesterName(requisition)} was cancelled by the system. ${reason}.`
    },
    {
      title: 'Your requisition was cancelled automatically',
      message: `Requisition ${number} was cancelled by the system. ${reason}. Raise a new requisition if it is still needed.`
    },
    { reason, cancelledBy: 'system' }
  );
}

/** Acts on one waiting requisition. Returns whether a notice went out or it was cancelled. */
async function processRequisition(requisition: any, policy: RequisitionDeadlinePolicy): Promise<boolean> {
  const waitingSince = resolveWaitingSince(requisition);
  if (!waitingSince) return false;

  const now = new Date();
  const decision = decideApprovalDeadline({
    waitingSince,
    policy,
    bookkeeping: requisition.approvalDeadline,
    now
  });

  if (decision.action === 'remind') {
    if (!(await claimNotice(requisition._id, 'remindedAt', now))) return false;
    await sendReminder(requisition, decision.daysWaiting, decision.cancelOn);
    return true;
  }

  if (decision.action === 'warn' && decision.cancelOn) {
    if (!(await claimNotice(requisition._id, 'warnedAt', now))) return false;
    await sendWarning(requisition, decision.daysWaiting, decision.cancelOn);
    return true;
  }

  if (decision.action === 'cancel') {
    const reason = approvalTimeoutCancellationReason(policy.autoCancelDays);
    const { requisition: cancelled } = await cancelRequisitionBySystem(requisition._id, reason, {
      expectedStatus: APPROVAL_WAIT_STATUS
    });
    // Approved, rejected or cancelled by someone since it was read: nothing to do.
    if (!cancelled) return false;

    await createAuditLog({
      action: 'cancel',
      entity: 'PurchaseRequisition',
      entityId: cancelled._id,
      entityLabel: cancelled.requisitionNumber,
      description: `Requisition ${cancelled.requisitionNumber} cancelled by the system: ${reason}`,
      previousData: { status: APPROVAL_WAIT_STATUS },
      newData: { status: 'cancelled', cancellationReason: reason },
      metadata: {
        cancelledBy: 'system',
        job: 'approval-deadline',
        waitingSince,
        daysWaiting: decision.daysWaiting,
        warnedAt: requisition.approvalDeadline?.warnedAt,
        autoCancelDays: policy.autoCancelDays
      }
    });
    await sendCancelled(requisition, reason);
    return true;
  }

  return false;
}

const WAITING_FIELDS = 'requisitionNumber status department requestedBy statusHistory approvalDeadline createdAt';

/**
 * Applies the deadline to one requisition, as a pass of the job would, and
 * says what it did. For checking the job's writes on a single record of one's
 * own (scripts/check-approval-deadline-db.ts); the job itself goes through
 * runApprovalDeadlineJob.
 */
export async function applyApprovalDeadline(
  requisitionId: unknown
): Promise<{ acted: boolean; action: string | null }> {
  const requisition: any = await PurchaseRequisition.findOne({ _id: requisitionId, isDeleted: false })
    .select(WAITING_FIELDS)
    .populate('requestedBy', 'firstName lastName')
    .lean();
  if (!requisition || requisition.status !== APPROVAL_WAIT_STATUS) return { acted: false, action: null };

  const policy = await getRequisitionDeadlinePolicy();
  const waitingSince = resolveWaitingSince(requisition);
  const action = waitingSince
    ? decideApprovalDeadline({ waitingSince, policy, bookkeeping: requisition.approvalDeadline, now: new Date() }).action
    : null;
  return { acted: await processRequisition(requisition, policy), action };
}

async function run(): Promise<number> {
  const policy = await getRequisitionDeadlinePolicy();
  const cancels = policy.autoCancelDays > 0;

  // Nothing can be due before the earliest of the reminder and the warning, and
  // a requisition cannot have been submitted before it was created.
  const earliestDays = cancels
    ? Math.min(policy.reminderDays, Math.max(policy.autoCancelDays - policy.warningDays, 0))
    : policy.reminderDays;

  const filter: Record<string, unknown> = {
    status: APPROVAL_WAIT_STATUS,
    isDeleted: false,
    createdAt: { $lte: new Date(Date.now() - earliestDays * DAY_MS) }
  };
  // With cancellation off the reminder is all there is, so one already
  // reminded has nothing left to come and must not crowd out the rest.
  if (!cancels) filter['approvalDeadline.remindedAt'] = null;

  const waiting = await PurchaseRequisition.find(filter)
    .select(WAITING_FIELDS)
    .populate('requestedBy', 'firstName lastName')
    .sort({ createdAt: 1 })
    .limit(MAX_SCANNED_PER_RUN)
    .lean();

  let acted = 0;
  for (const requisition of waiting) {
    if (acted >= MAX_ACTIONS_PER_RUN) {
      logger.info(`Approval deadline: reached ${MAX_ACTIONS_PER_RUN} actions; the rest wait for the next pass`);
      break;
    }
    try {
      if (await processRequisition(requisition, policy)) acted += 1;
    } catch (error) {
      // One bad record must not hold up the others.
      logger.error(`Approval deadline: requisition ${(requisition as any).requisitionNumber} failed`, error);
    }
  }

  if (acted > 0) logger.info(`Approval deadline: ${acted} reminder(s), warning(s) or cancellation(s)`);
  return acted;
}

/**
 * Reminds, warns and finally cancels requisitions that wait too long for their
 * department head. Runs inside each SBU's pass of the hourly jobs; the days
 * come from getRequisitionDeadlinePolicy() and the decision from
 * decideApprovalDeadline().
 *
 * Returns how many notices and cancellations it made. Logs and swallows its
 * own failure so the jobs after it still run.
 */
export async function runApprovalDeadlineJob(): Promise<number> {
  try {
    return await run();
  } catch (error) {
    logger.error('Approval deadline job failed', error);
    return 0;
  }
}
