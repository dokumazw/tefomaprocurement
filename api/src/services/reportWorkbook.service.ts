import ExcelJS from 'exceljs';
import { getProductName } from '../lib/branding.js';
import {
  localWallClock,
  REPORT_TIME_ZONE,
  type ColumnFormat,
  type ReportColumn,
  type ReportDocument,
  type ReportSection
} from './reportCore.service.js';

/**
 * A report as an Excel workbook: a Summary sheet with the heading, the figures
 * and a linked list of the tables, then one sheet per table. Numbers, money,
 * percentages, hours and dates are real values with number formats, so they
 * can be added up, sorted and filtered.
 */

const NAVY = 'FF071A3B';
const INK = 'FF111827';
const MUTED = 'FF6B7280';
const HAIR = 'FFE5E7EB';
const STRIPE = 'FFF6F8FB';
const TOTAL_BG = 'FFEEF2F7';
const LINK = 'FF1D4ED8';

const MONEY = '#,##0.00;[Red]-#,##0.00';
const WHOLE = '#,##0';
const ONE_PLACE = '#,##0.0';
const DATE = 'd mmm yyyy';
const DATE_TIME = 'd mmm yyyy hh:mm';

const NUMERIC = new Set<ColumnFormat>(['money', 'number', 'percent', 'duration']);

const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const hair: Partial<ExcelJS.Border> = { style: 'thin', color: { argb: HAIR } };

function scopeText(report: ReportDocument): string {
  return report.scope.kind === 'department' ? `Department: ${(report.scope.departments || []).join(', ')}` : 'Whole organisation';
}

function madeText(report: ReportDocument): string {
  return `Made ${new Date(report.generatedAt).toLocaleString('en-GB', {
    timeZone: REPORT_TIME_ZONE, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit'
  })}`;
}

/** The value Excel should hold: numbers as numbers, percentages as fractions, hours as hours, dates as dates. */
function cellValue(value: unknown, format: ColumnFormat | undefined): ExcelJS.CellValue {
  if (value === null || value === undefined || value === '') return null;
  switch (format) {
    case 'money':
    case 'number':
    case 'percent':
    case 'duration': {
      const n = Number(value);
      if (!Number.isFinite(n)) return String(value);
      if (format === 'percent') return Number((n / 100).toFixed(6));
      if (format === 'duration') return Math.round(n * 10) / 10;
      return n;
    }
    case 'date':
    case 'datetime': {
      const d = value instanceof Date ? value : new Date(String(value));
      return Number.isNaN(d.getTime()) ? String(value) : localWallClock(d);
    }
    default:
      return typeof value === 'number' ? value : String(value);
  }
}

/** One number format per column: whole numbers stay whole, and a fraction shows one place. */
function columnFormat(column: ReportColumn, values: unknown[]): string | undefined {
  const numbers = values.map(Number).filter(Number.isFinite);
  const whole = numbers.every((n) => Number.isInteger(n));
  switch (column.format) {
    case 'money':
      return MONEY;
    case 'number':
      return whole ? WHOLE : ONE_PLACE;
    case 'percent':
      return whole ? '0%' : '0.0%';
    case 'duration':
      return ONE_PLACE;
    case 'date':
      return DATE;
    case 'datetime':
      return DATE_TIME;
    default:
      return undefined;
  }
}

/** How many characters Excel will show for a value in this format, to size the column. */
function shownLength(value: unknown, format: ColumnFormat | undefined, whole: boolean): number {
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  switch (format) {
    case 'money':
      return Number.isFinite(n) ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).length : String(value).length;
    case 'number':
    case 'duration': {
      const places = format === 'number' && whole ? 0 : 1;
      return Number.isFinite(n) ? n.toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places }).length : String(value).length;
    }
    case 'percent':
      return Number.isFinite(n) ? n.toFixed(whole ? 0 : 1).length + 1 : String(value).length;
    case 'date':
      return 11;
    case 'datetime':
      return 17;
    default:
      return String(value).length;
  }
}

/** The heading, with the unit Excel cannot show beside the number. */
function columnLabel(column: ReportColumn, currency: string): string {
  if (column.format === 'money' && !column.label.includes(`(${currency})`)) return `${column.label} (${currency})`;
  if (column.format === 'duration') return `${column.label} (hours)`;
  return column.label;
}

/** A sheet name Excel accepts: at most 31 characters, shortened with an ellipsis, and not used before. */
function sheetName(title: string, used: Set<string>): string {
  let base = title.replace(/[\\/?*[\]:]/g, '').replace(/^'+|'+$/g, '').trim() || 'Table';
  if (base.length > 31) {
    const space = base.lastIndexOf(' ', 30);
    base = `${(space >= 24 ? base.slice(0, space) : base.slice(0, 30)).replace(/[\s,;&-]+$/, '')}…`;
  }
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base.slice(0, 31 - ` (${n})`.length)} (${n})`;
  used.add(name.toLowerCase());
  return name;
}

/** Header and footer text: an ampersand starts a code there, so it is doubled. */
const footerText = (text: string) => text.replace(/&/g, '&&');

function setUpPage(sheet: ExcelJS.Worksheet, report: ReportDocument, printTitleRow?: number) {
  sheet.pageSetup = {
    ...sheet.pageSetup,
    paperSize: 9,
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.3, footer: 0.3 },
    ...(printTitleRow ? { printTitlesRow: `${printTitleRow}:${printTitleRow}` } : {})
  };
  sheet.headerFooter.oddFooter = `&L&8${footerText(`${report.organisation.name} · ${report.title} · ${report.label}`)}&R&8Page &P of &N`;
}

function headingRows(sheet: ExcelJS.Worksheet, lines: Array<{ text: string; size: number; bold?: boolean; color?: string; italic?: boolean }>) {
  for (const line of lines) {
    const row = sheet.addRow([line.text]);
    row.getCell(1).font = { size: line.size, bold: line.bold, italic: line.italic, color: { argb: line.color || INK } };
    row.height = Math.max(15, Math.round(line.size * 1.5));
  }
}

function styleHeader(row: ExcelJS.Row, numeric: boolean[]) {
  row.eachCell((cell, i) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = fill(NAVY);
    cell.alignment = { vertical: 'middle', horizontal: numeric[i - 1] ? 'right' : 'left', wrapText: true };
  });
}

function writeSection(book: ExcelJS.Workbook, report: ReportDocument, groupTitle: string, section: ReportSection, name: string) {
  const currency = report.organisation.currency;
  const sheet = book.addWorksheet(name, { views: [{ showGridLines: false }] });
  const columns = section.columns;
  const numeric = columns.map((c) => NUMERIC.has(c.format || 'text'));

  headingRows(sheet, [
    { text: section.title, size: 14, bold: true, color: NAVY },
    ...(section.description ? [{ text: section.description, size: 10, color: MUTED }] : []),
    { text: [report.title, groupTitle, report.label, scopeText(report)].filter(Boolean).join(' · '), size: 9, color: MUTED }
  ]);
  sheet.addRow([]);

  const labels = columns.map((c) => columnLabel(c, currency));
  const header = sheet.addRow(labels);
  const headerRow = header.number;
  styleHeader(header, numeric);

  // Widths from what the cells show, then the header wraps to fit.
  const allRows = [...section.rows, ...(section.totals ? [section.totals] : [])];
  const widths = columns.map((c, i) => {
    const values = allRows.map((r) => r[c.key]);
    const whole = values.map(Number).filter(Number.isFinite).every((n) => Number.isInteger(n));
    const longest = Math.max(0, ...values.map((v) => shownLength(v, c.format, whole)));
    return Math.min(Math.max(8, longest + 2), numeric[i] ? 20 : 60);
  });
  columns.forEach((c, i) => {
    widths[i] = Math.max(widths[i], Math.min(labels[i].length + 2, numeric[i] ? 16 : 28));
    sheet.getColumn(i + 1).width = widths[i];
  });
  // A column fits about one more bold character than its width before the heading wraps.
  const headerLines = Math.max(1, ...labels.map((label, i) => Math.ceil(label.length / (widths[i] + 1))));
  header.height = 16 * headerLines + 4;

  const formats = columns.map((c) => columnFormat(c, allRows.map((r) => r[c.key])));
  const writeRow = (data: Record<string, unknown>) => sheet.addRow(columns.map((c) => cellValue(data[c.key], c.format)));
  const shape = (row: ExcelJS.Row, options: { stripe?: boolean; total?: boolean }) => {
    columns.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      if (formats[i]) cell.numFmt = formats[i]!;
      cell.alignment = { vertical: 'top', horizontal: numeric[i] ? 'right' : 'left', wrapText: !numeric[i] && widths[i] >= 60 };
      cell.border = options.total ? { top: { style: 'thin', color: { argb: NAVY } }, bottom: hair } : { bottom: hair };
      if (options.total) {
        cell.font = { bold: true };
        cell.fill = fill(TOTAL_BG);
      } else if (options.stripe) {
        cell.fill = fill(STRIPE);
      }
    });
  };

  section.rows.forEach((data, i) => shape(writeRow(data), { stripe: i % 2 === 1 }));
  if (section.totals && section.rows.length) shape(writeRow(section.totals), { total: true });

  if (!section.rows.length) {
    const row = sheet.addRow([section.empty]);
    row.getCell(1).font = { italic: true, color: { argb: MUTED } };
    if (columns.length > 1) sheet.mergeCells(row.number, 1, row.number, columns.length);
  } else if (section.rows.length > 1) {
    sheet.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow + section.rows.length, column: columns.length } };
  }
  if (section.shownOf) {
    sheet.addRow([]);
    const note = sheet.addRow([`Only the first ${section.rows.length} of ${section.shownOf} are listed.`]);
    note.getCell(1).font = { italic: true, size: 9, color: { argb: MUTED } };
  }

  sheet.views = [{ state: 'frozen', xSplit: 0, ySplit: headerRow, topLeftCell: `A${headerRow + 1}`, showGridLines: false }];
  setUpPage(sheet, report, headerRow);
}

export async function renderReportWorkbook(report: ReportDocument): Promise<Buffer> {
  const currency = report.organisation.currency;
  const book = new ExcelJS.Workbook();
  book.creator = getProductName();
  book.company = report.organisation.legalName;
  book.title = `${report.title}, ${report.label}`;
  book.subject = scopeText(report);
  book.created = new Date(report.generatedAt);

  // Names first, so the Summary can link to every sheet.
  const used = new Set<string>(['summary']);
  const tables = report.groups.flatMap((group) => group.sections.map((section) => ({ group, section, name: sheetName(section.title, used) })));
  const grouped = report.groups.some((g) => g.title);

  const summary = book.addWorksheet('Summary', { views: [{ showGridLines: false }] });
  headingRows(summary, [
    { text: report.title, size: 16, bold: true, color: NAVY },
    { text: report.label, size: 12, bold: true },
    ...(report.description ? [{ text: report.description, size: 10, color: MUTED }] : []),
    { text: `${scopeText(report)} · Amounts in ${currency} · ${madeText(report)}`, size: 9, color: MUTED },
    ...(report.filters.length ? [{ text: report.filters.map((f) => `${f.label}: ${f.value}`).join(' · '), size: 9, color: MUTED }] : [])
  ]);

  if (report.summary.length) {
    summary.addRow([]);
    styleHeader(summary.addRow(['Figure', 'Value']), [false, true]);
    report.summary.forEach((tile, i) => {
      const row = summary.addRow([tile.format === 'money' ? `${tile.label} (${currency})` : tile.format === 'duration' ? `${tile.label} (hours)` : tile.label, cellValue(tile.value, tile.format)]);
      const format = columnFormat({ key: 'v', label: '', format: tile.format }, [tile.value]);
      if (format) row.getCell(2).numFmt = format;
      row.getCell(2).alignment = { horizontal: 'right' };
      row.eachCell({ includeEmpty: true }, (cell) => {
        cell.border = { bottom: hair };
        if (i % 2 === 1) cell.fill = fill(STRIPE);
      });
    });
  }

  if (tables.length) {
    summary.addRow([]);
    const header = summary.addRow(grouped ? ['Table', 'Rows', 'Part'] : ['Table', 'Rows']);
    styleHeader(header, grouped ? [false, true, false] : [false, true]);
    tables.forEach(({ group, section, name }, i) => {
      const row = summary.addRow(grouped ? [null, section.shownOf ?? section.rows.length, group.title] : [null, section.shownOf ?? section.rows.length]);
      // A HYPERLINK formula, which Excel, WPS and LibreOffice all follow within the workbook.
      const link = row.getCell(1);
      const target = `#'${name.replace(/'/g, "''")}'!A1`.replace(/"/g, '""');
      link.value = { formula: `HYPERLINK("${target}","${section.title.replace(/"/g, '""')}")`, result: section.title };
      link.font = { color: { argb: LINK }, underline: true };
      row.getCell(2).numFmt = WHOLE;
      row.getCell(2).alignment = { horizontal: 'right' };
      row.eachCell({ includeEmpty: true }, (cell) => {
        cell.border = { bottom: hair };
        if (i % 2 === 1) cell.fill = fill(STRIPE);
      });
    });
  }

  const firstColumn = Math.max(
    28,
    ...report.summary.map((t) => t.label.length + 8),
    ...tables.map((t) => t.section.title.length + 2)
  );
  summary.getColumn(1).width = Math.min(firstColumn, 60);
  summary.getColumn(2).width = 18;
  if (grouped) summary.getColumn(3).width = Math.min(40, Math.max(14, ...report.groups.map((g) => g.title.length + 2)));
  setUpPage(summary, report);

  for (const { group, section, name } of tables) writeSection(book, report, group.title, section, name);

  return Buffer.from(await book.xlsx.writeBuffer());
}
