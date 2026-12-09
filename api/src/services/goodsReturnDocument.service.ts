/**
 * The Goods Return Note.
 *
 * The third piece of stores paperwork beside the GRV and the issue note: the
 * GRV evidences goods arriving (and what was refused), this evidences the
 * refused goods leaving again. Whoever takes them signs it, so there is no
 * later argument about what went back and when.
 *
 * Layout deliberately follows printGrv and the issue note so the set reads as
 * one family.
 */

import PDFDocument from 'pdfkit';
import { GOODS_RETURN_METHOD_LABELS, type GoodsReturnMethod } from '@fossil/shared';

import { drawLetterhead } from '../lib/pdfLetterhead.js';
import { getDocumentBranding, type DocumentBranding } from './sbuSettings.service.js';

const MARGIN = 45;
const ACCENT = '#b45309';
const MUTED = '#6b7280';
const LINE = '#d1d5db';

const fullName = (user: any): string =>
  user && (user.firstName || user.lastName)
    ? `${user.firstName || ''} ${user.lastName || ''}`.trim()
    : '';

const formatRole = (role?: string): string =>
  role ? role.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '';

const formatDate = (value?: Date | string | null): string =>
  value ? new Date(value).toLocaleDateString('en-ZA', { day: '2-digit', month: 'short', year: 'numeric' }) : '';

const formatDateTime = (value?: Date | string | null): string =>
  value
    ? `${formatDate(value)} ${new Date(value).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' })}`
    : '';

/** A quantity without floating-point dust. */
const tidy = (n: number): number => Math.round(n * 1000) / 1000;

/** Two-column key/value block used for the header meta panels. */
function metaPanel(doc: any, x: number, width: number, rows: Array<[string, string]>): number {
  let y = doc.y;
  rows.forEach(([label, value]) => {
    doc.fontSize(8).fillColor(MUTED).text(label.toUpperCase(), x, y, { width });
    y = doc.y;
    doc.fontSize(10).fillColor('#111827').text(value || '—', x, y, { width });
    y = doc.y + 6;
  });
  return y;
}

/**
 * Signature block with a ruled line for a wet signature. `ruleY` pins the rule
 * to a shared baseline so the three blocks line up whatever each one carries.
 */
function signatureBlock(
  doc: any,
  x: number,
  y: number,
  width: number,
  title: string,
  rows: Array<[string, string]>,
  ruleY: number
): number {
  doc.fontSize(9).fillColor(ACCENT).text(title.toUpperCase(), x, y, { width });
  let cursor = doc.y + 4;

  rows.forEach(([label, value]) => {
    doc.fontSize(8).fillColor(MUTED).text(label, x, cursor, { width });
    cursor = doc.y;
    doc.fontSize(9.5).fillColor('#111827').text(value || '—', x, cursor, { width });
    cursor = doc.y + 3;
  });

  const lineY = Math.max(ruleY, cursor + 16);
  doc.moveTo(x, lineY).lineTo(x + width, lineY).strokeColor(LINE).lineWidth(0.8).stroke();
  doc.fontSize(7.5).fillColor(MUTED).text('Signature / Date', x, lineY + 3, { width });

  return doc.y;
}

/**
 * Draw one return's note onto an existing document.
 *
 * `delivery` carries purchaseOrder (poNumber and line units), supplier,
 * receivedAtSite and returns.recordedBy populated; `entry` is the return on it
 * being printed. Takes the doc rather than creating one so the HTTP handler can
 * stream straight to the response.
 */
export function buildGoodsReturnNotePdf(doc: any, delivery: any, entry: any, branding: DocumentBranding): void {
  const pageWidth = doc.page.width - MARGIN * 2;
  const colWidth = (pageWidth - 20) / 2;
  const noteNumber = entry.returnNumber || 'RTS-DRAFT';
  const po = delivery.purchaseOrder;
  const collected = entry.method === 'supplier_collected';

  // ── Header ──
  drawLetterhead(doc, branding, MARGIN, MARGIN, pageWidth);
  doc.fontSize(18).fillColor(ACCENT).text('GOODS RETURN NOTE', MARGIN, doc.y + 2);
  doc.fontSize(9).fillColor(MUTED).text(`Return Note No. ${noteNumber}`, MARGIN, doc.y + 2);

  const headerBottom = doc.y + 10;
  doc.moveTo(MARGIN, headerBottom).lineTo(MARGIN + pageWidth, headerBottom)
    .strokeColor(ACCENT).lineWidth(2).stroke();

  // ── Meta panels ──
  doc.y = headerBottom + 12;
  const metaTop = doc.y;

  const leftBottom = metaPanel(doc, MARGIN, colWidth, [
    ['Returned To (Supplier)', delivery.supplier?.companyName || '—'],
    ['Purchase Order', po?.poNumber || '—'],
    ['Rejected On GRV', delivery.grvNumber || '—'],
    ['Supplier Delivery Note', delivery.deliveryNoteNumber || '—']
  ]);

  doc.y = metaTop;
  const rightBottom = metaPanel(doc, MARGIN + colWidth + 20, colWidth, [
    ['Date Returned', formatDate(entry.returnedAt)],
    ['Returned From', delivery.receivedAtSite?.name || '—'],
    ['How', GOODS_RETURN_METHOD_LABELS[entry.method as GoodsReturnMethod] || String(entry.method || '—')],
    ['Return Deadline', formatDate(delivery.returnDeadline) || '—']
  ]);

  doc.y = Math.max(leftBottom, rightBottom) + 6;

  // ── Items table ──
  doc.fontSize(10).fillColor(ACCENT).text('REJECTED GOODS RETURNED', MARGIN, doc.y);
  doc.y += 4;

  const cols = [
    { label: '#', width: 24 },
    { label: 'Description', width: pageWidth - 24 - 70 - 80 - 80 },
    { label: 'Rejected', width: 70 },
    { label: 'Returned now', width: 80 },
    { label: 'Still to return', width: 80 }
  ];

  const drawTableHeader = () => {
    const y = doc.y;
    doc.rect(MARGIN, y, pageWidth, 18).fillColor('#fef3c7').fill();
    let x = MARGIN;
    cols.forEach((col) => {
      doc.fontSize(8).fillColor('#78350f').text(col.label.toUpperCase(), x + 4, y + 5, {
        width: col.width - 8
      });
      x += col.width;
    });
    doc.y = y + 18;
  };

  drawTableHeader();

  // What had gone back on each line once this return was recorded: the
  // returns before it plus this one. Later returns are left out, so a note
  // printed again always reads as it did the day it was signed.
  const returnedByLine = new Map<string, number>();
  for (const earlier of delivery.returns || []) {
    for (const line of earlier.items || []) {
      const key = String(line.deliveryItem);
      returnedByLine.set(key, (returnedByLine.get(key) || 0) + (Number(line.quantity) || 0));
    }
    if (String(earlier._id) === String(entry._id)) break;
  }

  (entry.items || []).forEach((line: any, index: number) => {
    // Page break with repeated header
    if (doc.y > doc.page.height - 200) {
      doc.addPage();
      doc.y = MARGIN;
      drawTableHeader();
    }

    const deliveryLine = (delivery.items || []).find((item: any) => String(item._id) === String(line.deliveryItem));
    const poItem = (po?.items || []).find((item: any) => String(item._id) === String(line.poItem || deliveryLine?.poItem));
    const unit = poItem?.unit ? ` ${poItem.unit}` : '';
    const rejected = Number(deliveryLine?.quantityRejected) || 0;
    const left = Math.max(0, tidy(rejected - (returnedByLine.get(String(line.deliveryItem)) || 0)));
    const rowY = doc.y;

    const values = [
      String(index + 1),
      line.description || deliveryLine?.description || '—',
      `${tidy(rejected)}${unit}`,
      `${tidy(Number(line.quantity) || 0)}${unit}`,
      `${left}${unit}`
    ];

    let x = MARGIN;
    let maxY = rowY;
    cols.forEach((col, i) => {
      doc.fontSize(9).fillColor('#111827').text(values[i], x + 4, rowY + 5, { width: col.width - 8 });
      maxY = Math.max(maxY, doc.y);
      x += col.width;
    });

    const rowBottom = maxY + 5;
    doc.moveTo(MARGIN, rowBottom).lineTo(MARGIN + pageWidth, rowBottom)
      .strokeColor(LINE).lineWidth(0.5).stroke();
    doc.y = rowBottom;

    if (deliveryLine?.rejectionReason) {
      doc.fontSize(8).fillColor('#b91c1c')
        .text(`Rejection reason: ${deliveryLine.rejectionReason}`, MARGIN + 28, doc.y + 3, { width: pageWidth - 32 });
      doc.y += 3;
    }
  });

  // ── Notes ──
  if (entry.notes) {
    doc.y += 10;
    doc.fontSize(9).fillColor(ACCENT).text('NOTES', MARGIN, doc.y);
    doc.fontSize(9).fillColor('#111827').text(entry.notes, MARGIN, doc.y + 2, { width: pageWidth });
  }

  doc.y += 10;
  doc.fontSize(8).fillColor(MUTED).text(
    'These goods were rejected on receipt and never taken into stock. By signing, the person taking them ' +
      'confirms the quantities above have left the site in their care.',
    MARGIN,
    doc.y,
    { width: pageWidth }
  );

  // ── Signatories ──
  // Keep the three signature blocks together on one page.
  const SIGN_BLOCK_HEIGHT = 150;
  if (doc.y > doc.page.height - SIGN_BLOCK_HEIGHT - MARGIN) {
    doc.addPage();
    doc.y = MARGIN;
  } else {
    doc.y += 20;
  }

  const signTop = doc.y;
  doc.moveTo(MARGIN, signTop).lineTo(MARGIN + pageWidth, signTop)
    .strokeColor(LINE).lineWidth(1).stroke();

  const signY = signTop + 12;
  const signWidth = (pageWidth - 30) / 3;
  const ruleY = signY + 110;

  signatureBlock(doc, MARGIN, signY, signWidth, 'Released by (Stores)', [
    ['Name', fullName(entry.recordedBy)],
    ['Designation', formatRole(entry.recordedBy?.role)],
    ['Recorded', formatDateTime(entry.recordedAt)]
  ], ruleY);

  // The person the note is for: the supplier's driver when they collected, or
  // whoever took delivery at the supplier when the goods were carried back.
  signatureBlock(doc, MARGIN + signWidth + 15, signY, signWidth, collected ? 'Collected by (Supplier)' : 'Received by (Supplier)', [
    ['Name', entry.takenBy?.name || ''],
    ['ID Number', entry.takenBy?.idNumber || ''],
    ['Vehicle Reg.', entry.takenBy?.vehicleRegistration || '']
  ], ruleY);

  // Goods leaving site pass the gate; left blank to be filled in by hand.
  signatureBlock(doc, MARGIN + (signWidth + 15) * 2, signY, signWidth, 'Security / gate check', [
    ['Name', ''],
    ['Date', '']
  ], ruleY);

  // ── Footer on every page ──
  // Capture the count first — the loop must not observe pages it adds itself.
  const range = doc.bufferedPageRange();
  const totalPages = range.count;
  const generatedAt = formatDateTime(new Date());

  for (let i = 0; i < totalPages; i++) {
    doc.switchToPage(range.start + i);
    // Text drawn below the bottom margin makes pdfkit append a blank page.
    // Drop the margin for the write, then restore it.
    const bottomMargin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.fontSize(7.5).fillColor(MUTED).text(
      `${branding.legalName} — Goods Return Note ${noteNumber}   |   Page ${i + 1} of ${totalPages}   |   Generated ${generatedAt}`,
      MARGIN,
      doc.page.height - 32,
      { width: pageWidth, align: 'center', lineBreak: false }
    );
    doc.page.margins.bottom = bottomMargin;
  }
}

/** Render a return's note to a buffer, for attaching or storing. */
export async function renderGoodsReturnNotePdfBuffer(delivery: any, entry: any): Promise<Buffer> {
  const branding = await getDocumentBranding();
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: MARGIN, bufferPages: true });
      const chunks: Buffer[] = [];

      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      buildGoodsReturnNotePdf(doc, delivery, entry, branding);
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}
