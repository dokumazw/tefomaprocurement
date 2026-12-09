import { formatReportCell, type ReportColumnFormat } from './reportFormat';

/** A report as the API returns it, for the screen and the Excel download. */
export type ReportColumn = { key: string; label: string; format?: ReportColumnFormat; link?: string };
export type ReportSection = {
  id: string;
  title: string;
  description?: string;
  columns: ReportColumn[];
  rows: Record<string, any>[];
  totals?: Record<string, any>;
  empty: string;
  shownOf?: number;
};
export type ReportDocument = {
  reportId: string;
  title: string;
  description?: string;
  label: string;
  startDate: string;
  endDate: string;
  generatedAt: string;
  organisation: { name: string; legalName: string; currency: string };
  scope: { kind: 'organisation' | 'department'; departments?: string[] };
  filters: Array<{ label: string; value: string }>;
  summary: Array<{ key: string; label: string; value: number; format: ReportColumnFormat }>;
  groups: Array<{ id: string; title: string; sections: ReportSection[] }>;
  period?: 'daily' | 'weekly' | 'monthly';
};

export function scopeText(report: ReportDocument): string {
  return report.scope.kind === 'department' ? `Department: ${(report.scope.departments || []).join(', ')}` : 'Whole organisation';
}

/** One sheet per table, after a summary sheet; numbers stay numbers so Excel can add them up. */
export async function downloadReportExcel(report: ReportDocument, fileName: string): Promise<void> {
  const XLSX = await import('xlsx');
  const book = XLSX.utils.book_new();
  const currency = report.organisation.currency;
  const summary: unknown[][] = [
    [report.title],
    [report.label],
    [`${scopeText(report)}. Amounts in ${currency}.`],
    ...report.filters.map((f) => [`${f.label}: ${f.value}`]),
    [],
    ['Measure', 'Value'],
    ...report.summary.map((s) => [s.label, s.format === 'money' || s.format === 'number' ? s.value : formatReportCell(s.value, s.format, currency)])
  ];
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(summary), 'Summary');
  const used = new Set<string>(['Summary']);
  for (const group of report.groups) {
    for (const section of group.sections) {
      const cell = (row: Record<string, unknown>, c: ReportColumn) =>
        c.format === 'money' || c.format === 'number' || c.format === 'percent' ? row[c.key] ?? '' : formatReportCell(row[c.key], c.format, currency);
      const aoa: unknown[][] = [
        [section.title],
        ...(section.description ? [[section.description]] : []),
        [],
        section.columns.map((c) => (c.format === 'money' && !c.label.includes(`(${currency})`) ? `${c.label} (${currency})` : c.label)),
        ...section.rows.map((row) => section.columns.map((c) => cell(row, c))),
        ...(section.totals ? [section.columns.map((c) => cell(section.totals!, c))] : []),
        ...(section.rows.length ? [] : [[section.empty]])
      ];
      let name = section.title.replace(/[\\/?*[\]:]/g, '').slice(0, 31);
      for (let n = 2; used.has(name); n++) name = `${section.title.replace(/[\\/?*[\]:]/g, '').slice(0, 27)} ${n}`;
      used.add(name);
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(aoa), name);
    }
  }
  XLSX.writeFile(book, fileName);
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
