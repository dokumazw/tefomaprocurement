import PDFDocument from 'pdfkit';
import { drawLetterhead } from '../lib/pdfLetterhead.js';
import { getDocumentBranding } from './sbuSettings.service.js';
import { getProductName } from '../lib/branding.js';
import { formatCell, REPORT_TIME_ZONE, type ReportDocument, type ReportSection } from './reportCore.service.js';

type PeriodicReport = ReportDocument;

/**
 * The daily, weekly or monthly report as a PDF: A4 landscape, because the
 * widest tables have eight columns. Tables carry their header onto each new
 * page, and every page is numbered.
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

const RIGHT_ALIGNED = new Set(['money', 'number', 'percent', 'duration']);

function scopeText(report: PeriodicReport): string {
  return report.scope.kind === 'department'
    ? `Department: ${(report.scope.departments || []).join(', ')}`
    : 'Whole organisation';
}

function madeText(report: PeriodicReport): string {
  const at = new Date(report.generatedAt).toLocaleString('en-GB', {
    timeZone: REPORT_TIME_ZONE, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit'
  });
  return `Made ${at}`;
}

/** Column widths that fit the page: each column's natural width, scaled down, with a floor. */
function columnWidths(doc: any, section: ReportSection, rows: Record<string, string>[], width: number): number[] {
  const natural = section.columns.map((col) => {
    doc.font(BOLD).fontSize(SIZE);
    let w = doc.widthOfString(col.label) + PAD * 2;
    doc.font(FONT).fontSize(SIZE);
    for (const row of rows.slice(0, 60)) w = Math.max(w, Math.min(doc.widthOfString(row[col.key] || '') + PAD * 2, 220));
    return w;
  });
  const total = natural.reduce((a, b) => a + b, 0);
  if (total <= width) {
    // Spare room goes to the text columns, which read better wider.
    const spare = width - total;
    const textCols = section.columns.map((c, i) => (!c.format || c.format === 'text' ? i : -1)).filter((i) => i >= 0);
    return natural.map((w, i) => (textCols.includes(i) ? w + spare / textCols.length : w));
  }
  const scale = width / total;
  return natural.map((w) => Math.max(36, w * scale));
}

function drawSection(doc: any, report: PeriodicReport, section: ReportSection, left: number, width: number, bottom: number): void {
  const currency = report.organisation.currency;
  const ensure = (needed: number) => {
    if (doc.y + needed > bottom) {
      doc.addPage();
      doc.y = MARGIN;
    }
  };

  ensure(46);
  doc.font(BOLD).fontSize(9.5).fillColor(INK).text(section.title, left, doc.y, { width });
  if (section.description) {
    doc.font(FONT).fontSize(7).fillColor(MUTED).text(section.description, left, doc.y + 1, { width });
  }
  doc.moveDown(0.35);

  if (!section.rows.length) {
    doc.font('Helvetica-Oblique').fontSize(SIZE).fillColor(MUTED).text(section.empty, left, doc.y, { width });
    doc.moveDown(0.9);
    return;
  }

  const cells = section.rows.map((row) =>
    Object.fromEntries(section.columns.map((c) => [c.key, formatCell(row[c.key], c.format, currency)]))
  );
  const totals = section.totals
    ? Object.fromEntries(section.columns.map((c) => [c.key, formatCell(section.totals![c.key], c.format, currency)]))
    : null;
  const widths = columnWidths(doc, section, totals ? [...cells, totals] : cells, width);

  const rowHeight = (row: Record<string, string>, font: string) => {
    doc.font(font).fontSize(SIZE);
    return Math.max(...section.columns.map((c, i) => doc.heightOfString(row[c.key] || ' ', { width: widths[i] - PAD * 2 }))) + PAD * 2;
  };
  const drawRow = (row: Record<string, string>, font: string, fill: string | null, color = INK) => {
    const h = rowHeight(row, font);
    const y = doc.y;
    if (fill) doc.rect(left, y, width, h).fill(fill);
    let x = left;
    section.columns.forEach((c, i) => {
      doc.font(font).fontSize(SIZE).fillColor(color).text(row[c.key] || '', x + PAD, y + PAD, {
        width: widths[i] - PAD * 2,
        align: c.format && RIGHT_ALIGNED.has(c.format) ? 'right' : 'left'
      });
      x += widths[i];
    });
    doc.moveTo(left, y + h).lineTo(left + width, y + h).lineWidth(0.4).strokeColor(HAIR).stroke();
    doc.y = y + h;
  };
  const header = Object.fromEntries(section.columns.map((c) => [c.key, c.label]));
  const drawHeader = () => drawRow(header, BOLD, HEAD_BG, NAVY);

  ensure(rowHeight(header, BOLD) + rowHeight(cells[0], FONT));
  drawHeader();
  cells.forEach((row, i) => {
    const h = rowHeight(row, FONT);
    if (doc.y + h > bottom) {
      doc.addPage();
      doc.y = MARGIN;
      doc.font(FONT).fontSize(7).fillColor(MUTED).text(`${section.title} (continued)`, left, doc.y, { width });
      doc.moveDown(0.3);
      drawHeader();
    }
    drawRow(row, FONT, i % 2 === 1 ? STRIPE : null);
  });
  if (totals) {
    ensure(rowHeight(totals, BOLD));
    drawRow(totals, BOLD, null);
  }
  if (section.shownOf) {
    doc.font(FONT).fontSize(7).fillColor(MUTED).text(`The first ${section.rows.length} of ${section.shownOf} are shown.`, left, doc.y + 2, { width });
  }
  doc.moveDown(1);
}

export function buildPeriodicReportPdf(doc: any, report: PeriodicReport, branding: Awaited<ReturnType<typeof getDocumentBranding>>): void {
  const left = MARGIN;
  const width = doc.page.width - MARGIN * 2;
  const bottom = doc.page.height - MARGIN - 18;
  const currency = report.organisation.currency;

  drawLetterhead(doc, branding, left, MARGIN, width);
  doc.moveDown(0.8);
  const titleY = doc.y;
  doc.rect(left, titleY, width, 1.2).fill(NAVY);
  doc.y = titleY + 8;
  doc.font(BOLD).fontSize(16).fillColor(NAVY).text(report.title, left, doc.y, { width });
  doc.font(FONT).fontSize(9).fillColor(INK).text(report.label, left, doc.y + 2, { width });
  doc.font(FONT).fontSize(7.5).fillColor(MUTED).text(`${scopeText(report)}   ·   ${madeText(report)}   ·   Amounts in ${currency}`, left, doc.y + 2, { width });
  if (report.filters?.length) {
    doc.font(FONT).fontSize(7.5).fillColor(INK).text(report.filters.map((f) => `${f.label}: ${f.value}`).join('   ·   '), left, doc.y + 2, { width });
  }
  if (report.description && report.reportId !== 'pack') {
    doc.font(FONT).fontSize(7.5).fillColor(MUTED).text(report.description, left, doc.y + 2, { width });
  }
  doc.moveDown(0.8);

  // Summary tiles in one row.
  const tiles = report.summary;
  if (tiles.length) {
  const gap = 6;
  const tileW = (width - gap * (tiles.length - 1)) / tiles.length;
  const tileY = doc.y;
  tiles.forEach((t, i) => {
    const x = left + i * (tileW + gap);
    doc.roundedRect(x, tileY, tileW, 40, 4).lineWidth(0.6).strokeColor(HAIR).stroke();
    doc.font(FONT).fontSize(6.4).fillColor(MUTED).text(t.label.toUpperCase(), x + 6, tileY + 6, { width: tileW - 12 });
    doc.font(BOLD).fontSize(t.format === 'money' ? 9.5 : 12).fillColor(INK)
      .text(formatCell(t.value, t.format, currency), x + 6, tileY + 20, { width: tileW - 12 });
  });
  doc.y = tileY + 52;
  }

  for (const group of report.groups) {
    if (doc.y + 70 > bottom) {
      doc.addPage();
      doc.y = MARGIN;
    }
    if (group.title) {
      doc.font(BOLD).fontSize(12).fillColor(NAVY).text(group.title, left, doc.y, { width });
      const ruleY = doc.y + 2;
      doc.moveTo(left, ruleY).lineTo(left + width, ruleY).lineWidth(0.8).strokeColor(NAVY).stroke();
      doc.y = ruleY + 8;
    }
    for (const section of group.sections) drawSection(doc, report, section, left, width, bottom);
  }

  // Footer on every page.
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const y = doc.page.height - MARGIN + 6;
    doc.font(BOLD).fontSize(7).fillColor(NAVY).text(getProductName(), left, y, { lineBreak: false });
    doc.font(FONT).fontSize(7).fillColor(MUTED)
      .text(`   ${report.title}  ·  ${report.label}`, left + doc.widthOfString(getProductName()) + 2, y, { lineBreak: false });
    const pageText = `Page ${i - range.start + 1} of ${range.count}`;
    doc.text(pageText, left + width - doc.widthOfString(pageText), y, { lineBreak: false });
  }
}

/** The report as a PDF buffer, for the download and the email attachment. */
export async function renderPeriodicReportPdf(report: PeriodicReport): Promise<Buffer> {
  const branding = await getDocumentBranding();
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        layout: 'landscape',
        margin: MARGIN,
        bufferPages: true,
        info: { Title: `${report.title}, ${report.label}`, Author: branding.legalName, Creator: getProductName() }
      });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      buildPeriodicReportPdf(doc, report, branding);
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

/** A file name such as "procurement-report-daily-2026-12-08.pdf". */
export function periodicReportFileName(report: PeriodicReport, extension: string): string {
  const scope = report.scope.kind === 'department' ? `-${(report.scope.departments || []).join('-').toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : '';
  const name = report.reportId === 'pack' ? `procurement-report-${report.period}` : report.reportId;
  const dates = report.startDate === report.endDate ? report.startDate : `${report.startDate}-to-${report.endDate}`;
  return `${name}-${report.reportId === 'pack' ? report.startDate : dates}${scope}.${extension}`;
}
