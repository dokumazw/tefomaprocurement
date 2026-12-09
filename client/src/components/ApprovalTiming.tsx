import React, { useMemo } from 'react';
import {
  formatDay,
  formatDuration,
  formatWhen,
  purchaseOrderTiming,
  requisitionTiming,
  type TimingStep,
  type WaitingLevel
} from '../lib/approvalTiming';

const CURRENT_ROW: Record<WaitingLevel, string> = {
  normal: 'bg-blue-50 text-blue-900',
  amber: 'bg-amber-50 text-amber-900',
  red: 'bg-red-50 text-red-900'
};

const CURRENT_DOT: Record<WaitingLevel, string> = {
  normal: 'bg-blue-500',
  amber: 'bg-amber-500',
  red: 'bg-red-500'
};

function StepRow({ step }: { step: TimingStep }) {
  if (step.current) {
    const level = step.level ?? 'normal';
    return (
      <li className={`flex items-start justify-between gap-3 py-2 px-2 -mx-2 rounded-lg ${CURRENT_ROW[level]}`}>
        <div className="min-w-0 flex items-start gap-2">
          <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${CURRENT_DOT[level]}`} aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-medium">{step.label}</p>
            <p className="text-xs opacity-75">since {formatWhen(step.startedAt)}</p>
          </div>
        </div>
        <p className="text-sm font-semibold shrink-0 text-right">
          {formatDuration(step.ms)}
          <span className="block text-[11px] font-normal opacity-75">so far</span>
        </p>
      </li>
    );
  }

  return (
    <li className="flex items-start justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className={`text-sm ${step.stopped ? 'text-red-700 font-medium' : 'text-gray-900'}`}>{step.label}</p>
        <p className="text-xs text-gray-400">{formatWhen(step.at)}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className={`text-sm ${step.slowest ? 'font-semibold text-amber-700' : 'text-gray-700'}`}>
          {step.ms === null ? '—' : formatDuration(step.ms)}
        </p>
        {step.slowest && <p className="text-[11px] text-amber-700">slowest step</p>}
      </div>
    </li>
  );
}

/**
 * How long each step of a requisition or purchase order took, and how long the
 * current one has been waiting. Given the record as its page loaded it.
 *
 * The headline answers "how long from the request to the order": raised to
 * order created, or raised to now while there is no order yet.
 */
export default function ApprovalTiming({
  requisition,
  purchaseOrder,
  className = ''
}: {
  requisition?: any;
  purchaseOrder?: any;
  className?: string;
}) {
  const timing = useMemo(() => {
    // A draft has not asked anyone for anything yet.
    if (requisition) return requisition.status === 'draft' ? null : requisitionTiming(requisition);
    if (purchaseOrder) return purchaseOrderTiming(purchaseOrder);
    return null;
  }, [requisition, purchaseOrder]);

  if (!timing || (timing.steps.length === 0 && timing.headlines.length === 0)) return null;

  return (
    <section className={`bg-white rounded-2xl shadow-sm border border-gray-100 p-5 ${className}`}>
      <h3 className="font-semibold text-gray-900 mb-3">Approval timing</h3>

      {timing.headlines.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-3 max-w-2xl">
          {timing.headlines.map((headline) => (
            <div key={headline.label} className="flex-1 min-w-[10rem] rounded-xl bg-gray-50 border border-gray-100 px-3 py-2">
              <p className="text-xs text-gray-500">{headline.label}</p>
              <p className="text-lg font-semibold text-gray-900">{formatDuration(headline.ms)}</p>
              <p className="text-[11px] text-gray-400">
                {formatDay(headline.from)} → {headline.to ? formatDay(headline.to) : 'now'}
              </p>
            </div>
          ))}
        </div>
      )}

      {timing.steps.length > 0 && (
        <ol className="divide-y divide-gray-100 max-w-2xl">
          {timing.steps.map((step) => (
            <StepRow key={step.key} step={step} />
          ))}
        </ol>
      )}

      <p className="text-[11px] text-gray-400 mt-3">
        Each step shows how long it took after the one before. Times are Zimbabwe time.
      </p>
    </section>
  );
}
