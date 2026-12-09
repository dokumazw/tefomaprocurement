import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, ClipboardList, Download, FileSpreadsheet, Link2, Loader2, Search, Star, Truck, Wallet, PackageSearch, Receipt, Layers, X } from 'lucide-react';
import api from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../Toast';
import { ReportCard, ReportsTabRow, TOOLBAR_BUTTON } from './ReportParts';
import ReportTable from './ReportTable';
import PeriodicReportSection from './PeriodicReportSection';
import { formatReportCell, reportLocalDate, REPORT_TIME_ZONE } from '../../lib/reportFormat';
import { PERIOD_PRESETS, isPreset, presetRange, type PeriodPreset } from '../../lib/reportPeriods';
import { downloadReportExcel, saveBlob, scopeText, type ReportDocument } from '../../lib/reportExport';

type FilterKey = 'department' | 'site' | 'supplier' | 'category';
type CatalogueReport = {
  id: string;
  group: string;
  title: string;
  description: string;
  filters: FilterKey[];
  showBy?: { label: string; default: string; options: Array<{ value: string; label: string }> };
  asAtNow?: boolean;
};
type Catalogue = { groups: Array<{ id: string; title: string }>; reports: CatalogueReport[] };
type Options = Record<'departments' | 'sites' | 'suppliers' | 'categories', Array<{ value: string; label: string }>>;

const FILTERS: Array<{ key: FilterKey; label: string; options: keyof Options; all: string }> = [
  { key: 'department', label: 'Department', options: 'departments', all: 'All departments' },
  { key: 'site', label: 'Site', options: 'sites', all: 'All sites' },
  { key: 'supplier', label: 'Supplier', options: 'suppliers', all: 'All suppliers' },
  { key: 'category', label: 'Category', options: 'categories', all: 'All categories' }
];
const GROUP_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  requests: ClipboardList,
  spend: Wallet,
  deliveries: Truck,
  payments: Receipt,
  suppliers: PackageSearch,
  packs: Layers
};
const STARRED_KEY = 'procureline:starred-reports';
const RECENT_KEY = 'procureline:recent-reports';

function readList(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function writeList(key: string, list: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    /* a private window: favourites last for this visit only */
  }
}

const SELECT = 'px-2.5 py-[7px] text-sm border border-gray-200 rounded-lg bg-white max-w-[15rem]';

/**
 * The report library: every procurement report by name, as the procurement
 * department listed them. Pick one, set its period and filters, and read it,
 * print it or take it to Excel. The address holds the report and its filters,
 * so a link or bookmark opens the same report again.
 */
export default function ReportLibrary({ tabs }: { tabs?: React.ReactNode }) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [params, setParams] = useSearchParams();
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [failed, setFailed] = useState(false);

  // Old links (from the first emails) name only a period and a date: they meant the pack.
  const legacyPack = !params.get('report') && ['daily', 'weekly', 'monthly'].includes(params.get('period') || '');
  const reportId = legacyPack ? 'pack' : params.get('report') || '';

  useEffect(() => {
    api
      .get('/reports/catalogue')
      .then((res) => setCatalogue(res.data?.data || null))
      .catch(() => setFailed(true));
  }, []);

  const open = (id: string) => {
    const recent = [id, ...readList(RECENT_KEY).filter((x) => x !== id)].slice(0, 4);
    writeList(RECENT_KEY, recent);
    setParams(id === 'pack' ? { tab: 'periodic', report: 'pack', period: 'daily' } : { tab: 'periodic', report: id });
  };
  const back = () => setParams({ tab: 'periodic' });

  if (reportId === 'pack') return <PeriodicReportSection tabs={tabs} onBack={back} />;
  if (failed) {
    return (
      <div>
        <ReportsTabRow tabs={tabs} />
        <div className="bg-white rounded-2xl p-8 shadow-sm border border-gray-100 text-center text-sm text-gray-500">The reports could not be loaded.</div>
      </div>
    );
  }
  if (!catalogue) {
    return (
      <div>
        <ReportsTabRow tabs={tabs} />
        <div className="flex items-center justify-center min-h-[40vh]"><Loader2 className="h-8 w-8 text-primary animate-spin" /></div>
      </div>
    );
  }
  const def = catalogue.reports.find((r) => r.id === reportId);
  if (reportId && def) return <ReportRunner key={def.id} def={def} tabs={tabs} onBack={back} user={user} showToast={showToast} />;
  return <CatalogueView catalogue={catalogue} tabs={tabs} onOpen={open} />;
}

function CatalogueView({ catalogue, tabs, onOpen }: { catalogue: Catalogue; tabs?: React.ReactNode; onOpen: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<string>('all');
  const [starred, setStarred] = useState<string[]>(() => readList(STARRED_KEY));
  const recent = readList(RECENT_KEY).filter((id) => catalogue.reports.some((r) => r.id === id));

  const toggleStar = (id: string) => {
    const next = starred.includes(id) ? starred.filter((x) => x !== id) : [...starred, id];
    setStarred(next);
    writeList(STARRED_KEY, next);
  };

  const q = query.trim().toLowerCase();
  const visible = catalogue.reports.filter(
    (r) =>
      (group === 'all' || (group === 'starred' ? starred.includes(r.id) : r.group === group)) &&
      (!q || `${r.title} ${r.description}`.toLowerCase().includes(q))
  );
  const groups = catalogue.groups.filter((g) => catalogue.reports.some((r) => r.group === g.id));

  return (
    <div>
      <ReportsTabRow tabs={tabs}>
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a report"
            className="w-full pl-9 pr-3 py-[7px] text-sm border border-gray-200 rounded-lg bg-white"
          />
        </div>
      </ReportsTabRow>

      <div className="flex flex-wrap gap-2 mb-4" role="tablist" aria-label="Report groups">
        {[{ id: 'all', title: 'All reports' }, ...groups, { id: 'starred', title: `Starred${starred.length ? ` (${starred.length})` : ''}` }].map((g) => (
          <button
            key={g.id}
            type="button"
            onClick={() => setGroup(g.id)}
            className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${
              group === g.id ? 'bg-primary text-white border-primary' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
            }`}
          >
            {g.title}
          </button>
        ))}
      </div>

      {recent.length > 0 && group === 'all' && !q && (
        <div className="flex flex-wrap items-center gap-2 mb-4 text-sm">
          <span className="text-gray-400">Recently opened:</span>
          {recent.map((id) => (
            <button key={id} type="button" onClick={() => onOpen(id)} className="text-primary hover:underline">
              {catalogue.reports.find((r) => r.id === id)?.title}
            </button>
          ))}
        </div>
      )}

      {visible.length === 0 ? (
        <div className="bg-white rounded-2xl p-8 shadow-sm border border-gray-100 text-center text-sm text-gray-500">
          {group === 'starred' ? 'Star a report to keep it here.' : 'No report matches your search.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {visible.map((r) => {
            const Icon = GROUP_ICONS[r.group] || ClipboardList;
            const isStarred = starred.includes(r.id);
            return (
              <div key={r.id} className="group relative bg-white rounded-2xl border border-gray-100 shadow-sm hover:shadow-md hover:border-primary/30 transition">
                <button type="button" onClick={() => onOpen(r.id)} className="w-full text-left p-4 pr-11">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 h-9 w-9 shrink-0 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
                      <Icon className="h-[18px] w-[18px]" />
                    </span>
                    <div className="min-w-0">
                      <p className="font-semibold text-gray-900 leading-snug">{r.title}</p>
                      <p className="text-sm text-gray-500 mt-1 leading-snug">{r.description}</p>
                      <p className="text-xs text-gray-400 mt-2">
                        {r.id === 'pack' ? 'Daily, weekly or monthly' : r.asAtNow ? 'As it stands now' : 'Any period'}
                        {r.filters.length ? ` · Filter by ${r.filters.join(', ')}` : ''}
                      </p>
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => toggleStar(r.id)}
                  aria-label={isStarred ? 'Remove from starred' : 'Star this report'}
                  className={`absolute top-3 right-3 p-1.5 rounded-lg hover:bg-gray-100 ${isStarred ? 'text-amber-500' : 'text-gray-300 hover:text-gray-500'}`}
                >
                  <Star className="h-4 w-4" fill={isStarred ? 'currentColor' : 'none'} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ReportRunner({
  def,
  tabs,
  onBack,
  user,
  showToast
}: {
  def: CatalogueReport;
  tabs?: React.ReactNode;
  onBack: () => void;
  user: any;
  showToast: (message: string, kind?: any) => void;
}) {
  const [params, setParams] = useSearchParams();
  const [options, setOptions] = useState<Options | null>(null);
  const [report, setReport] = useState<ReportDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState<'' | 'pdf' | 'xlsx'>('');
  const today = reportLocalDate();

  const range: PeriodPreset = isPreset(params.get('range')) ? (params.get('range') as PeriodPreset) : 'this-month';
  const dates = range === 'custom'
    ? { from: params.get('from') || presetRange('this-month', today).from, to: params.get('to') || today }
    : presetRange(range, today);
  const filterValues = Object.fromEntries(def.filters.map((k) => [k, params.get(k) || ''])) as Record<FilterKey, string>;
  const showBy = def.showBy ? params.get('showBy') || def.showBy.default : '';

  const query = useMemo(() => {
    const q: Record<string, string> = { report: def.id, from: dates.from, to: dates.to };
    for (const k of def.filters) if (filterValues[k]) q[k] = filterValues[k];
    if (showBy) q.showBy = showBy;
    return q;
  }, [def.id, dates.from, dates.to, JSON.stringify(filterValues), showBy]);

  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next);
  };

  useEffect(() => {
    if (!def.filters.length) return;
    api.get('/reports/options').then((res) => setOptions(res.data?.data || null)).catch(() => setOptions(null));
  }, [def.id]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .get('/reports/run', { params: query })
      .then((res) => !cancelled && setReport(res.data?.data || null))
      .catch((error: any) => {
        if (!cancelled) {
          setReport(null);
          showToast(error.response?.data?.message || 'The report could not be loaded', 'error');
        }
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [JSON.stringify(query)]);

  const fileBase = `${def.id}-${dates.from}${dates.to !== dates.from ? `-to-${dates.to}` : ''}`;
  const downloadPdf = async () => {
    try {
      setDownloading('pdf');
      const res = await api.get('/reports/run/pdf', { params: query, responseType: 'blob' });
      const name = /filename="([^"]+)"/.exec(String(res.headers?.['content-disposition'] || ''))?.[1] || `${fileBase}.pdf`;
      saveBlob(res.data, name);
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
      await downloadReportExcel(report, `${fileBase}.xlsx`);
    } catch {
      showToast('The Excel file could not be made. Please try again.', 'error');
    } finally {
      setDownloading('');
    }
  };
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast('Link copied. It opens this report with these filters.', 'success');
    } catch {
      showToast('The link could not be copied', 'error');
    }
  };

  const activeFilters = def.filters.filter((k) => filterValues[k]);
  const made = report
    ? new Date(report.generatedAt).toLocaleString('en-GB', { timeZone: REPORT_TIME_ZONE, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : '';

  return (
    <div>
      <ReportsTabRow tabs={tabs}>
        <button type="button" onClick={downloadPdf} disabled={!report || !!downloading} className={`${TOOLBAR_BUTTON} disabled:opacity-50`}>
          {downloading === 'pdf' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          PDF
        </button>
        <button type="button" onClick={downloadExcel} disabled={!report || !!downloading} className={`${TOOLBAR_BUTTON} disabled:opacity-50`}>
          {downloading === 'xlsx' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}
          Excel
        </button>
        <button type="button" onClick={copyLink} className={TOOLBAR_BUTTON}>
          <Link2 className="h-4 w-4" />
          Copy link
        </button>
      </ReportsTabRow>

      <div className="mb-3">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" /> All reports
        </button>
        <h2 className="text-xl font-bold text-gray-900 mt-1">{def.title}</h2>
        <p className="text-sm text-gray-500">{def.description}</p>
      </div>

      {/* The filter bar: only what this report can be filtered by. */}
      <section className="bg-white rounded-2xl shadow-sm border border-gray-100 px-4 py-3 mb-4 flex flex-wrap items-end gap-3">
        {def.asAtNow ? (
          <div>
            <p className="text-[11px] uppercase tracking-wide text-gray-400 mb-1">Period</p>
            <p className="text-sm text-gray-700 py-[7px]">As it stands now</p>
          </div>
        ) : (
          <>
            <label className="block">
              <span className="block text-[11px] uppercase tracking-wide text-gray-400 mb-1">Period</span>
              <select value={range} onChange={(e) => set(e.target.value === 'custom' ? { range: 'custom', from: dates.from, to: dates.to } : { range: e.target.value, from: '', to: '' })} className={SELECT}>
                {PERIOD_PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
            </label>
            {range === 'custom' && (
              <>
                <label className="block">
                  <span className="block text-[11px] uppercase tracking-wide text-gray-400 mb-1">From</span>
                  <input type="date" value={dates.from} max={dates.to} onChange={(e) => e.target.value && set({ from: e.target.value })} className={SELECT} />
                </label>
                <label className="block">
                  <span className="block text-[11px] uppercase tracking-wide text-gray-400 mb-1">To</span>
                  <input type="date" value={dates.to} min={dates.from} max={today} onChange={(e) => e.target.value && set({ to: e.target.value })} className={SELECT} />
                </label>
              </>
            )}
          </>
        )}
        {FILTERS.filter((f) => def.filters.includes(f.key)).map((f) => (
          <label key={f.key} className="block">
            <span className="block text-[11px] uppercase tracking-wide text-gray-400 mb-1">{f.label}</span>
            <select value={filterValues[f.key]} onChange={(e) => set({ [f.key]: e.target.value })} className={SELECT} disabled={!options}>
              <option value="">{f.all}</option>
              {(options?.[f.options] || []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
        ))}
        {def.showBy && (
          <label className="block">
            <span className="block text-[11px] uppercase tracking-wide text-gray-400 mb-1">{def.showBy.label}</span>
            <select value={showBy} onChange={(e) => set({ showBy: e.target.value === def.showBy!.default ? '' : e.target.value })} className={SELECT}>
              {def.showBy.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
        )}
        {activeFilters.length > 0 && (
          <button type="button" onClick={() => set(Object.fromEntries(activeFilters.map((k) => [k, ''])))} className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-900 py-[7px]">
            <X className="h-3.5 w-3.5" /> Clear filters
          </button>
        )}
      </section>

      {loading ? (
        <div className="flex items-center justify-center min-h-[30vh]"><Loader2 className="h-8 w-8 text-primary animate-spin" /></div>
      ) : !report ? (
        <div className="bg-white rounded-2xl p-8 shadow-sm border border-gray-100 text-center text-sm text-gray-500">No report to show.</div>
      ) : (
        <div className="space-y-4">
          <section className="bg-white rounded-2xl shadow-sm border border-gray-100 px-5 py-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-base font-semibold text-gray-900">{report.label}</p>
              <p className="text-xs text-gray-400">{scopeText(report)} · Made {made} · Amounts in {report.organisation.currency}</p>
            </div>
            {report.summary.length > 0 && (
              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-3">
                {report.summary.map((s) => (
                  <div key={s.key} className="rounded-xl border border-gray-100 bg-gray-50/60 px-3 py-2.5 min-w-0">
                    <dt className="text-[11px] uppercase tracking-wide text-gray-400 leading-snug">{s.label}</dt>
                    <dd className="mt-1 text-lg font-semibold text-gray-900 tabular-nums whitespace-nowrap">{formatReportCell(s.value, s.format, report.organisation.currency)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
          {report.groups.flatMap((g) => g.sections).map((section) => (
            <ReportCard key={section.id} title={section.title}>
              {section.description && <p className="text-xs text-gray-500 -mt-1 mb-2">{section.description}</p>}
              <ReportTable section={section} currency={report.organisation.currency} user={user} />
            </ReportCard>
          ))}
        </div>
      )}
    </div>
  );
}
