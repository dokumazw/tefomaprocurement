import { useEffect, useState } from 'react';
import { DEPT_HOD_STEP_LABELS, type DeptHodStepState } from '@fossil/shared';
import { CheckCircle, Clock, XCircle, MinusCircle, UserCheck } from 'lucide-react';
import { quotationApprovalsAPI } from '../services/quotationApprovals.service';

/** Where the requesting department head's approval stands, as the API summarizes it. */
export interface DeptHodStepSummary {
  state: DeptHodStepState;
  satisfied: boolean;
  quotationId: string | null;
  departmentName: string | null;
  requestedAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  comments: string | null;
  reason: string | null;
}

const STYLES: Record<DeptHodStepState, string> = {
  pending: 'bg-amber-100 text-amber-700',
  approved: 'bg-green-100 text-green-700',
  rejected: 'bg-red-100 text-red-700',
  not_applicable: 'bg-gray-100 text-gray-600',
  not_required: 'bg-gray-100 text-gray-600',
  none: 'bg-gray-100 text-gray-500'
};

function StepIcon({ state }: { state: DeptHodStepState }) {
  const cls = 'h-3.5 w-3.5';
  if (state === 'approved') return <CheckCircle className={cls} />;
  if (state === 'rejected') return <XCircle className={cls} />;
  if (state === 'pending') return <Clock className={cls} />;
  return <MinusCircle className={cls} />;
}

const when = (value: string | null) => (value ? new Date(value).toLocaleDateString('en-ZA') : '');

/** A short label naming the department where there is one: "Awaiting head of ICT". */
export function deptHodLabel(step: DeptHodStepSummary | null | undefined): string {
  if (!step) return DEPT_HOD_STEP_LABELS.none;
  if (step.state === 'pending' && step.departmentName) return `Awaiting head of ${step.departmentName}`;
  return DEPT_HOD_STEP_LABELS[step.state] || step.state;
}

/** The step as a pill, for tables. */
export function DeptHodStepPill({ step }: { step: DeptHodStepSummary | null | undefined }) {
  if (!step || step.state === 'none') return null;
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium w-fit ${STYLES[step.state]}`}
      title={step.comments || step.reason || undefined}
    >
      <StepIcon state={step.state} />
      {deptHodLabel(step)}
    </span>
  );
}

/** The step in full: who decided, when, and what they said. */
export function DeptHodStepPanel({ step, title = 'Requesting department head' }: {
  step: DeptHodStepSummary | null | undefined;
  title?: string;
}) {
  if (!step || step.state === 'none') return null;
  const border =
    step.state === 'approved' ? 'border-green-200 bg-green-50'
    : step.state === 'rejected' ? 'border-red-200 bg-red-50'
    : step.state === 'pending' ? 'border-amber-200 bg-amber-50'
    : 'border-gray-200 bg-gray-50';
  return (
    <div className={`rounded-xl border p-4 ${border}`}>
      <div className="flex items-center gap-2 text-sm font-medium text-gray-800">
        <UserCheck className="h-4 w-4" />
        {title}
        {step.departmentName && <span className="text-gray-500 font-normal">· {step.departmentName}</span>}
      </div>
      <div className="mt-2"><DeptHodStepPill step={step} /></div>
      {step.decidedBy && (
        <p className="mt-2 text-xs text-gray-600">
          {step.state === 'approved' ? 'Approved' : step.state === 'rejected' ? 'Rejected' : 'Decided'} by{' '}
          <span className="font-medium">{step.decidedBy}</span>
          {step.decidedAt && <> on {when(step.decidedAt)}</>}
        </p>
      )}
      {step.state === 'pending' && step.requestedAt && (
        <p className="mt-2 text-xs text-gray-600">Asked on {when(step.requestedAt)}. The Head of Procurement can authorize once they approve.</p>
      )}
      {step.comments && <p className="mt-2 text-sm text-gray-700">"{step.comments}"</p>}
      {step.state === 'rejected' && (
        <p className="mt-2 text-xs text-red-700">Select a quotation again (the same one or another) to ask them afresh.</p>
      )}
      {step.reason && <p className="mt-2 text-xs text-gray-600">{step.reason}</p>}
    </div>
  );
}

/**
 * The step for an RFQ, fetched on its own so a page can show it with one line.
 * Shows nothing until a quotation or line has been selected.
 */
export function RfqDeptHodStatus({ rfqId }: { rfqId?: string }) {
  const [data, setData] = useState<{ quotation: DeptHodStepSummary | null; lines: Array<DeptHodStepSummary & { rfqLineId: string }> } | null>(null);

  useEffect(() => {
    if (!rfqId) return;
    let live = true;
    quotationApprovalsAPI
      .status(rfqId)
      .then((res: any) => live && setData(res.data?.data || null))
      .catch(() => live && setData(null));
    return () => {
      live = false;
    };
  }, [rfqId]);

  if (!data) return null;
  if (data.quotation) return <DeptHodStepPanel step={data.quotation} />;
  if (!data.lines.length) return null;

  const count = (state: DeptHodStepState) => data.lines.filter((l) => l.state === state).length;
  const parts = [
    count('pending') && `${count('pending')} awaiting`,
    count('approved') && `${count('approved')} approved`,
    count('rejected') && `${count('rejected')} rejected`
  ].filter(Boolean);
  const departmentName = data.lines.find((l) => l.departmentName)?.departmentName;
  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50 p-4">
      <div className="flex items-center gap-2 text-sm font-medium text-gray-800">
        <UserCheck className="h-4 w-4" />
        Requesting department head
        {departmentName && <span className="text-gray-500 font-normal">· {departmentName}</span>}
      </div>
      <p className="mt-2 text-sm text-gray-700">
        Split award: {parts.length ? parts.join(', ') : 'no decision needed'} of {data.lines.length} selected{' '}
        {data.lines.length === 1 ? 'line' : 'lines'}. See the award matrix for each line.
      </p>
    </div>
  );
}
