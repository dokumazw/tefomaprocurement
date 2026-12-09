import React from 'react';
import { AlertTriangle, Ban, Clock } from 'lucide-react';
import { SYSTEM_ACTOR_LABEL, isSystemCancellation } from '@fossil/shared';

/** What the API attaches to a requisition waiting on its department head (approvalDeadline.service). */
interface ApprovalDeadlineInfo {
  waitingSince?: string | null;
  daysWaiting?: number;
  /** Null when this business unit does not cancel waiting requisitions. */
  cancelOn?: string | null;
  /** True while the date is counted from today because the final warning has yet to go out. */
  overdue?: boolean;
  remindedAt?: string | null;
  warnedAt?: string | null;
  autoCancelDays?: number;
}

// Deadlines are read in Zimbabwe, whatever the browser's own time zone.
const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Harare',
  day: 'numeric',
  month: 'short',
  year: 'numeric'
});

const formatDate = (value: unknown): string | null => {
  if (!value) return null;
  const date = new Date(value as string);
  return Number.isNaN(date.getTime()) ? null : DATE_FORMAT.format(date);
};

const days = (count: number): string => `${count} day${count === 1 ? '' : 's'}`;

/**
 * Shown on the requisition page.
 *
 * While a requisition waits on its department head it says when the system
 * will cancel it if nobody decides. Once the system has cancelled one it says
 * so, and names the system as who cancelled it. Anything else shows nothing.
 */
export default function ApprovalDeadlineNotice({ requisition }: { requisition: any; onChanged?: () => void }) {
  if (!requisition) return null;

  if (isSystemCancellation(requisition)) {
    const cancelledOn = formatDate(requisition.cancelledAt);
    return (
      <div className="mb-4 flex items-start gap-2 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-800">
        <Ban className="mt-0.5 h-4 w-4 flex-shrink-0" />
        <div>
          <p>
            <strong>Cancelled by:</strong> {SYSTEM_ACTOR_LABEL}
            {cancelledOn ? ` on ${cancelledOn}` : ''}
          </p>
          <p className="mt-0.5">
            No person cancelled this requisition. It waited too long for the department head&apos;s
            decision, so it was cancelled automatically. Raise a new requisition if it is still needed.
          </p>
        </div>
      </div>
    );
  }

  const info: ApprovalDeadlineInfo | null | undefined = requisition.approvalDeadlineInfo;
  if (requisition.status !== 'pending_hod' || !info) return null;

  const cancelOn = formatDate(info.cancelOn);
  // A unit that does not cancel waiting requisitions has no date to give.
  if (!cancelOn) return null;

  const since = formatDate(info.waitingSince);
  const waited =
    typeof info.daysWaiting === 'number' && info.daysWaiting > 0 ? ` (${days(info.daysWaiting)})` : '';
  const waiting = since
    ? `Waiting for the department head since ${since}${waited}.`
    : 'Waiting for the department head.';

  if (info.warnedAt) {
    return (
      <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
        <div>
          <p>
            <strong>This requisition will be cancelled automatically on {cancelOn}</strong> unless the
            department head approves or rejects it before then.
          </p>
          <p className="mt-0.5">{waiting} The final warning has been sent.</p>
        </div>
      </div>
    );
  }

  if (info.overdue) {
    return (
      <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
        <div>
          <p>
            <strong>This requisition is due to be cancelled automatically.</strong> A final warning goes
            out first; it will not be cancelled before {cancelOn}, and not at all if the department head
            approves or rejects it.
          </p>
          <p className="mt-0.5">{waiting}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="mb-4 flex items-start gap-2 rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-900">
      <Clock className="mt-0.5 h-4 w-4 flex-shrink-0" />
      <div>
        <p>
          {waiting} If it is not approved or rejected, it will be{' '}
          <strong>cancelled automatically on {cancelOn}</strong>.
        </p>
        {info.remindedAt && <p className="mt-0.5">A reminder has been sent to the department head.</p>}
      </div>
    </div>
  );
}
