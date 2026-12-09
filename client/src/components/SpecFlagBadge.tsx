import { SPEC_INCOMPLETE_LABEL } from '@fossil/shared';

/**
 * The "Needs specification" chip on a requisition row: someone has asked the
 * requester for detail that has not been given yet. Renders nothing otherwise.
 */
export default function SpecFlagBadge({ show, className = '' }: { show?: boolean; className?: string }) {
  if (!show) return null;
  return (
    <span
      title="Someone asked for more detail on this requisition. It carries on meanwhile."
      className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide bg-orange-50 text-orange-700 align-middle whitespace-nowrap ${className}`}
    >
      {SPEC_INCOMPLETE_LABEL}
    </span>
  );
}
