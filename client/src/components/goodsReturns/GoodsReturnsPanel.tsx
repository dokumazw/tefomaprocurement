import React, { useState } from 'react';
import {
  GOODS_RETURN_METHOD_LABELS,
  goodsReturnBalance,
  isGoodsReturnOverdue,
  type GoodsReturnMethod
} from '@fossil/shared';
import { Loader2, Printer, RotateCcw } from 'lucide-react';

import { useToast } from '../Toast';
import { personName } from '../../lib/people';
import { openGoodsReturnNote } from '../../services/goodsReturns.service';
import ResponsiveTable from '../ResponsiveTable';

const formatDate = (value: any) => (value ? new Date(value).toLocaleDateString('en-ZA') : '-');

const th = 'text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap';
const td = 'py-2 px-3 border-b border-gray-100';

/**
 * A voucher's rejected goods: what was rejected on each line, what has gone
 * back and what is still on site, then each return with its notes and its
 * Goods Return Note to print. Renders nothing when nothing was rejected.
 *
 * `audience` words it for stores (who record returns) or for the supplier
 * (whose goods are waiting to be collected).
 */
export default function GoodsReturnsPanel({
  delivery,
  audience = 'stores',
  onRecord
}: {
  delivery: any;
  audience?: 'stores' | 'supplier';
  /** Shown as a "Record return" button while goods are still on site. */
  onRecord?: (delivery: any) => void;
}) {
  const { showToast } = useToast();
  const [printingId, setPrintingId] = useState<string | null>(null);
  const balance = goodsReturnBalance(delivery);
  if (balance.rejected <= 0) return null;

  const overdue = balance.outstanding > 0 && isGoodsReturnOverdue(delivery?.returnDeadline);
  const returns: any[] = [...(delivery?.returns || [])].sort(
    (a, b) => new Date(b.returnedAt).getTime() - new Date(a.returnedAt).getTime()
  );

  const print = async (entry: any) => {
    try {
      setPrintingId(String(entry._id));
      await openGoodsReturnNote(String(delivery._id), String(entry._id), entry.returnNumber);
    } catch (error: any) {
      showToast(error.message, 'error');
    } finally {
      setPrintingId(null);
    }
  };

  const heading =
    balance.outstanding <= 0
      ? 'All rejected goods have gone back'
      : audience === 'supplier'
      ? `${balance.outstanding} rejected waiting for you to collect`
      : `${balance.outstanding} rejected still to go back`;

  return (
    <div className="border-t border-gray-100 pt-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-gray-900 flex items-center gap-2">
            <RotateCcw className="h-4 w-4 text-gray-500" />
            Rejected goods
          </h3>
          <p className={`text-sm mt-0.5 ${overdue ? 'text-red-700' : balance.outstanding > 0 ? 'text-amber-700' : 'text-gray-600'}`}>
            {heading}
            {balance.outstanding > 0 && delivery?.returnDeadline && (
              <>
                {' '}
                · {overdue ? 'deadline passed on' : 'by'} <strong>{formatDate(delivery.returnDeadline)}</strong>
              </>
            )}
          </p>
        </div>
        {onRecord && balance.outstanding > 0 && (
          <button
            type="button"
            onClick={() => onRecord(delivery)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-dark"
          >
            <RotateCcw className="h-4 w-4" />
            Record return
          </button>
        )}
      </div>

      <ResponsiveTable>
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr>
              <th className={th}>Item</th>
              <th className={th}>Rejected</th>
              <th className={th}>Returned</th>
              <th className={th}>{audience === 'supplier' ? 'To collect' : 'Still on site'}</th>
            </tr>
          </thead>
          <tbody>
            {balance.lines.map((line) => (
              <tr key={line.deliveryItem} className="odd:bg-white even:bg-primary/[0.035]">
                <td className={td}>
                  <p className="text-gray-900">{line.description}</p>
                  {line.rejectionReason && <p className="text-xs text-red-600">{line.rejectionReason}</p>}
                </td>
                <td className={td}>{line.rejected}</td>
                <td className={`${td} text-gray-600`}>{line.returned}</td>
                <td className={`${td} font-medium ${line.outstanding > 0 ? (overdue ? 'text-red-700' : 'text-amber-700') : 'text-gray-400'}`}>
                  {line.outstanding}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </ResponsiveTable>

      {returns.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Returns recorded</p>
          {returns.map((entry) => (
            <div key={String(entry._id)} className="border border-gray-200 rounded-xl p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-900">
                    <span className="font-mono text-primary">{entry.returnNumber}</span> · {formatDate(entry.returnedAt)} ·{' '}
                    {GOODS_RETURN_METHOD_LABELS[entry.method as GoodsReturnMethod] || entry.method}
                  </p>
                  <p className="text-sm text-gray-700 mt-0.5">
                    {(entry.items || []).map((line: any) => `${line.description || 'Item'}: ${line.quantity}`).join('; ')}
                  </p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {entry.method === 'supplier_collected' ? 'Collected by' : 'Received by'} {entry.takenBy?.name || '-'}
                    {entry.takenBy?.idNumber ? ` (ID ${entry.takenBy.idNumber})` : ''}
                    {entry.takenBy?.vehicleRegistration ? ` · Vehicle ${entry.takenBy.vehicleRegistration}` : ''}
                    {audience === 'stores' && (entry.recordedByName || personName(entry.recordedBy))
                      ? ` · Recorded by ${entry.recordedByName || personName(entry.recordedBy)}`
                      : ''}
                  </p>
                  {entry.notes && <p className="text-sm text-gray-700 mt-1 whitespace-pre-line">{entry.notes}</p>}
                </div>
                <button
                  type="button"
                  onClick={() => print(entry)}
                  disabled={printingId === String(entry._id)}
                  title="Print goods return note"
                  className="flex items-center gap-1 px-2 py-1 max-sm:px-3 max-sm:py-2.5 text-xs font-medium border border-gray-300 text-gray-700 rounded hover:bg-gray-50 disabled:opacity-50"
                >
                  {printingId === String(entry._id) ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Printer className="h-3.5 w-3.5" />
                  )}
                  Return note
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
