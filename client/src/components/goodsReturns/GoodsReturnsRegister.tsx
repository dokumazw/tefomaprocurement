import React, { useEffect, useState } from 'react';
import { GOODS_RETURN_STATE_LABELS } from '@fossil/shared';
import { Package, RotateCcw } from 'lucide-react';

import FilterSelect from '../FilterSelect';
import Modal from '../Modal';
import TableSkeleton from '../TableSkeleton';
import ViewButton from '../ViewButton';
import { useToast } from '../Toast';
import { goodsReturnsAPI } from '../../services/goodsReturns.service';
import GoodsReturnMarker from './GoodsReturnMarker';
import GoodsReturnsPanel from './GoodsReturnsPanel';
import ResponsiveTable from '../ResponsiveTable';

const STATE_OPTIONS = [
  { value: 'outstanding', label: `${GOODS_RETURN_STATE_LABELS.outstanding} (incl. overdue)` },
  { value: 'overdue', label: GOODS_RETURN_STATE_LABELS.overdue },
  { value: 'returned', label: GOODS_RETURN_STATE_LABELS.returned },
  { value: '', label: 'All' }
];

const th = 'text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap';
const td = 'py-2 px-3 border-b border-gray-100';

const formatDate = (value: any) => (value ? new Date(value).toLocaleDateString('en-ZA') : '-');

/**
 * Just the returns: every voucher with rejected goods, what has gone back and
 * what is still on site, filtered by where it stands and when it arrived.
 * `refreshKey` changes when the page has recorded a return, to read it again.
 */
export default function GoodsReturnsRegister({
  onRecord,
  refreshKey = 0
}: {
  onRecord?: (row: any) => void;
  refreshKey?: number;
}) {
  const { showToast } = useToast();
  const [state, setState] = useState('outstanding');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [viewing, setViewing] = useState<any>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const res = await goodsReturnsAPI.list({
          state: state || undefined,
          from: from || undefined,
          to: to || undefined
        });
        if (!cancelled) setData(res.data?.data || null);
      } catch (error: any) {
        if (!cancelled) showToast(error.response?.data?.message || 'Failed to load returns', 'error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // showToast is stable for the page's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, from, to, refreshKey]);

  // Keep an open row in step with a fresh read (after a return is recorded).
  useEffect(() => {
    if (!viewing || !data) return;
    const fresh = (data.deliveries || []).find((row: any) => String(row._id) === String(viewing._id));
    if (fresh && fresh !== viewing) setViewing(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const rows: any[] = data?.deliveries || [];
  const totals = data?.totals;

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <FilterSelect options={STATE_OPTIONS} value={state} onChange={setState} label="Returns" size="sm" />
        <label className="text-xs text-gray-500">
          Received from
          <input
            type="date"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
            className="block mt-0.5 px-3 py-[6px] text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary"
          />
        </label>
        <label className="text-xs text-gray-500">
          to
          <input
            type="date"
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.target.value)}
            className="block mt-0.5 px-3 py-[6px] text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary"
          />
        </label>
        {totals && (
          <p className="text-sm text-gray-600 ml-auto">
            {totals.deliveries} voucher{totals.deliveries === 1 ? '' : 's'} · {totals.rejected} rejected · {totals.returned} returned ·{' '}
            <span className={totals.overdueDeliveries > 0 ? 'text-red-700 font-medium' : ''}>
              {totals.outstanding} still to go back
              {totals.overdueDeliveries > 0 ? ` (${totals.overdueDeliveries} overdue)` : ''}
            </span>
          </p>
        )}
      </div>

      <ResponsiveTable>
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr>
              <th className={th}>GRV #</th>
              <th className={th}>PO #</th>
              <th className={th}>Supplier</th>
              <th className={th}>Received</th>
              <th className={th}>Rejected</th>
              <th className={th}>Returned</th>
              <th className={th}>To go back</th>
              <th className={th}>Actions</th>
            </tr>
          </thead>
          {loading ? (
            <TableSkeleton cols={8} />
          ) : rows.length === 0 ? (
            <tbody>
              <tr>
                <td colSpan={8} className="text-center py-12 text-gray-500">
                  <Package className="h-12 w-12 text-gray-300 mx-auto mb-4" />
                  <p>{state === 'returned' ? 'No returns recorded for these dates' : 'No rejected goods waiting to go back'}</p>
                </td>
              </tr>
            </tbody>
          ) : (
            <tbody>
              {rows.map((row) => (
                <tr key={row._id} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                  <td className={`${td} whitespace-nowrap font-mono font-medium text-primary`}>{row.grvNumber || '-'}</td>
                  <td className={`${td} whitespace-nowrap font-mono text-gray-600`}>{row.purchaseOrder?.poNumber || '-'}</td>
                  <td className={td}>{row.supplier?.companyName || '-'}</td>
                  <td className={`${td} whitespace-nowrap text-gray-500`}>{formatDate(row.deliveryDate)}</td>
                  <td className={td}>{row.rejected}</td>
                  <td className={`${td} text-gray-600`}>{row.returned}</td>
                  <td className={td}>
                    <GoodsReturnMarker delivery={row} />
                  </td>
                  <td className={td}>
                    <div className="flex items-center gap-2">
                      <ViewButton size="xs" showIcon={false} onClick={() => setViewing(row)} />
                      {onRecord && row.outstanding > 0 && (
                        <button
                          type="button"
                          onClick={() => onRecord(row)}
                          className="flex items-center gap-1 px-2 py-1 text-xs font-medium border border-primary rounded bg-primary text-white hover:bg-primary-dark"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Record return
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          )}
        </table>
      </ResponsiveTable>

      <Modal
        isOpen={!!viewing}
        onClose={() => setViewing(null)}
        title={`Rejected goods · GRV ${viewing?.grvNumber || '-'}`}
        subtitle={[viewing?.supplier?.companyName, viewing?.purchaseOrder?.poNumber].filter(Boolean).join(' · ')}
        size="lg"
      >
        {viewing && (
          <GoodsReturnsPanel
            delivery={viewing}
            onRecord={
              onRecord
                ? (row) => {
                    setViewing(null);
                    onRecord(row);
                  }
                : undefined
            }
          />
        )}
      </Modal>
    </div>
  );
}
