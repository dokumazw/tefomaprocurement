import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Download, FileSpreadsheet, Loader2 } from 'lucide-react';
import api from '../../lib/api';
import { useToast } from '../Toast';
import { ReportCard, ReportsTabRow, TOOLBAR_BUTTON } from './ReportParts';
import { formatReportCell, reportLocalDate, shiftReportDate, REPORT_TIME_ZONE, type ReportColumnFormat } from '../../lib/reportFormat';

type Period = 'daily' | 'weekly' | 'monthly';
type Column = { key: string; label: string; format?: ReportColumnFormat };
type Section = {
  id: string;
  title: string;
  description?: string;
  columns: Column[];
  rows: Record<string, unknown>[];
  totals?: Record<string, unknown>;
  empty: string;
  shownOf?: number;
};
type Report = {
  period: Period;
  title: string;
  label: string;
  startDate: string;
  endDate: string;
  generatedAt: string;
  organisation: { name: string; legalName: string; currency: string };
  scope: { kind: 'organisation' | 'department'; departments?: string[] };
  summary: Array<{ key: string; label: string; value: number; format: ReportColumnFormat }>;
  groups: Array<{ id: string; title: string; sections: Section[] }>;
};

const PERIODS: Array<{ id: Period; label: string }> = [
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' }
];
const RIGHT = new Set(['money', 'number', 'percent', 'duration']);

function isPeriod(value: string | null): value is Period {
  return value === 'daily' || value === 'weekly' || value === 'monthly';
}

function scopeText(report: Report): string {
  return report.scope.kind === 'department' ? `Department: ${(report.scope.departments || []).join(', ')}` : 'Whole organisation';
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

function SectionTable({ section, currency }: { section: Section; currency: string }) {
  if (!section.rows.length) return <p className="text-sm text-gray-400 italic">{section.empty}</p>;
  return (
    <div className="overflow-x-auto -mx-1">
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="border-b border-gray-200">
            {section.columns.map((c) => (
              <th
                key={c.key}
                className={`px-2 py-2 text-[11px] font-semibold uppercase tracking-wide text-gray-500 whitespace-nowrap ${
                  c.format && RIGHT.has(c.format) ? 'text-right' : 'text-left'
                }`}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {section.rows.map((row, i) => (
            <tr key={i} className="border-b border-gray-100 last:border-0">
              {section.columns.map((c) => (
                <td
                  key={c.key}
                  className={`px-2 py-1.5 text-gray-700 align-top ${c.format && RIGHT.has(c.format) ? 'text-right tabular-nums whitespace-nowrap' : ''}`}
                >
                  {formatReportCell(row[c.key], c.format, currency)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {section.totals && (
          <tfoot>
            <tr className="border-t-2 border-gray-300">
              {section.columns.map((c) => (
                <td
                  key={c.key}
                  className={`px-2 py-1.5 font-semibold text-gray-900 ${c.format && RIGHT.has(c.format) ? 'text-right tabular-nums whitespace-nowrap' : ''}`}
                >
                  {formatReportCell(section.totals![c.key], c.format, currency)}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
      {section.shownOf && (
        <p className="text-xs text-gray-400 mt-2">
          The first {section.rows.length} of {section.shownOf} are shown. The Excel download has the same rows.
        </p>
      )}
    </div>
  );
}

/**
 * The daily, weekly and monthly procurement reports: the same content as the
 * PDF and the scheduled email. The period and date sit in the address, so the
 * email's link opens the report it was about.
 */
export default function PeriodicReportSection({ tabs }: { tabs?: React.ReactNode }) {
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedPeriod = searchParams.get('period');
  const period: Period = isPeriod(requestedPeriod) ? requestedPeriod : 'daily';
  const date = searchParams.get('date') || '';
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState<'' | 'pdf' | 'xlsx'>('');
  const today = reportLocalDate();

  const go = (next: { period?: Period; date?: string }) => {
    const params: Record<string, string> = { tab: 'periodic', period: next.period || period };
    const d = next.date ?? date;
    if (d) params.date = d;
    setSearchParams(params);
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .get('/reports/periodic', { params: { period, ...(date ? { date } : {}) } })
      .then((res) => {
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
  }, [period, date]);

  // With no date in the address the API picks the last complete period;
  // the controls then show the date it picked.
  const shownDate = date || report?.startDate || '';
  const nextDate = shownDate ? shiftReportDate(shownDate, period, 1) : '';
  const nextDisabled = !shownDate || nextDate > today;

  const downloadPdf = async () => {
    if (!report) return;
    try {
      setDownloading('pdf');
      const res = await api.get('/reports/periodic/pdf', { params: { period, date: report.startDate }, responseType: 'blob' });
      const disposition = String(res.headers?.['content-disposition'] || '');
      const name = /filename="([^"]+)"/.exec(disposition)?.[1] || `procurement-report-${period}-${report.startDate}.pdf`;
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
      const XLSX = await import('xlsx');
      const book = XLSX.utils.book_new();
      const currency = report.organisation.currency;
      const summary = [
        [report.title],
        [report.label],
        [`${scopeText(report)}. Amounts in ${currency}.`],
        [],
        ['Measure', 'Value'],
        ...report.summary.map((s) => [s.label, s.format === 'money' ? s.value : formatReportCell(s.value, s.format, currency)])
      ];
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(summary), 'Summary');
      const used = new Set<string>(['Summary']);
      for (const group of report.groups) {
        for (const section of group.sections) {
          const cellOf = (row: Record<string, unknown>, c: Column) =>
            c.format === 'money' || c.format === 'number' || c.format === 'percent'
              ? row[c.key] ?? ''
              : formatReportCell(row[c.key], c.format, currency);
          const aoa: unknown[][] = [
            [section.title],
            ...(section.description ? [[section.description]] : []),
            [],
            section.columns.map((c) => (c.format === 'money' && !c.label.includes(`(${currency})`) ? `${c.label} (${currency})` : c.label)),
            ...section.rows.map((row) => section.columns.map((c) => cellOf(row, c))),
            ...(section.totals ? [section.columns.map((c) => cellOf(section.totals!, c))] : []),
            ...(section.rows.length ? [] : [[section.empty]])
          ];
          let name = section.title.replace(/[\\/?*[\]:]/g, '').slice(0, 31);
          for (let n = 2; used.has(name); n++) name = `${section.title.slice(0, 28)} ${n}`;
          used.add(name);
          XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(aoa), name);
        }
      }
      XLSX.writeFile(book, `procurement-report-${period}-${report.startDate}.xlsx`);
    } catch {
      showToast('The Excel file could not be made. Please try again.', 'error');
    } finally {
      setDownloading('');
    }
  };

  const made = report
    ? new Date(report.generatedAt).toLocaleString('en-GB', { timeZone: REPORT_TIME_ZONE, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : '';

  return (
    <div>
      <ReportsTabRow tabs={tabs}>
        <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5" role="group" aria-label="Report period">
          {PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => go({ period: p.id, date: '' })}
              className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors ${
                period === p.id ? 'bg-primary text-white' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            aria-label="Previous"
            disabled={!shownDate}
            onClick={() => go({ date: shiftReportDate(shownDate, period, -1) })}
            className={`${TOOLBAR_BUTTON} px-2 disabled:opacity-40`}
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          {period === 'monthly' ? (
            <input
              type="month"
              aria-label="Month"
              value={shownDate.slice(0, 7)}
              max={today.slice(0, 7)}
              onChange={(e) => e.target.value && go({ date: `${e.target.value}-01` })}
              className="px-2 py-[7px] text-sm border border-gray-200 rounded-lg bg-white"
            />
          ) : (
            <input
              type="date"
              aria-label={period === 'weekly' ? 'A day in the week' : 'Day'}
              value={shownDate}
              max={today}
              onChange={(e) => e.target.value && go({ date: e.target.value })}
              className="px-2 py-[7px] text-sm border border-gray-200 rounded-lg bg-white"
            />
          )}
          <button
            type="button"
            aria-label="Next"
            disabled={nextDisabled}
            onClick={() => go({ date: nextDate })}
            className={`${TOOLBAR_BUTTON} px-2 disabled:opacity-40`}
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
        <button type="button" onClick={downloadPdf} disabled={!report || !!downloading} className={`${TOOLBAR_BUTTON} disabled:opacity-50`}>
          {downloading === 'pdf' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          PDF
        </button>
        <button type="button" onClick={downloadExcel} disabled={!report || !!downloading} className={`${TOOLBAR_BUTTON} disabled:opacity-50`}>
          {downloading === 'xlsx' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}
          Excel
        </button>
      </ReportsTabRow>

      {loading ? (
        <div className="flex items-center justify-center min-h-[40vh]">
          <Loader2 className="h-8 w-8 text-primary animate-spin" />
        </div>
      ) : !report ? (
        <div className="bg-white rounded-2xl p-8 shadow-sm border border-gray-100 text-center text-sm text-gray-500">No report to show.</div>
      ) : (
        <div className="space-y-5">
          <section className="bg-white rounded-2xl shadow-sm border border-gray-100 px-5 py-4">
            <h2 className="text-lg font-bold text-gray-900">{report.title}</h2>
            <p className="text-sm text-gray-700 mt-0.5">{report.label}</p>
            <p className="text-xs text-gray-400 mt-1">
              {scopeText(report)} · Made {made} · Amounts in {report.organisation.currency}. The Head of Procurement, procurement officers and department heads also receive it by email.
            </p>
            <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mt-4">
              {report.summary.map((s) => (
                <div key={s.key} className="rounded-xl border border-gray-100 bg-gray-50/60 px-3 py-2.5 min-w-0">
                  <dt className="text-[11px] uppercase tracking-wide text-gray-400 leading-snug">{s.label}</dt>
                  <dd className="mt-1 text-lg font-semibold text-gray-900 tabular-nums whitespace-nowrap">
                    {formatReportCell(s.value, s.format, report.organisation.currency)}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          {report.groups.map((group) => (
            <div key={group.id} className="space-y-3">
              <h2 className="text-base font-bold text-gray-900 pt-2">{group.title}</h2>
              {group.sections.map((section) => (
                <ReportCard key={section.id} title={section.title}>
                  {section.description && <p className="text-xs text-gray-500 -mt-1 mb-2">{section.description}</p>}
                  <SectionTable section={section} currency={report.organisation.currency} />
                </ReportCard>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
