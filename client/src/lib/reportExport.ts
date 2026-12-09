import type { ReportColumnFormat } from './reportFormat';

/** A report as the API returns it, for the screen. */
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
