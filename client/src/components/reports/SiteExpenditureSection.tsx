import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, FileSpreadsheet, Loader2 } from 'lucide-react';
import { todayKey } from '@fossil/shared';
import { useAuth } from '../../context/AuthContext';
import { sitesAPI } from '../../services/sites.service';
import { useToast } from '../Toast';
import { ReportCard, ReportsTabRow, StatStrip, TOOLBAR_BUTTON, TOOLBAR_SELECT } from './ReportParts';

type Totals = { orders: number; subtotal: number; vat: number; total: number; paid: number; outstanding: number };
type SiteRow = Totals & { siteId: string; code: string; name: string; requests: number };
type Breakdown = { name: string; count: number; value: number };
type OrderRow = {
  _id: string;
  poNumber: string;
  approvedAt: string | null;
  supplier: string;
  requisition: string;
  title: string;
  department: string;
  siteCode: string;
  siteName: string;
  status: string;
  subtotal: number;
  vat: number;
  total: number;
  paid: number;
};
type Report = {
  title: string;
  site: { _id: string; code: string; name: string } | null;
  startDate: string | null;
  endDate: string | null;
  label: string;
  generatedAt: string;
  currency: string;
  departments: string[] | null;
  summary: Totals & { requests: number };
  awaitingApproval: { orders: number; total: number };
  sites: SiteRow[];
  byCategory: Breakdown[];
  byDepartment: Breakdown[];
  bySupplier: Breakdown[];
  byMonth: Breakdown[];
  orders: OrderRow[];
  notConverted: Array<{ currency: string; orders: number; total: number }>;
};

type RangeId = 'month' | 'quarter' | 'year' | 'all' | 'custom';
const RANGES: Array<{ id: RangeId; label: string }> = [
  { id: 'month', label: 'This month' },
  { id: 'quarter', label: 'This quarter' },
  { id: 'year', label: 'This year' },
  { id: 'all', label: 'All dates' },
  { id: 'custom', label: 'Choose dates' }
];
const isRange = (value: string | null): value is RangeId => RANGES.some((r) => r.id === value);

/** Most orders listed on screen; the downloads carry every one. */
const ORDERS_ON_SCREEN = 200;
const TIME_ZONE = 'Africa/Harare';
/** Roles that can open a purchase order's own page. */
const ORDER_PAGE_ROLES = ['admin', 'procurement_officer', 'finance', 'coo'];

const amount = (n: number): string =>
  (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const count = (n: number): string => (Number(n) || 0).toLocaleString('en-US');
const day = (value: string | null): string =>
  value ? new Date(value).toLocaleDateString('en-GB', { timeZone: TIME_ZONE, day: 'numeric', month: 'short', year: 'numeric' }) : '';
const sum = (rows: any[], key: string): number => Math.round(rows.reduce((s, r) => s + (Number(r[key]) || 0), 0) * 100) / 100;

/** The first and last day a range covers, in Zimbabwe time; blank for no limit. */
function datesOf(range: RangeId, from: string, to: string): { from: string; to: string } {
  const today = todayKey();
  if (range === 'all') return { from: '', to: '' };
  if (range === 'custom') return { from, to };
  if (range === 'month') return { from: `${today.slice(0, 7)}-01`, to: today };
  if (range === 'year') return { from: `${today.slice(0, 4)}-01-01`, to: today };
  const quarterStart = Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1;
  return { from: `${today.slice(0, 4)}-${String(quarterStart).padStart(2, '0')}-01`, to: today };
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

const TH = 'px-2 py-2 text-[11px] font-semibold uppercase tracking-wide text-gray-500 whitespace-nowrap';
const TD = 'px-2 py-1.5 text-gray-700 align-top';
const NUM = 'text-right tabular-nums whitespace-nowrap';

function BreakdownCard({ title, first, countLabel, rows, currency }: {
  title: string;
  first: string;
  countLabel: string;
  rows: Breakdown[];
  currency: string;
}) {
  return (
    <ReportCard title={title}>
      {rows.length === 0 ? (
        <p className="text-sm text-gray-400 italic">Nothing in these dates.</p>
      ) : (
        <div className="overflow-x-auto -mx-1">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-gray-200">
                <th className={`${TH} text-left`}>{first}</th>
                <th className={`${TH} text-right`}>{countLabel}</th>
                <th className={`${TH} text-right`}>Expenditure ({currency})</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.name} className="border-b border-gray-100 last:border-0">
                  <td className={TD}>{row.name}</td>
                  <td className={`${TD} ${NUM}`}>{count(row.count)}</td>
                  <td className={`${TD} ${NUM}`}>{amount(row.value)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-gray-300 font-semibold text-gray-900">
                <td className="px-2 py-1.5">Total</td>
                <td className={`px-2 py-1.5 ${NUM}`}>{count(sum(rows, 'count'))}</td>
                <td className={`px-2 py-1.5 ${NUM}`}>{amount(sum(rows, 'value'))}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </ReportCard>
  );
}

/**
 * Expenditure by site: what was spent for one site, or for every site, over a
 * range of dates, to read here or download. The site and dates sit in the
 * address, so the Sites page can link straight to one site's report.
 */
export default function SiteExpenditureSection({ tabs }: { tabs?: React.ReactNode }) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const siteId = searchParams.get('site') || '';
  const requestedRange = searchParams.get('range');
  const range: RangeId = isRange(requestedRange) ? requestedRange : 'year';
  const customFrom = searchParams.get('from') || '';
  const customTo = searchParams.get('to') || '';
  const { from, to } = datesOf(range, customFrom, customTo);
  const datesBackwards = Boolean(from && to && from > to);

  const [siteOptions, setSiteOptions] = useState<any[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState<'' | 'pdf' | 'xlsx'>('');
  const canOpenOrders = ORDER_PAGE_ROLES.includes(user?.role);

  const go = (next: { site?: string; range?: RangeId; from?: string; to?: string }) => {
    const params: Record<string, string> = { tab: 'sites' };
    const site = next.site ?? siteId;
    const nextRange = next.range ?? range;
    if (site) params.site = site;
    if (nextRange !== 'year') params.range = nextRange;
    if (nextRange === 'custom') {
      const f = next.from ?? customFrom;
      const t = next.to ?? customTo;
      if (f) params.from = f;
      if (t) params.to = t;
    }
    setSearchParams(params);
  };

  useEffect(() => {
    sitesAPI
      .options()
      .then((res: any) => setSiteOptions(res.data.data || []))
      .catch(() => setSiteOptions([]));
  }, []);

  const query = useMemo(
    () => ({ ...(siteId ? { siteId } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) }),
    [siteId, from, to]
  );

  useEffect(() => {
    if (datesBackwards) return;
    let cancelled = false;
    setLoading(true);
    sitesAPI
      .expenditure(query)
      .then((res: any) => {
        if (!cancelled) setReport(res.data?.data || null);
      })
      .catch((error: any) => {
        if (!cancelled) {
          setReport(null);
          showToast(error.response?.data?.message || 'The report could not be loaded', 'error');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [query, datesBackwards]);

  // A site no longer in use can still be reported on, so it stays in the list while chosen.
  const options = useMemo(() => {
    const list = siteOptions.map((s: any) => ({ _id: String(s._id), code: s.code, name: s.name }));
    if (report?.site && !list.some((s) => s._id === report.site!._id)) list.push(report.site);
    return list;
  }, [siteOptions, report?.site]);

  const siteTitle = report?.site ? `${report.site.code} · ${report.site.name}` : 'All sites';
  const fileStem = report
    ? `site-expenditure-${report.site ? report.site.code.toLowerCase().replace(/[^a-z0-9]+/g, '-') : 'all-sites'}${
        report.startDate || report.endDate ? `-${report.startDate || 'start'}-to-${report.endDate || 'today'}` : ''
      }`
    : 'site-expenditure';

  const downloadPdf = async () => {
    if (!report) return;
    try {
      setDownloading('pdf');
      const res = await sitesAPI.expenditurePdf(query);
      const disposition = String(res.headers?.['content-disposition'] || '');
      saveBlob(res.data, /filename="([^"]+)"/.exec(disposition)?.[1] || `${fileStem}.pdf`);
    } catch {
      showToast('The PDF could not be made. Please try again.', 'error');
    } finally {
      setDownloading('');
    }
  };

  const downloadExcel = async () => {
    if (!report) return;
    try {
      setDownloading('xlsx');
      const XLSX = await import('xlsx');
      const c = report.currency;
      const book = XLSX.utils.book_new();
      const add = (name: string, rows: unknown[][]) => XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);

      add('Summary', [
        [report.title],
        [siteTitle],
        [report.label],
        [`${report.departments?.length ? `Department: ${report.departments.join(', ')}. ` : ''}Amounts in ${c}.`],
        [],
        ['Measure', 'Value'],
        ['Total expenditure, excl. VAT', report.summary.subtotal],
        ['VAT', report.summary.vat],
        ['Total incl. VAT', report.summary.total],
        ['Paid', report.summary.paid],
        ['Not yet paid', report.summary.outstanding],
        ['Orders approved', report.summary.orders],
        ['Requests raised', report.summary.requests],
        ['Orders still in approval (not counted)', report.awaitingApproval.orders],
        ['Value still in approval, incl. VAT (not counted)', report.awaitingApproval.total],
        ...report.notConverted.map((n) => [`Orders in ${n.currency} left out: no exchange rate`, n.orders])
      ]);
      if (!report.site) {
        add('By site', [
          ['Code', 'Site', 'Requests', 'Orders', `Expenditure (${c})`, 'VAT', 'Total incl. VAT', 'Paid', 'Not yet paid'],
          ...report.sites.map((s) => [s.code, s.name, s.requests, s.orders, s.subtotal, s.vat, s.total, s.paid, s.outstanding])
        ]);
      }
      const breakdown = (name: string, first: string, countLabel: string, rows: Breakdown[]) =>
        add(name, [[first, countLabel, `Expenditure (${c})`], ...rows.map((r) => [r.name, r.count, r.value])]);
      breakdown('By category', 'Category', 'Lines', report.byCategory);
      breakdown('By department', 'Department', 'Orders', report.byDepartment);
      breakdown('By supplier', 'Supplier', 'Orders', report.bySupplier);
      breakdown('By month', 'Month', 'Orders', report.byMonth);
      add('Purchase orders', [
        ['Order', 'Approved', 'Site code', 'Site', 'Supplier', 'Request', 'Title', 'Department', 'Status', `Excl. VAT (${c})`, 'VAT', 'Incl. VAT', 'Paid'],
        ...report.orders.map((o) => [
          o.poNumber, day(o.approvedAt), o.siteCode, o.siteName, o.supplier, o.requisition, o.title, o.department, o.status,
          o.subtotal, o.vat, o.total, o.paid
        ])
      ]);
      XLSX.writeFile(book, `${fileStem}.xlsx`);
    } catch {
      showToast('The Excel file could not be made. Please try again.', 'error');
    } finally {
      setDownloading('');
    }
  };

  const c = report?.currency || '';
  const shownOrders = report ? report.orders.slice(0, ORDERS_ON_SCREEN) : [];

  return (
    <div>
      <ReportsTabRow tabs={tabs}>
        <select
          aria-label="Site"
          value={siteId}
          onChange={(e) => go({ site: e.target.value })}
          className={`${TOOLBAR_SELECT} max-w-[16rem]`}
        >
          <option value="">All sites</option>
          {options.map((s) => (
            <option key={s._id} value={s._id}>{s.code} · {s.name}</option>
          ))}
        </select>
        <select aria-label="Dates" value={range} onChange={(e) => go({ range: e.target.value as RangeId })} className={TOOLBAR_SELECT}>
          {RANGES.map((r) => (
            <option key={r.id} value={r.id}>{r.label}</option>
          ))}
        </select>
        {range === 'custom' && (
          <>
            <input
              type="date"
              aria-label="First date"
              value={customFrom}
              max={customTo || undefined}
              onChange={(e) => go({ from: e.target.value })}
              className={TOOLBAR_SELECT}
            />
            <span className="text-sm text-gray-500">to</span>
            <input
              type="date"
              aria-label="Last date"
              value={customTo}
              min={customFrom || undefined}
              onChange={(e) => go({ to: e.target.value })}
              className={TOOLBAR_SELECT}
              {...(datesBackwards ? { 'aria-invalid': true as const } : {})}
            />
          </>
        )}
        <button type="button" onClick={downloadExcel} disabled={!report || loading || !!downloading} className={`${TOOLBAR_BUTTON} disabled:opacity-50`}>
          {downloading === 'xlsx' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}
          Excel
        </button>
        <button type="button" onClick={downloadPdf} disabled={!report || loading || !!downloading} className={`${TOOLBAR_BUTTON} disabled:opacity-50`}>
          {downloading === 'pdf' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          PDF
        </button>
      </ReportsTabRow>

      {datesBackwards ? (
        <p role="alert" className="text-sm text-red-600">The last date is before the first. Choose the dates again.</p>
      ) : loading ? (
        <div className="flex items-center justify-center min-h-[40vh]">
          <Loader2 className="h-8 w-8 text-primary animate-spin" />
        </div>
      ) : !report ? (
        <div className="bg-white rounded-2xl p-8 shadow-sm border border-gray-100 text-center text-sm text-gray-500">
          The report could not be loaded.
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">{siteTitle}</h2>
            <p className="text-sm text-gray-500">
              {report.label} · Amounts in {c}
              {report.departments?.length ? ` · Department: ${report.departments.join(', ')}` : ''}
            </p>
          </div>

          <StatStrip
            stats={[
              { label: 'Total expenditure, excl. VAT', value: `${c} ${amount(report.summary.subtotal)}` },
              { label: 'VAT', value: `${c} ${amount(report.summary.vat)}` },
              { label: 'Total incl. VAT', value: `${c} ${amount(report.summary.total)}` },
              { label: 'Paid', value: `${c} ${amount(report.summary.paid)}` },
              { label: 'Not yet paid', value: `${c} ${amount(report.summary.outstanding)}` },
              { label: 'Orders approved', value: count(report.summary.orders) },
              { label: 'Requests raised', value: count(report.summary.requests) }
            ]}
          />

          <div className="text-xs text-gray-500 space-y-1">
            <p>
              Expenditure is the value of purchase orders fully approved in these dates. An order counts under the site its
              request was raised for.
            </p>
            {report.awaitingApproval.orders > 0 && (
              <p>
                {count(report.awaitingApproval.orders)} more order{report.awaitingApproval.orders === 1 ? ' is' : 's are'} still
                in approval, worth {c} {amount(report.awaitingApproval.total)} including VAT, and not counted above.
              </p>
            )}
            {report.notConverted.map((n) => (
              <p key={n.currency} className="text-amber-700">
                {count(n.orders)} order{n.orders === 1 ? '' : 's'} in {n.currency}, worth {n.currency} {amount(n.total)},{' '}
                {n.orders === 1 ? 'is' : 'are'} not in these figures: no exchange rate is recorded for {n.currency}.
              </p>
            ))}
          </div>

          {!report.site && (
            <ReportCard title="Expenditure by site">
              {report.sites.length === 0 ? (
                <p className="text-sm text-gray-400 italic">No site had orders or requests in these dates.</p>
              ) : (
                <div className="overflow-x-auto -mx-1">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="border-b border-gray-200">
                        <th className={`${TH} text-left`}>Code</th>
                        <th className={`${TH} text-left`}>Site</th>
                        <th className={`${TH} text-right`}>Requests</th>
                        <th className={`${TH} text-right`}>Orders</th>
                        <th className={`${TH} text-right`}>Expenditure ({c})</th>
                        <th className={`${TH} text-right`}>VAT</th>
                        <th className={`${TH} text-right`}>Total incl. VAT</th>
                        <th className={`${TH} text-right`}>Paid</th>
                        <th className={`${TH} text-right`}>Not yet paid</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.sites.map((s) => (
                        <tr key={s.siteId || 'none'} className="border-b border-gray-100 last:border-0">
                          <td className={`${TD} font-mono text-xs text-gray-500`}>{s.code}</td>
                          <td className={TD}>
                            {s.siteId ? (
                              <button type="button" onClick={() => go({ site: s.siteId })} className="text-primary font-medium hover:underline text-left">
                                {s.name}
                              </button>
                            ) : (
                              s.name
                            )}
                          </td>
                          <td className={`${TD} ${NUM}`}>{count(s.requests)}</td>
                          <td className={`${TD} ${NUM}`}>{count(s.orders)}</td>
                          <td className={`${TD} ${NUM}`}>{amount(s.subtotal)}</td>
                          <td className={`${TD} ${NUM}`}>{amount(s.vat)}</td>
                          <td className={`${TD} ${NUM}`}>{amount(s.total)}</td>
                          <td className={`${TD} ${NUM}`}>{amount(s.paid)}</td>
                          <td className={`${TD} ${NUM}`}>{amount(s.outstanding)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-gray-300 font-semibold text-gray-900">
                        <td className="px-2 py-1.5" colSpan={2}>Total</td>
                        <td className={`px-2 py-1.5 ${NUM}`}>{count(sum(report.sites, 'requests'))}</td>
                        <td className={`px-2 py-1.5 ${NUM}`}>{count(sum(report.sites, 'orders'))}</td>
                        <td className={`px-2 py-1.5 ${NUM}`}>{amount(sum(report.sites, 'subtotal'))}</td>
                        <td className={`px-2 py-1.5 ${NUM}`}>{amount(sum(report.sites, 'vat'))}</td>
                        <td className={`px-2 py-1.5 ${NUM}`}>{amount(sum(report.sites, 'total'))}</td>
                        <td className={`px-2 py-1.5 ${NUM}`}>{amount(sum(report.sites, 'paid'))}</td>
                        <td className={`px-2 py-1.5 ${NUM}`}>{amount(sum(report.sites, 'outstanding'))}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </ReportCard>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <BreakdownCard title="By category" first="Category" countLabel="Lines" rows={report.byCategory} currency={c} />
            <BreakdownCard title="By department" first="Department" countLabel="Orders" rows={report.byDepartment} currency={c} />
            <BreakdownCard title="By supplier" first="Supplier" countLabel="Orders" rows={report.bySupplier} currency={c} />
            <BreakdownCard title="By month" first="Month" countLabel="Orders" rows={report.byMonth} currency={c} />
          </div>

          <ReportCard title="Purchase orders">
            {report.orders.length === 0 ? (
              <p className="text-sm text-gray-400 italic">
                No orders were approved for {report.site ? 'this site' : 'any site'} in these dates.
              </p>
            ) : (
              <div className="overflow-x-auto -mx-1">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-gray-200">
                      <th className={`${TH} text-left`}>Order</th>
                      <th className={`${TH} text-left`}>Approved</th>
                      {!report.site && <th className={`${TH} text-left`}>Site</th>}
                      <th className={`${TH} text-left`}>Supplier</th>
                      <th className={`${TH} text-left`}>Request</th>
                      <th className={`${TH} text-left`}>Department</th>
                      <th className={`${TH} text-left`}>Status</th>
                      <th className={`${TH} text-right`}>Excl. VAT</th>
                      <th className={`${TH} text-right`}>VAT</th>
                      <th className={`${TH} text-right`}>Incl. VAT</th>
                      <th className={`${TH} text-right`}>Paid</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownOrders.map((o) => (
                      <tr key={o._id} className="border-b border-gray-100 last:border-0">
                        <td className={`${TD} whitespace-nowrap`}>
                          {canOpenOrders ? (
                            <Link to={`/app/purchase-orders/${o._id}`} className="text-primary font-medium hover:underline">{o.poNumber}</Link>
                          ) : (
                            o.poNumber
                          )}
                        </td>
                        <td className={`${TD} whitespace-nowrap`}>{day(o.approvedAt)}</td>
                        {!report.site && <td className={TD} title={o.siteName}>{o.siteCode || o.siteName}</td>}
                        <td className={TD}>{o.supplier}</td>
                        <td className={TD}>
                          {o.requisition}
                          {o.title && <span className="block text-xs text-gray-500">{o.title}</span>}
                        </td>
                        <td className={TD}>{o.department}</td>
                        <td className={`${TD} capitalize whitespace-nowrap`}>{o.status}</td>
                        <td className={`${TD} ${NUM}`}>{amount(o.subtotal)}</td>
                        <td className={`${TD} ${NUM}`}>{amount(o.vat)}</td>
                        <td className={`${TD} ${NUM}`}>{amount(o.total)}</td>
                        <td className={`${TD} ${NUM}`}>{amount(o.paid)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-gray-300 font-semibold text-gray-900">
                      <td className="px-2 py-1.5" colSpan={report.site ? 6 : 7}>
                        Total, {count(report.orders.length)} order{report.orders.length === 1 ? '' : 's'}
                      </td>
                      <td className={`px-2 py-1.5 ${NUM}`}>{amount(report.summary.subtotal)}</td>
                      <td className={`px-2 py-1.5 ${NUM}`}>{amount(report.summary.vat)}</td>
                      <td className={`px-2 py-1.5 ${NUM}`}>{amount(report.summary.total)}</td>
                      <td className={`px-2 py-1.5 ${NUM}`}>{amount(report.summary.paid)}</td>
                    </tr>
                  </tfoot>
                </table>
                {report.orders.length > ORDERS_ON_SCREEN && (
                  <p className="text-xs text-gray-400 mt-2">
                    The newest {ORDERS_ON_SCREEN} of {count(report.orders.length)} orders are listed; the totals cover them all, and the
                    Excel and PDF downloads list every one.
                  </p>
                )}
              </div>
            )}
          </ReportCard>
        </div>
      )}
    </div>
  );
}
