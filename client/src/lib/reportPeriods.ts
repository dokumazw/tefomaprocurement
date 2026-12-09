import { reportLocalDate } from './reportFormat';

/**
 * Period choices for the report library. A preset is kept in the address by
 * name, not as dates, so a saved or shared link to "This month" always shows
 * the current month.
 */
export type PeriodPreset =
  | 'today' | 'yesterday' | 'this-week' | 'last-week' | 'this-month' | 'last-month'
  | 'this-quarter' | 'last-quarter' | 'this-year' | 'last-year' | 'custom';

export const PERIOD_PRESETS: Array<{ value: PeriodPreset; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'this-week', label: 'This week' },
  { value: 'last-week', label: 'Last week' },
  { value: 'this-month', label: 'This month' },
  { value: 'last-month', label: 'Last month' },
  { value: 'this-quarter', label: 'This quarter' },
  { value: 'last-quarter', label: 'Last quarter' },
  { value: 'this-year', label: 'This year' },
  { value: 'last-year', label: 'Last year' },
  { value: 'custom', label: 'Choose dates…' }
];

const DAY = 86_400_000;
const add = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const monthStart = (y: number, m: number) => new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);

/** The first and last day (both included) of a preset, as local dates. */
export function presetRange(preset: PeriodPreset, today: string = reportLocalDate()): { from: string; to: string } {
  const d = new Date(`${today}T00:00:00Z`);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const monday = add(today, -((d.getUTCDay() + 6) % 7));
  const q = Math.floor(m / 3) * 3;
  switch (preset) {
    case 'today': return { from: today, to: today };
    case 'yesterday': return { from: add(today, -1), to: add(today, -1) };
    case 'this-week': return { from: monday, to: today };
    case 'last-week': return { from: add(monday, -7), to: add(monday, -1) };
    case 'last-month': return { from: monthStart(y, m - 1), to: add(monthStart(y, m), -1) };
    case 'this-quarter': return { from: monthStart(y, q), to: today };
    case 'last-quarter': return { from: monthStart(y, q - 3), to: add(monthStart(y, q), -1) };
    case 'this-year': return { from: `${y}-01-01`, to: today };
    case 'last-year': return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
    case 'this-month':
    default: return { from: monthStart(y, m), to: today };
  }
}

export function isPreset(value: string | null): value is PeriodPreset {
  return PERIOD_PRESETS.some((p) => p.value === value);
}
