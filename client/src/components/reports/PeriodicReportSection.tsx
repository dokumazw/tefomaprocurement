import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, ChevronLeft, ChevronRight, Download, FileSpreadsheet, Link2, Loader2 } from 'lucide-react';
import api from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../Toast';
import { ReportCard, ReportsTabRow, TOOLBAR_BUTTON } from './ReportParts';
import ReportTable from './ReportTable';
import { formatReportCell, reportLocalDate, shiftReportDate, REPORT_TIME_ZONE } from '../../lib/reportFormat';
import { downloadReportExcel, saveBlob, scopeText, type ReportDocument } from '../../lib/reportExport';

type Period = 'daily' | 'weekly' | 'monthly';

const PERIODS: Array<{ id: Period; label: string; dateLabel: string }> = [
  { id: 'daily', label: 'Daily', dateLabel: 'Day' },
  { id: 'weekly', label: 'Weekly', dateLabel: 'Week (pick any day in it)' },
  { id: 'monthly', label: 'Monthly', dateLabel: 'Month' }
];

const FIELD_LABEL = 'block text-[11px] uppercase tracking-wide text-gray-400 mb-1';

function isPeriod(value: string | null): value is Period {
  return value === 'daily' || value === 'weekly' || value === 'monthly';
}

/**
 * The daily, weekly or monthly pack: every report in one document, exactly as
 * it is emailed. Part of the report library; the email's link opens it here.
 */
export default function PeriodicReportSection({ tabs, onBack }: { tabs?: React.ReactNode; onBack: () => void }) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedPeriod = searchParams.get('period');
  const period: Period = isPeriod(requestedPeriod) ? requestedPeriod : 'daily';
  const date = searchParams.get('date') || '';
  const [report, setReport] = useState<ReportDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState<'' | 'pdf' | 'xlsx'>('');
  const today = reportLocalDate();

  const go = (next: { period?: Period; date?: string }) => {
    const params: Record<string, string> = { tab: 'periodic', report: 'pack', period: next.period || period };
    const d = next.date ?? date;
    if (d) params.date = d;
    setSearchParams(params);
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .get('/reports/periodic', { params: { period, ...(date ? { date } : {}) } })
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
  }, [period, date]);

  // With no date in the address the API picks the last complete period.
  const shownDate = date || report?.startDate || '';
  const nextDate = shownDate ? shiftReportDate(shownDate, period, 1) : '';
  const nextDisabled = !shownDate || nextDate > today;

  const downloadPdf = async () => {
    if (!report) return;
    try {
      setDownloading('pdf');
      const res = await api.get('/reports/periodic/pdf', { params: { period, date: report.startDate }, responseType: 'blob' });
      const name = /filename="([^"]+)"/.exec(String(res.headers?.['content-disposition'] || ''))?.[1] || `procurement-report-${period}-${report.startDate}.pdf`;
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
      await downloadReportExcel(report, `procurement-report-${period}-${report.startDate}.xlsx`);
    } catch {
      showToast('The Excel file could not be made. Please try again.', 'error');
    } finally {
      setDownloading('');
    }
  };

  // Copies the period on screen, so the link keeps showing it after the next one is out.
  const copyLink = async () => {
    try {
      const params = new URLSearchParams({ tab: 'periodic', report: 'pack', period, ...(shownDate ? { date: shownDate } : {}) });
      await navigator.clipboard.writeText(`${window.location.origin}${window.location.pathname}?${params}`);
      showToast('Link copied. It opens this report.', 'success');
    } catch {
      showToast('The link could not be copied', 'error');
    }
  };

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
        <h2 className="text-xl font-bold text-gray-900 mt-1">Daily, weekly or monthly pack</h2>
        <p className="text-sm text-gray-500">Every report in one document, exactly as it is emailed.</p>
      </div>

      {/* The filter bar: which pack, and for which day, week or month. */}
      <section className="bg-white rounded-2xl shadow-sm border border-gray-100 px-4 py-3 mb-4 flex flex-wrap items-end gap-3">
        <div>
          <span className={FIELD_LABEL}>Report</span>
          <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5" role="group" aria-label="Report period">
            {PERIODS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => go({ period: p.id, date: '' })}
                className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors ${period === p.id ? 'bg-primary text-white' : 'text-gray-600 hover:text-gray-900'}`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className={FIELD_LABEL}>{PERIODS.find((p) => p.id === period)!.dateLabel}</span>
          <div className="inline-flex items-center gap-1">
            <button type="button" aria-label="Previous" disabled={!shownDate} onClick={() => go({ date: shiftReportDate(shownDate, period, -1) })} className={`${TOOLBAR_BUTTON} px-2 disabled:opacity-40`}>
              <ChevronLeft className="h-4 w-4" />
            </button>
            {period === 'monthly' ? (
              <input type="month" aria-label="Month" value={shownDate.slice(0, 7)} max={today.slice(0, 7)} onChange={(e) => e.target.value && go({ date: `${e.target.value}-01` })} className="px-2 py-[7px] text-sm border border-gray-200 rounded-lg bg-white" />
            ) : (
              <input type="date" aria-label={period === 'weekly' ? 'A day in the week' : 'Day'} value={shownDate} max={today} onChange={(e) => e.target.value && go({ date: e.target.value })} className="px-2 py-[7px] text-sm border border-gray-200 rounded-lg bg-white" />
            )}
            <button type="button" aria-label="Next" disabled={nextDisabled} onClick={() => go({ date: nextDate })} className={`${TOOLBAR_BUTTON} px-2 disabled:opacity-40`}>
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      {loading ? (
        <div className="flex items-center justify-center min-h-[40vh]"><Loader2 className="h-8 w-8 text-primary animate-spin" /></div>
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
                  <dd className="mt-1 text-lg font-semibold text-gray-900 tabular-nums whitespace-nowrap">{formatReportCell(s.value, s.format, report.organisation.currency)}</dd>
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
                  <ReportTable section={section} currency={report.organisation.currency} user={user} />
                </ReportCard>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
