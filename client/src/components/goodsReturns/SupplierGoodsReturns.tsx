import React, { useEffect, useState } from 'react';
import { GOODS_RETURN_METHOD_LABELS, type GoodsReturnMethod } from '@fossil/shared';
import { Loader2, Printer, RotateCcw } from 'lucide-react';

import { useToast } from '../Toast';
import { goodsReturnsAPI, openGoodsReturnNote } from '../../services/goodsReturns.service';

const formatDate = (value: any) => (value ? new Date(value).toLocaleDateString('en-ZA') : '-');

/**
 * On the supplier's deliveries page: rejected goods waiting for them to
 * collect (red once the deadline has passed), and goods already returned to
 * them, each with its goods return note. Renders nothing when none of their
 * deliveries had anything rejected.
 */
export default function SupplierGoodsReturns() {
  const { showToast } = useToast();
  const [rows, setRows] = useState<any[] | null>(null);
  const [printingId, setPrintingId] = useState<string | null>(null);

  useEffect(() => {
    goodsReturnsAPI
      .list()
      .then((res) => setRows(res.data?.data?.deliveries || []))
      // The deliveries list below still works; this card is extra.
      .catch(() => setRows([]));
  }, []);

  if (!rows || rows.length === 0) return null;

  const waiting = rows.filter((row) => row.outstanding > 0);
  const returned = rows
    .flatMap((row) => (row.returns || []).map((entry: any) => ({ row, entry })))
    .sort((a, b) => new Date(b.entry.returnedAt).getTime() - new Date(a.entry.returnedAt).getTime())
    .slice(0, 10);

  const print = async (row: any, entry: any) => {
    try {
      setPrintingId(String(entry._id));
      await openGoodsReturnNote(String(row._id), String(entry._id), entry.returnNumber);
    } catch (error: any) {
      showToast(error.message, 'error');
    } finally {
      setPrintingId(null);
    }
  };

  return (
    <div className="border border-gray-200 rounded-2xl p-4 mb-6 space-y-4">
      <h2 className="font-semibold text-gray-900 flex items-center gap-2">
        <RotateCcw className="h-4 w-4 text-gray-500" />
        Rejected goods
      </h2>

      <div>
        <p className="text-sm font-medium text-gray-700 mb-2">Waiting for you to collect</p>
        {waiting.length === 0 ? (
          <p className="text-sm text-gray-500">Nothing is waiting for you to collect.</p>
        ) : (
          <ul className="space-y-2">
            {waiting.map((row) => (
              <li
                key={row._id}
                className={`rounded-xl p-3 text-sm border ${row.overdue ? 'bg-red-50 border-red-200' : 'bg-amber-50 border-amber-200'}`}
              >
                <p className="font-medium text-gray-900">
                  GRV <span className="font-mono">{row.grvNumber || '-'}</span> · PO{' '}
                  <span className="font-mono">{row.purchaseOrder?.poNumber || '-'}</span>
                  {row.receivedAtSite?.name ? ` · at ${row.receivedAtSite.name}` : ''}
                </p>
                <p className="text-gray-700 mt-0.5">
                  {row.lines
                    .filter((line: any) => line.outstanding > 0)
                    .map((line: any) => `${line.description}: ${line.outstanding}${line.unit ? ` ${line.unit}` : ''}`)
                    .join('; ')}
                </p>
                {row.returnDeadline && (
                  <p className={`mt-0.5 ${row.overdue ? 'text-red-700 font-medium' : 'text-amber-800'}`}>
                    {row.overdue ? 'Collection was due by ' : 'Please collect by '}
                    {formatDate(row.returnDeadline)}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {returned.length > 0 && (
        <div>
          <p className="text-sm font-medium text-gray-700 mb-2">Returned to you</p>
          <ul className="divide-y divide-gray-100">
            {returned.map(({ row, entry }) => (
              <li key={String(entry._id)} className="py-2 flex flex-wrap items-start justify-between gap-2 text-sm">
                <div className="min-w-0">
                  <p className="text-gray-900">
                    <span className="font-mono text-primary">{entry.returnNumber}</span> · {formatDate(entry.returnedAt)} ·{' '}
                    {GOODS_RETURN_METHOD_LABELS[entry.method as GoodsReturnMethod] || entry.method} · GRV{' '}
                    <span className="font-mono">{row.grvNumber || '-'}</span>
                  </p>
                  <p className="text-gray-600">
                    {(entry.items || []).map((line: any) => `${line.description}: ${line.quantity}`).join('; ')}
                  </p>
                  {entry.notes && <p className="text-gray-600 whitespace-pre-line">{entry.notes}</p>}
                </div>
                <button
                  type="button"
                  onClick={() => print(row, entry)}
                  disabled={printingId === String(entry._id)}
                  className="flex items-center gap-1 px-2 py-1 max-sm:px-3 max-sm:py-2.5 text-xs font-medium border border-gray-300 text-gray-700 rounded hover:bg-gray-50 disabled:opacity-50"
                >
                  {printingId === String(entry._id) ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Printer className="h-3.5 w-3.5" />
                  )}
                  Return note
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
