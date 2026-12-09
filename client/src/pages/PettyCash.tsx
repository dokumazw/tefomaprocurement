import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, FileText, Loader2, Search } from 'lucide-react';
import { PETTY_CASH_STATE_LABELS, formatCurrency, isProcurementHead } from '@fossil/shared';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import PageHeader from '../components/PageHeader';
import FilterSelect from '../components/FilterSelect';
import Pagination from '../components/Pagination';
import TableSkeleton from '../components/TableSkeleton';
import { DEFAULT_PAGE_SIZE, emptyPagination, parsePagination } from '../lib/pagination';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import { getCurrentSbuCurrency } from '../lib/sbu';
import { openPettyCashReceipt, pettyCashAPI } from '../services/pettyCash.service';
import ResponsiveTable from '../components/ResponsiveTable';

const th = 'text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap';
const td = 'py-2.5 px-3 border-b border-gray-100 align-top';

const day = (value?: string) => (value ? new Date(value).toLocaleDateString('en-ZA') : '');
const isoDay = (value?: string) => (value ? new Date(new Date(value).getTime() + 2 * 3_600_000).toISOString().slice(0, 10) : '');
const personName = (person: any) => [person?.firstName, person?.lastName].filter(Boolean).join(' ');

/** One CSV cell, quoted, with formula characters defused so a spreadsheet does not run them. */
function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/**
 * The petty cash register: requisitions bought, or being bought, from petty
 * cash, with what each was expected to cost and what was paid.
 *
 * Procurement works it (the records themselves are made on the requisition
 * page); finance, the COO and the administrator read it.
 */
export default function PettyCash() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const isProcurement = user?.role === 'procurement_officer' || isProcurementHead(user);

  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [totals, setTotals] = useState<any>(null);
  const [departments, setDepartments] = useState<any[]>([]);
  const [limitUsd, setLimitUsd] = useState<number | null>(null);
  const [baseCurrency, setBaseCurrency] = useState<string>(getCurrentSbuCurrency());
  const [searchInput, setSearchInput] = useState('');
  const search = useDebouncedValue(searchInput);
  const [state, setState] = useState('');
  const [department, setDepartment] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(DEFAULT_PAGE_SIZE);
  const [pagination, setPagination] = useState(emptyPagination());
  const [exporting, setExporting] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);

  const filters = {
    state: state || undefined,
    department: department || undefined,
    from: from || undefined,
    to: to || undefined,
    search: search || undefined
  };

  useEffect(() => {
    setPage(1);
  }, [search, state, department, from, to]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const res = await pettyCashAPI.getRegister({ ...filters, page, limit });
        if (cancelled) return;
        setRows(res.data.data || []);
        setPagination(parsePagination(res.data.pagination));
        setTotals(res.data.totals || null);
        setDepartments(res.data.departments || []);
        setLimitUsd(res.data.limitUsd ?? null);
        if (res.data.baseCurrency) setBaseCurrency(res.data.baseCurrency);
      } catch (error: any) {
        if (!cancelled) showToast(error.response?.data?.message || 'Failed to load the petty cash register', 'error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [page, limit, search, state, department, from, to]);

  const openReceipt = async (id: string) => {
    try {
      setOpeningId(id);
      await openPettyCashReceipt(id);
    } catch (error: any) {
      showToast(error.message || 'Could not open the receipt', 'error');
    } finally {
      setOpeningId(null);
    }
  };

  const download = async () => {
    try {
      setExporting(true);
      const res = await pettyCashAPI.getRegister({ ...filters, export: 1 });
      const all: any[] = res.data.data || [];
      const header = [
        'Requisition', 'Title', 'Department', 'Requested by', 'State', 'Reason', 'Sent to petty cash',
        'Estimate', 'Estimate currency', 'Bought from', 'Amount paid', 'Currency', 'Receipt no.',
        'Date bought', 'Bought by', 'Recorded', 'Recorded by', 'Receipt attached', 'Notes'
      ];
      const lines = all.map((r) => {
        const pc = r.pettyCash || {};
        return [
          r.requisitionNumber, r.title, r.department?.name, personName(r.requestedBy),
          PETTY_CASH_STATE_LABELS[r.state as keyof typeof PETTY_CASH_STATE_LABELS] || r.state,
          pc.reason, isoDay(pc.markedAt), r.estimate, r.estimateCurrency, pc.vendorName,
          pc.amount ?? '', pc.currency, pc.receiptNumber, isoDay(pc.purchasedAt), pc.purchasedByName,
          isoDay(pc.recordedAt), pc.recordedBy, pc.hasReceipt ? 'Yes' : 'No', pc.notes
        ];
      });
      const csv = [header, ...lines].map((line) => line.map(csvCell).join(',')).join('\r\n');
      const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `petty-cash-register-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      if ((res.data.pagination?.total || 0) > all.length) {
        showToast(`Only the first ${all.length} rows were downloaded. Narrow the filters for the rest.`, 'error');
      }
    } catch (error: any) {
      showToast(error.response?.data?.message || 'Download failed', 'error');
    } finally {
      setExporting(false);
    }
  };

  const recorded: Array<{ currency: string; amount: number }> = totals?.recorded || [];

  return (
    <div className="p-8">
      <PageHeader
        title="Petty cash register"
        subtitle={
          isProcurement
            ? 'Requisitions bought from petty cash. Record each purchase from its requisition page.'
            : 'Requisitions bought from petty cash, and what was paid'
        }
        bottomSpacing="mb-4"
        actions={
          <button
            type="button"
            onClick={download}
            disabled={exporting || loading}
            className="flex items-center gap-1.5 px-3 py-2 text-sm border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50"
          >
            {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Download CSV
          </button>
        }
      />

      {/* Totals for whatever the filters match */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <p className="text-xs uppercase tracking-wide text-amber-700">Awaiting receipt</p>
          <p className="mt-1 text-xl font-semibold text-amber-900">{totals?.awaitingCount ?? '—'}</p>
          <p className="text-xs text-amber-800">
            Estimated {formatCurrency(Number(totals?.awaitingEstimate || 0), totals?.currency || baseCurrency)}
          </p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
          <p className="text-xs uppercase tracking-wide text-emerald-700">Recorded</p>
          <p className="mt-1 text-xl font-semibold text-emerald-900">{totals?.recordedCount ?? '—'}</p>
          <p className="text-xs text-emerald-800">
            Paid{' '}
            {recorded.length
              ? recorded.map((t) => formatCurrency(t.amount, t.currency)).join(' + ')
              : formatCurrency(0, totals?.currency || baseCurrency)}
          </p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white px-4 py-3">
          <p className="text-xs uppercase tracking-wide text-gray-500">Limit per purchase</p>
          <p className="mt-1 text-xl font-semibold text-gray-900">
            {limitUsd === null ? 'No limit' : formatCurrency(limitUsd, 'USD')}
          </p>
          <p className="text-xs text-gray-500">Set for this business unit</p>
        </div>
      </div>

      {/* Filters */}
      <div className="mb-4 flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="relative w-full lg:w-56">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
          <input
            type="text"
            placeholder="Requisition, vendor, receipt..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="w-full pl-9 pr-3 py-[7px] text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary"
          />
        </div>
        <FilterSelect
          label="State"
          size="sm"
          value={state}
          onChange={setState}
          options={[
            { value: '', label: 'All' },
            { value: 'awaiting_receipt', label: PETTY_CASH_STATE_LABELS.awaiting_receipt },
            { value: 'recorded', label: PETTY_CASH_STATE_LABELS.recorded }
          ]}
        />
        <FilterSelect
          label="Department"
          size="sm"
          value={department}
          onChange={setDepartment}
          options={[{ value: '', label: 'All' }, ...departments.map((d: any) => ({ value: String(d._id), label: d.name }))]}
        />
        <div className="flex flex-wrap items-center gap-2 text-sm text-gray-600">
          <label htmlFor="pc-from" className="whitespace-nowrap">From</label>
          <input
            id="pc-from"
            type="date"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
            className="min-w-0 flex-1 sm:flex-none px-2 py-[5px] max-sm:py-2 text-sm border border-gray-200 rounded-lg"
          />
          <label htmlFor="pc-to" className="whitespace-nowrap">to</label>
          <input
            id="pc-to"
            type="date"
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.target.value)}
            className="min-w-0 flex-1 sm:flex-none px-2 py-[5px] max-sm:py-2 text-sm border border-gray-200 rounded-lg"
          />
          {(from || to) && (
            <button type="button" onClick={() => { setFrom(''); setTo(''); }} className="text-xs text-primary hover:underline">
              Clear
            </button>
          )}
        </div>
      </div>
      <p className="-mt-2 mb-3 text-xs text-gray-400">
        Dates are the day a purchase was made, or the day one still awaiting its receipt was sent to petty cash.
      </p>

      <ResponsiveTable>
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr>
              <th className={th}>Requisition</th>
              <th className={th}>Department</th>
              <th className={th}>State</th>
              <th className={`${th} text-right`}>Estimate</th>
              <th className={th}>Purchase</th>
              <th className={th}>Date</th>
              <th className={th}></th>
            </tr>
          </thead>
          {loading ? (
            <TableSkeleton cols={7} />
          ) : rows.length === 0 ? (
            <tbody>
              <tr>
                <td colSpan={7} className="text-center py-12 text-gray-500">
                  No petty cash purchases match these filters.
                  {isProcurement && ' Send a requisition to petty cash from its page.'}
                </td>
              </tr>
            </tbody>
          ) : (
            <tbody>
              {rows.map((r: any) => {
                const pc = r.pettyCash || {};
                const recordedRow = r.state === 'recorded';
                return (
                  <tr key={r._id} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                    <td className={`${td} whitespace-nowrap`}>
                      {isProcurement ? (
                        <Link to={`/app/requisitions/${r._id}`} className="font-mono font-medium text-primary hover:underline">
                          {r.requisitionNumber}
                        </Link>
                      ) : (
                        <span className="font-mono font-medium text-gray-900">{r.requisitionNumber}</span>
                      )}
                      <p className="text-xs text-gray-500 truncate max-w-[16rem]" title={r.title}>{r.title}</p>
                    </td>
                    <td className={td}>
                      <p className="text-gray-900">{r.department?.name || '—'}</p>
                      <p className="text-xs text-gray-500">{personName(r.requestedBy)}</p>
                    </td>
                    <td className={`${td} whitespace-nowrap`}>
                      <span
                        className={`px-2.5 py-1 rounded-full text-xs font-medium ${
                          recordedRow ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                        }`}
                      >
                        {PETTY_CASH_STATE_LABELS[r.state as keyof typeof PETTY_CASH_STATE_LABELS] || r.state}
                      </span>
                    </td>
                    <td className={`${td} text-right whitespace-nowrap`}>
                      {r.estimate > 0 ? formatCurrency(r.estimate, r.estimateCurrency || baseCurrency) : '—'}
                    </td>
                    <td className={td}>
                      {recordedRow ? (
                        <>
                          <p className="font-medium text-gray-900 whitespace-nowrap">
                            {formatCurrency(Number(pc.amount || 0), pc.currency || baseCurrency)}
                          </p>
                          <p className="text-xs text-gray-500">
                            {[pc.vendorName, pc.receiptNumber && `Receipt ${pc.receiptNumber}`, pc.purchasedByName && `by ${pc.purchasedByName}`]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </>
                      ) : (
                        <p className="text-xs text-gray-500 line-clamp-2" title={pc.reason}>
                          {pc.reason ? `Reason: ${pc.reason}` : '—'}
                        </p>
                      )}
                    </td>
                    <td className={`${td} whitespace-nowrap`}>
                      {recordedRow ? day(pc.purchasedAt) : day(pc.markedAt)}
                      <p className="text-xs text-gray-400">{recordedRow ? 'Bought' : 'Sent'}</p>
                    </td>
                    <td className={`${td} text-right`}>
                      {pc.hasReceipt && (
                        <button
                          type="button"
                          onClick={() => openReceipt(String(r._id))}
                          disabled={openingId === String(r._id)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 disabled:opacity-50 whitespace-nowrap"
                        >
                          {openingId === String(r._id) ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileText className="h-3 w-3" />}
                          Receipt
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          )}
        </table>
      </ResponsiveTable>
      {!loading && (
        <Pagination
          page={page}
          pages={pagination.pages}
          total={pagination.total}
          onPageChange={setPage}
          pageSize={limit}
          onPageSizeChange={(s: number) => { setLimit(s); setPage(1); }}
          itemLabel="purchases"
        />
      )}
    </div>
  );
}
