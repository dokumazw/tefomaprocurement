/**
 * Formats a value in a daily, weekly or monthly report the way the PDF and
 * email do (api/src/services/periodicReport.service.ts, formatCell), so the
 * screen, the download and the email read the same.
 */
export type ReportColumnFormat = 'text' | 'number' | 'money' | 'duration' | 'date' | 'datetime' | 'percent';

export const REPORT_TIME_ZONE = 'Africa/Harare';

export function formatDuration(hours: number): string {
  if (hours * 60 < 1) return 'under a minute';
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  if (hours < 48) return `${Math.round(hours * 10) / 10} hours`;
  return `${Math.round((hours / 24) * 10) / 10} days`;
}

export function formatReportCell(value: unknown, format: ReportColumnFormat | undefined, currency: string): string {
  if (value === null || value === undefined || value === '') return '';
  switch (format) {
    case 'money': {
      const n = Number(value) || 0;
      return `${n < 0 ? '-' : ''}${currency} ${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
    case 'number':
      return Number(value).toLocaleString('en-US', { maximumFractionDigits: 1 });
    case 'percent':
      return `${Number(value).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`;
    case 'duration':
      return formatDuration(Number(value));
    case 'date':
      return new Date(value as string).toLocaleDateString('en-GB', { timeZone: REPORT_TIME_ZONE, day: 'numeric', month: 'short', year: 'numeric' });
    case 'datetime':
      return new Date(value as string).toLocaleString('en-GB', {
        timeZone: REPORT_TIME_ZONE, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
      });
    default:
      return String(value);
  }
}

/** The local date (UTC+2) of an instant, as YYYY-MM-DD. */
export function reportLocalDate(at: Date = new Date()): string {
  return new Date(at.getTime() + 2 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** Move a date by one day, week or month, for the previous and next buttons. */
export function shiftReportDate(date: string, period: 'daily' | 'weekly' | 'monthly', step: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (period === 'monthly') return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + step, 1)).toISOString().slice(0, 10);
  return new Date(d.getTime() + step * (period === 'weekly' ? 7 : 1) * 86_400_000).toISOString().slice(0, 10);
}
