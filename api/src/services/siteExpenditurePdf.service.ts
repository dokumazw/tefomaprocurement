import PDFDocument from 'pdfkit';
import { BUSINESS_UTC_OFFSET_HOURS } from '@fossil/shared';
import { drawLetterhead } from '../lib/pdfLetterhead.js';
import { getProductName } from '../lib/branding.js';
import { getDocumentBranding } from './sbuSettings.service.js';
import type { SiteExpenditureReport } from './siteExpenditure.service.js';

/**
 * The site expenditure report as a PDF: A4 landscape, since the list of
 * orders is wide. Tables carry their header onto each new page, and every
 * page is numbered.
 */

const MARGIN = 36;
const NAVY = '#071a3b';
const INK = '#111827';
const MUTED = '#6b7280';
const HAIR = '#e5e7eb';
const STRIPE = '#f6f8fb';
const HEAD_BG = '#eef2f7';
const FONT = 'Helvetica';
const BOLD = 'Helvetica-Bold';
const SIZE = 7.6;
const PAD = 3;

type Format = 'text' | 'number' | 'money' | 'date';
interface Column {
  key: string;
  label: string;
  format?: Format;
  /** A code or number that should stay on one line: the column keeps its own width. */
  fixed?: boolean;
}
interface Table {
  title: string;
  description?: string;
  columns: Column[];
  rows: Record<string, unknown>[];
  totals?: Record<string, unknown>;
  empty: string;
}

const OFFSET_MS = BUSINESS_UTC_OFFSET_HOURS * 60 * 60 * 1000;
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "9 Dec 2026", in local time. */
function shortDate(value: unknown): string {
  const d = new Date(new Date(value as string).getTime() + OFFSET_MS);
  return Number.isNaN(d.getTime()) ? '' : `${d.getUTCDate()} ${SHORT_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

const grouped = (n: number, digits: number): string =>
  n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

function cell(value: unknown, format: Format | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  if (format === 'money') return grouped(Number(value) || 0, 2);
  if (format === 'number') return grouped(Number(value) || 0, 0);
  if (format === 'date') return shortDate(value);
  return String(value);
}

const RIGHT_ALIGNED = new Set<Format>(['money', 'number']);

/**
 * Column widths that fill the page. Numbers, dates and codes keep the width
 * they need, so they stay on one line; the free-text columns share what is
 * left, in proportion, whether that is more room than they need or less.
 */
function columnWidths(doc: any, table: Table, rows: Record<string, string>[], width: number): number[] {
  doc.font(BOLD).fontSize(SIZE);
  const heading = table.columns.map((col) => doc.widthOfString(col.label) + PAD * 2 + 1);
  doc.font(FONT).fontSize(SIZE);
  const natural = table.columns.map((col, i) => {
    let w = heading[i];
    for (const row of rows.slice(0, 200)) w = Math.max(w, Math.min(doc.widthOfString(row[col.key] || '') + PAD * 2 + 1, 220));
    return w;
  });
  const total = natural.reduce((a, b) => a + b, 0);
  const flexible = table.columns.map((c) => !c.fixed && (!c.format || c.format === 'text'));
  const flexTotal = natural.reduce((sum, w, i) => sum + (flexible[i] ? w : 0), 0);
  const room = width - (total - flexTotal);
  if (flexTotal > 0 && room >= flexTotal) {
    return natural.map((w, i) => (flexible[i] ? (w * room) / flexTotal : w));
  }
  // Short of room: the text columns give way, but never below their heading.
  const floorTotal = heading.reduce((sum, w, i) => sum + (flexible[i] ? w : 0), 0);
  if (flexTotal > floorTotal && room >= floorTotal) {
    const share = (room - floorTotal) / (flexTotal - floorTotal);
    return natural.map((w, i) => (flexible[i] ? heading[i] + (w - heading[i]) * share : w));
  }
  // Too many columns to hold any at full width: all give way together.
  const scale = width / total;
  return natural.map((w) => Math.max(36, w * scale));
}

function drawTable(doc: any, table: Table, left: number, width: number, bottom: number): void {
  const ensure = (needed: number) => {
    if (doc.y + needed > bottom) {
      doc.addPage();
      doc.y = MARGIN;
    }
  };

  ensure(46);
  doc.font(BOLD).fontSize(9.5).fillColor(INK).text(table.title, left, doc.y, { width });
  if (table.description) {
    doc.font(FONT).fontSize(7).fillColor(MUTED).text(table.description, left, doc.y + 1, { width });
  }
  doc.moveDown(0.35);

  if (!table.rows.length) {
    doc.font('Helvetica-Oblique').fontSize(SIZE).fillColor(MUTED).text(table.empty, left, doc.y, { width });
    doc.moveDown(0.9);
    return;
  }

  const cells = table.rows.map((row) => Object.fromEntries(table.columns.map((c) => [c.key, cell(row[c.key], c.format)])));
  const totals = table.totals
    ? Object.fromEntries(table.columns.map((c) => [c.key, cell(table.totals![c.key], c.format)]))
    : null;
  const widths = columnWidths(doc, table, totals ? [...cells, totals] : cells, width);

  const rowHeight = (row: Record<string, string>, font: string) => {
    doc.font(font).fontSize(SIZE);
    return Math.max(...table.columns.map((c, i) => doc.heightOfString(row[c.key] || ' ', { width: widths[i] - PAD * 2 }))) + PAD * 2;
  };
  const drawRow = (row: Record<string, string>, font: string, fill: string | null, color = INK) => {
    const h = rowHeight(row, font);
    const y = doc.y;
    if (fill) doc.rect(left, y, width, h).fill(fill);
    let x = left;
    table.columns.forEach((c, i) => {
      doc.font(font).fontSize(SIZE).fillColor(color).text(row[c.key] || '', x + PAD, y + PAD, {
        width: widths[i] - PAD * 2,
        align: c.format && RIGHT_ALIGNED.has(c.format) ? 'right' : 'left'
      });
      x += widths[i];
    });
    doc.moveTo(left, y + h).lineTo(left + width, y + h).lineWidth(0.4).strokeColor(HAIR).stroke();
    doc.y = y + h;
  };
  const header = Object.fromEntries(table.columns.map((c) => [c.key, c.label]));
  const drawHeader = () => drawRow(header, BOLD, HEAD_BG, NAVY);

  ensure(rowHeight(header, BOLD) + rowHeight(cells[0], FONT));
  drawHeader();
  cells.forEach((row, i) => {
    const h = rowHeight(row, FONT);
    if (doc.y + h > bottom) {
      doc.addPage();
      doc.y = MARGIN;
      doc.font(FONT).fontSize(7).fillColor(MUTED).text(`${table.title} (continued)`, left, doc.y, { width });
      doc.moveDown(0.3);
      drawHeader();
    }
    drawRow(row, FONT, i % 2 === 1 ? STRIPE : null);
  });
  if (totals) {
    ensure(rowHeight(totals, BOLD));
    drawRow(totals, BOLD, null);
  }
  doc.moveDown(1);
}

const sum = (rows: any[], key: string): number => Math.round(rows.reduce((s, r) => s + (Number(r[key]) || 0), 0) * 100) / 100;

/** "HRE-01 Harare Depot", or "All sites". */
export function siteLabel(report: SiteExpenditureReport): string {
  if (!report.site) return 'All sites';
  return [report.site.code, report.site.name].filter(Boolean).join('  ');
}

function tables(report: SiteExpenditureReport): Table[] {
  const c = report.currency;
  const breakdown = (title: string, first: string, countLabel: string, rows: any[], empty: string, description?: string): Table => ({
    title,
    description,
    columns: [
      { key: 'name', label: first },
      { key: 'count', label: countLabel, format: 'number' },
      { key: 'value', label: `Expenditure (${c})`, format: 'money' }
    ],
    rows,
    totals: rows.length ? { name: 'Total', count: sum(rows, 'count'), value: sum(rows, 'value') } : undefined,
    empty
  });
  const none = 'No orders were approved for this site in these dates.';

  const list: Table[] = [];
  if (!report.site) {
    list.push({
      title: 'Expenditure by site',
      description: 'Every site with orders approved, or requests raised, in these dates.',
      columns: [
        { key: 'code', label: 'Code', fixed: true },
        { key: 'name', label: 'Site' },
        { key: 'requests', label: 'Requests', format: 'number' },
        { key: 'orders', label: 'Orders', format: 'number' },
        { key: 'subtotal', label: `Expenditure (${c})`, format: 'money' },
        { key: 'vat', label: 'VAT', format: 'money' },
        { key: 'total', label: 'Total incl. VAT', format: 'money' },
        { key: 'paid', label: 'Paid', format: 'money' },
        { key: 'outstanding', label: 'Not yet paid', format: 'money' }
      ],
      rows: report.sites as any[],
      totals: report.sites.length
        ? {
            code: 'Total',
            requests: sum(report.sites, 'requests'),
            orders: sum(report.sites, 'orders'),
            subtotal: sum(report.sites, 'subtotal'),
            vat: sum(report.sites, 'vat'),
            total: sum(report.sites, 'total'),
            paid: sum(report.sites, 'paid'),
            outstanding: sum(report.sites, 'outstanding')
          }
        : undefined,
      empty: 'No site had orders or requests in these dates.'
    });
  }
  list.push(
    breakdown('By category', 'Category', 'Lines', report.byCategory, none, 'Order lines, by the category on the request.'),
    breakdown('By department', 'Department', 'Orders', report.byDepartment, none),
    breakdown('By supplier', 'Supplier', 'Orders', report.bySupplier, none),
    breakdown('By month', 'Month', 'Orders', report.byMonth, none, 'By the month each order was approved.'),
    {
      title: 'Purchase orders',
      description: 'Orders fully approved in these dates, newest first.',
      columns: [
        { key: 'poNumber', label: 'Order', fixed: true },
        { key: 'approvedAt', label: 'Approved', format: 'date' },
        ...(report.site ? [] : [{ key: 'siteCode', label: 'Site', fixed: true }]),
        { key: 'supplier', label: 'Supplier' },
        { key: 'requisition', label: 'Request', fixed: true },
        { key: 'title', label: 'Title' },
        { key: 'department', label: 'Department' },
        { key: 'status', label: 'Status', fixed: true },
        { key: 'subtotal', label: 'Excl. VAT', format: 'money' },
        { key: 'vat', label: 'VAT', format: 'money' },
        { key: 'total', label: 'Incl. VAT', format: 'money' },
        { key: 'paid', label: 'Paid', format: 'money' }
      ],
      rows: report.orders as any[],
      totals: report.orders.length
        ? { poNumber: 'Total', subtotal: report.summary.subtotal, vat: report.summary.vat, total: report.summary.total, paid: report.summary.paid }
        : undefined,
      empty: none
    }
  );
  return list;
}

function build(doc: any, report: SiteExpenditureReport, branding: Awaited<ReturnType<typeof getDocumentBranding>>): void {
  const left = MARGIN;
  const width = doc.page.width - MARGIN * 2;
  const bottom = doc.page.height - MARGIN - 18;
  const c = report.currency;

  drawLetterhead(doc, branding, left, MARGIN, width);
  doc.moveDown(0.8);
  const titleY = doc.y;
  doc.rect(left, titleY, width, 1.2).fill(NAVY);
  doc.y = titleY + 8;
  doc.font(BOLD).fontSize(16).fillColor(NAVY).text(report.title, left, doc.y, { width });
  doc.font(BOLD).fontSize(11).fillColor(INK).text(siteLabel(report), left, doc.y + 2, { width });
  doc.font(FONT).fontSize(9).fillColor(INK).text(report.label, left, doc.y + 1, { width });
  const made = new Date(new Date(report.generatedAt).getTime() + OFFSET_MS);
  const madeText = `Made ${shortDate(report.generatedAt)}, ${String(made.getUTCHours()).padStart(2, '0')}:${String(made.getUTCMinutes()).padStart(2, '0')}`;
  const scope = report.departments?.length ? `Department: ${report.departments.join(', ')}   ·   ` : '';
  doc.font(FONT).fontSize(7.5).fillColor(MUTED).text(`${scope}${madeText}   ·   Amounts in ${c}`, left, doc.y + 2, { width });
  doc.moveDown(0.8);

  // Summary tiles in one row.
  const tiles: Array<{ label: string; value: string }> = [
    { label: 'Total expenditure, excl. VAT', value: `${c} ${grouped(report.summary.subtotal, 2)}` },
    { label: 'VAT', value: `${c} ${grouped(report.summary.vat, 2)}` },
    { label: 'Total incl. VAT', value: `${c} ${grouped(report.summary.total, 2)}` },
    { label: 'Paid', value: `${c} ${grouped(report.summary.paid, 2)}` },
    { label: 'Not yet paid', value: `${c} ${grouped(report.summary.outstanding, 2)}` },
    { label: 'Orders approved', value: grouped(report.summary.orders, 0) },
    { label: 'Requests raised', value: grouped(report.summary.requests, 0) }
  ];
  const gap = 6;
  const tileW = (width - gap * (tiles.length - 1)) / tiles.length;
  const tileY = doc.y;
  tiles.forEach((t, i) => {
    const x = left + i * (tileW + gap);
    doc.roundedRect(x, tileY, tileW, 46, 4).lineWidth(0.6).strokeColor(HAIR).stroke();
    // The longest label runs to two lines, so the figures sit below that.
    doc.font(FONT).fontSize(6.4).fillColor(MUTED).text(t.label.toUpperCase(), x + 6, tileY + 6, { width: tileW - 12 });
    doc.font(BOLD).fontSize(9.5).fillColor(INK).text(t.value, x + 6, tileY + 28, { width: tileW - 12 });
  });
  doc.y = tileY + 56;

  const notes: string[] = [
    'Expenditure is the value of purchase orders fully approved in these dates. An order counts under the site its request was raised for.'
  ];
  if (report.awaitingApproval.orders) {
    notes.push(
      `${report.awaitingApproval.orders} more order${report.awaitingApproval.orders === 1 ? ' is' : 's are'} still in approval, worth ${c} ${grouped(report.awaitingApproval.total, 2)} including VAT, and not counted above.`
    );
  }
  for (const n of report.notConverted) {
    notes.push(
      `${n.orders} order${n.orders === 1 ? '' : 's'} in ${n.currency}, worth ${n.currency} ${grouped(n.total, 2)}, ${n.orders === 1 ? 'is' : 'are'} not in these figures: no exchange rate is recorded for ${n.currency}.`
    );
  }
  doc.font(FONT).fontSize(7.5).fillColor(MUTED).text(notes.join(' '), left, doc.y, { width });
  doc.moveDown(1);

  for (const table of tables(report)) drawTable(doc, table, left, width, bottom);

  // Footer on every page.
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const y = doc.page.height - MARGIN + 6;
    doc.font(BOLD).fontSize(7).fillColor(NAVY).text(getProductName(), left, y, { lineBreak: false });
    doc.font(FONT).fontSize(7).fillColor(MUTED)
      .text(`   ${report.title}  ·  ${siteLabel(report)}  ·  ${report.label}`, left + doc.widthOfString(getProductName()) + 2, y, { lineBreak: false });
    const pageText = `Page ${i - range.start + 1} of ${range.count}`;
    doc.text(pageText, left + width - doc.widthOfString(pageText), y, { lineBreak: false });
  }
}

export async function renderSiteExpenditurePdf(report: SiteExpenditureReport): Promise<Buffer> {
  const branding = await getDocumentBranding();
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        layout: 'landscape',
        margin: MARGIN,
        bufferPages: true,
        info: { Title: `${report.title}, ${siteLabel(report)}, ${report.label}`, Author: branding.legalName, Creator: getProductName() }
      });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      build(doc, report, branding);
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

/** A file name such as "site-expenditure-hre-01-2026-01-01-to-2026-12-09.pdf". */
export function siteExpenditureFileName(report: SiteExpenditureReport, extension: string): string {
  const site = report.site ? report.site.code.toLowerCase().replace(/[^a-z0-9]+/g, '-') : 'all-sites';
  const dates = report.startDate || report.endDate ? `-${report.startDate || 'start'}-to-${report.endDate || 'today'}` : '';
  return `site-expenditure-${site}${dates}.${extension}`;
}
