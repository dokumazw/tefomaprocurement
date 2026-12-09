import { goodsReturnBalance, goodsReturnState } from '@fossil/shared';
import { RotateCcw } from 'lucide-react';

const shortDate = (value: any) =>
  value ? new Date(value).toLocaleDateString('en-ZA', { day: '2-digit', month: 'short' }) : '';

/**
 * The marker on a voucher with rejected goods: how much is still to go back
 * and by when (red once the deadline has passed), or that it has all gone.
 * Renders nothing for a voucher with nothing rejected.
 */
export default function GoodsReturnMarker({ delivery, className = '' }: { delivery: any; className?: string }) {
  const state = goodsReturnState(delivery);
  if (!state) return null;
  const { outstanding } = goodsReturnBalance(delivery);

  if (state === 'returned') {
    return (
      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-600 ${className}`}>
        <RotateCcw className="h-3 w-3" />
        Rejects returned
      </span>
    );
  }

  const overdue = state === 'overdue';
  const deadline = shortDate(delivery.returnDeadline);
  return (
    <span
      title={overdue ? 'Rejected goods are still on site after the return deadline' : 'Rejected goods waiting to go back to the supplier'}
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${
        overdue ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'
      } ${className}`}
    >
      <RotateCcw className="h-3 w-3" />
      {outstanding} to return{deadline ? ` · ${overdue ? 'was due' : 'by'} ${deadline}` : ''}
    </span>
  );
}
