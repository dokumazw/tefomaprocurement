import React from 'react';
import { Clock } from 'lucide-react';
import {
  formatDuration,
  formatWhen,
  purchaseOrderWaiting,
  requisitionWaiting,
  waitingFrom,
  type DeadlinePolicy,
  type Waiting,
  type WaitingLevel
} from '../lib/approvalTiming';

const LEVEL_CLASSES: Record<WaitingLevel, string> = {
  normal: 'bg-gray-100 text-gray-600',
  amber: 'bg-amber-100 text-amber-800',
  red: 'bg-red-100 text-red-700'
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function tooltip(waiting: Waiting): string {
  const parts = [`Waiting for ${waiting.waitingFor} since ${formatWhen(waiting.since)} (Zimbabwe time).`];
  const { amberDays, redDays, cancelDays } = waiting.thresholds;
  if (cancelDays) {
    parts.push(`A reminder goes out after ${plural(amberDays, 'day')}; it is cancelled after ${plural(cancelDays, 'day')}.`);
  } else {
    parts.push(`Amber from ${plural(amberDays, 'day')}, red from ${plural(redDays, 'day')}.`);
  }
  return parts.join(' ');
}

/**
 * "waiting 4 days" on a queue row, amber once the wait passes the reminder
 * period and red near the cancellation (or after a week where nothing is
 * cancelled). Shows nothing for a row that is not waiting on anyone.
 *
 * Give the row as `requisition` or `purchaseOrder`, or a start date as `since`
 * for a queue whose rows carry only that.
 */
export default function WaitingBadge({
  requisition,
  purchaseOrder,
  since,
  waitingFor,
  policy,
  className = ''
}: {
  requisition?: any;
  purchaseOrder?: any;
  since?: Date | string | null;
  /** With `since`: who it waits on, for the tooltip. */
  waitingFor?: string;
  /** The unit's own deadline days, where the page has them. */
  policy?: DeadlinePolicy;
  className?: string;
}) {
  const waiting = requisition
    ? requisitionWaiting(requisition, { policy })
    : purchaseOrder
      ? purchaseOrderWaiting(purchaseOrder)
      : since
        ? waitingFrom(since, { waitingFor })
        : null;
  if (!waiting) return null;

  return (
    <span
      className={`items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${LEVEL_CLASSES[waiting.level]} ${className.includes('flex') ? '' : 'inline-flex'} ${className}`}
      title={tooltip(waiting)}
    >
      <Clock className="h-3 w-3" aria-hidden="true" />
      waiting {formatDuration(waiting.ms, { coarse: true })}
    </span>
  );
}
