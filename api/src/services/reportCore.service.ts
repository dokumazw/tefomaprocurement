/**
 * Shared pieces of the procurement reports: the report document's shape, local
 * dates and periods, and how values are written. Used by the report library
 * (one named report at a time), the daily/weekly/monthly pack, the PDF and the
 * scheduled email, so all of them read the same.
 */

export type ReportPeriod = 'daily' | 'weekly' | 'monthly';
export const REPORT_PERIODS: readonly ReportPeriod[] = ['daily', 'weekly', 'monthly'];

export type ColumnFormat = 'text' | 'number' | 'money' | 'duration' | 'date' | 'datetime' | 'percent';

/** A record a cell can open: the screen turns it into a link for roles that can open that page. */
export type LinkKind = 'po' | 'requisition' | 'invoice' | 'supplier' | 'rfq';

export interface ReportColumn {
  key: string;
  label: string;
  format?: ColumnFormat;
  /** The kind of record this column names; the row carries its id under `_ids[link]`. */
  link?: LinkKind;
}
export interface ReportSection {
  id: string;
  title: string;
  description?: string;
  columns: ReportColumn[];
  rows: Record<string, unknown>[];
  totals?: Record<string, unknown>;
  empty: string;
  /** Set when only the first rows are shown. */
  shownOf?: number;
}
export interface ReportGroup {
  id: string;
  title: string;
  sections: ReportSection[];
}
export interface ReportScope {
  kind: 'organisation' | 'department';
  departments?: string[];
  departmentIds?: string[];
}
export interface ReportTile {
  key: string;
  label: string;
  value: number;
  format: ColumnFormat;
}

/** One report, ready to show, print or email. */
export interface ReportDocument {
  /** The library report's id, or 'pack' for the daily, weekly or monthly pack. */
  reportId: string;
  title: string;
  description?: string;
  /** The period in words, or "At 9 December 2026, 10:00" for a report of what stands now. */
  label: string;
  startDate: string;
  endDate: string;
  from: string;
  to: string;
  generatedAt: string;
  timeZone: string;
  organisation: { code: string; name: string; legalName: string; currency: string };
  scope: ReportScope;
  /** The filters applied, in words, for the heading and the PDF. */
  filters: Array<{ label: string; value: string }>;
  summary: ReportTile[];
  groups: ReportGroup[];
  /** Anything happened in the period, or anything is waiting. */
  hasActivity: boolean;
  period?: ReportPeriod;
}

// ─── Local dates and periods ──────────────────────────────────────────────

/**
 * Every organisation is in Zimbabwe, South Africa or Eswatini, all on UTC+2
 * all year with no daylight saving, so a fixed offset gives the local day.
 */
export const REPORT_TIME_ZONE = 'Africa/Harare';
const OFFSET_MS = 2 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;

/** The local clock time held as if it were UTC, for Excel, whose dates have no time zone. */
export function localWallClock(at: Date): Date {
  return new Date(at.getTime() + OFFSET_MS);
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function localDate(at: Date = new Date()): string {
  return new Date(at.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}

export function localHour(at: Date = new Date()): number {
  return new Date(at.getTime() + OFFSET_MS).getUTCHours();
}

export function isLocalDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Midnight at the start of a local date, as an instant. */
export function startOf(date: string): Date {
  return new Date(Date.parse(`${date}T00:00:00Z`) - OFFSET_MS);
}

function spoken(date: string, withWeekday = false, withYear = true): string {
  const d = new Date(`${date}T00:00:00Z`);
  const text = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${withYear ? ` ${d.getUTCFullYear()}` : ''}`;
  return withWeekday ? `${WEEKDAYS[d.getUTCDay()]} ${text}` : text;
}

/** "Wednesday 25 November 2026", "November 2026", "23 November to 6 December 2026". */
export function rangeLabel(startDate: string, endDate: string): string {
  if (startDate === endDate) return spoken(startDate, true);
  const lastOfMonth = addDays(`${addDays(endDate, 1).slice(0, 7)}-01`, -1) === endDate;
  if (startDate.endsWith('-01') && lastOfMonth && startDate.slice(0, 7) === endDate.slice(0, 7)) {
    return `${MONTHS[Number(startDate.slice(5, 7)) - 1]} ${startDate.slice(0, 4)}`;
  }
  return `${spoken(startDate, false, startDate.slice(0, 4) !== endDate.slice(0, 4))} to ${spoken(endDate)}`;
}

export interface PeriodWindow {
  period?: ReportPeriod;
  startDate: string;
  endDate: string;
  from: Date;
  to: Date;
  label: string;
}

/** A window of whole local days, `endDate` included. */
export function rangeWindow(startDate: string, endDate: string): PeriodWindow {
  return { startDate, endDate, from: startOf(startDate), to: startOf(addDays(endDate, 1)), label: rangeLabel(startDate, endDate) };
}

/** The day, Monday-to-Sunday week, or month that contains `date`. */
export function periodWindow(period: ReportPeriod, date: string): PeriodWindow {
  let start = date;
  let next: string;
  if (period === 'weekly') {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    start = addDays(date, -((weekday + 6) % 7));
    next = addDays(start, 7);
  } else if (period === 'monthly') {
    start = `${date.slice(0, 7)}-01`;
    const d = new Date(`${start}T00:00:00Z`);
    next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
  } else {
    next = addDays(date, 1);
  }
  return { ...rangeWindow(start, addDays(next, -1)), period };
}

/** A date inside the last complete day, week or month before `now`. */
export function lastCompletePeriodDate(period: ReportPeriod, now: Date = new Date()): string {
  const today = localDate(now);
  if (period === 'daily') return addDays(today, -1);
  if (period === 'weekly') return addDays(periodWindow('weekly', today).startDate, -7);
  return addDays(periodWindow('monthly', today).startDate, -1);
}

export const PERIOD_TITLES: Record<ReportPeriod, string> = {
  daily: 'Daily procurement report',
  weekly: 'Weekly procurement report',
  monthly: 'Monthly procurement report'
};

// ─── Writing values ───────────────────────────────────────────────────────

/** "under a minute", "35 min", "5.2 hours", "3.4 days". */
export function formatDuration(hours: number): string {
  if (hours * 60 < 1) return 'under a minute';
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  if (hours < 48) return `${Math.round(hours * 10) / 10} hours`;
  return `${Math.round((hours / 24) * 10) / 10} days`;
}

export function formatCell(value: unknown, format: ColumnFormat | undefined, currency: string): string {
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

/** "At 9 December 2026, 10:07", for a report of what stands now. */
export function asAtLabel(now: Date): string {
  return `At ${now.toLocaleString('en-GB', { timeZone: REPORT_TIME_ZONE, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
}
