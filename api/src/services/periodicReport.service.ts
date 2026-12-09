import { getCategoryName } from '@fossil/shared';
import {
  PurchaseRequisition,
  PurchaseOrder,
  Delivery,
  Invoice,
  Payment,
  Quotation,
  RFQ,
  SupplierProfile,
  SupplierEvaluation,
  Inventory,
  Department,
  Site
} from '../models/index.js';
import { withLiveItem, isLowExpr, isOutExpr, effectiveLevelExpr } from '../lib/stockLevels.js';
import { currentBaseCurrency, getSbu } from '../tenancy/sbuContext.js';
import { getDocumentBranding } from './sbuSettings.service.js';

/**
 * The daily, weekly and monthly procurement reports.
 *
 * One builder serves every way a report is read: the Reports page, the PDF,
 * the Excel download and the scheduled email. It returns plain sections (a
 * title, columns and rows), so each of those only lays the same content out.
 *
 * What goes in follows the procurement department's list (requests without a
 * specification, approval delays, processing time, deliveries per order and
 * supplier, spend per category, site and vehicle or machine, paid orders,
 * orders delivered on credit, goods returned, invoices posted by Finance,
 * savings and a supplier ranking on delivery and cost), grouped under spend
 * and orders; approvals and delays; deliveries, invoices and payments; and
 * stock and suppliers.
 */

export type ReportPeriod = 'daily' | 'weekly' | 'monthly';
export const REPORT_PERIODS: readonly ReportPeriod[] = ['daily', 'weekly', 'monthly'];

export type ColumnFormat = 'text' | 'number' | 'money' | 'duration' | 'date' | 'datetime' | 'percent';
export interface ReportColumn {
  key: string;
  label: string;
  format?: ColumnFormat;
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
  /** Department names, for a department report. */
  departments?: string[];
  departmentIds?: string[];
}
export interface PeriodicReport {
  period: ReportPeriod;
  title: string;
  label: string;
  /** First and last day of the period, as local dates (YYYY-MM-DD), the last inclusive. */
  startDate: string;
  endDate: string;
  from: string;
  to: string;
  generatedAt: string;
  timeZone: string;
  organisation: { code: string; name: string; legalName: string; currency: string };
  scope: ReportScope;
  summary: Array<{ key: string; label: string; value: number; format: ColumnFormat }>;
  groups: ReportGroup[];
  /** Anything happened in the period, or anything is waiting. A daily email is skipped without it. */
  hasActivity: boolean;
}

// ─── Periods ──────────────────────────────────────────────────────────────

/**
 * Every organisation is in Zimbabwe, South Africa or Eswatini, all on UTC+2
 * all year with no daylight saving, so a fixed offset gives the local day.
 */
export const REPORT_TIME_ZONE = 'Africa/Harare';
const OFFSET_MS = 2 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The local calendar date (YYYY-MM-DD) of an instant. */
export function localDate(at: Date = new Date()): string {
  return new Date(at.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}

/** The local hour (0 to 23) of an instant. */
export function localHour(at: Date = new Date()): number {
  return new Date(at.getTime() + OFFSET_MS).getUTCHours();
}

export function isLocalDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Midnight at the start of a local date, as an instant. */
function startOf(date: string): Date {
  return new Date(Date.parse(`${date}T00:00:00Z`) - OFFSET_MS);
}

function spoken(date: string, withWeekday = false): string {
  const d = new Date(`${date}T00:00:00Z`);
  const text = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  return withWeekday ? `${WEEKDAYS[d.getUTCDay()]} ${text}` : text;
}

export interface PeriodWindow {
  period: ReportPeriod;
  startDate: string;
  endDate: string;
  from: Date;
  to: Date;
  label: string;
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
  const endDate = addDays(next, -1);
  const label =
    period === 'daily'
      ? spoken(start, true)
      : period === 'weekly'
        ? `${spoken(start).replace(/ \d{4}$/, start.slice(0, 4) === endDate.slice(0, 4) ? '' : ` ${start.slice(0, 4)}`)} to ${spoken(endDate)}`
        : `${MONTHS[Number(start.slice(5, 7)) - 1]} ${start.slice(0, 4)}`;
  return { period, startDate: start, endDate, from: startOf(start), to: startOf(next), label };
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

// ─── Formatting, shared by the PDF and the email ─────────────────────────

/** "35 min", "5.2 hours", "3.4 days". */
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

// ─── Helpers ──────────────────────────────────────────────────────────────

/** The status words the screens use. */
const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  pending_hod: 'Pending HOD approval',
  stores_review: 'Stores review',
  fulfilled: 'Fulfilled from stock',
  pending_acceptance: 'Pending acceptance',
  accepted: 'Accepted',
  sourcing: 'Sourcing',
  quoted: 'Quoted',
  ordered: 'Ordered',
  completed: 'Completed',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
  active: 'Active',
  pending: 'Pending',
  suspended: 'Suspended',
  dormant: 'Dormant',
  blacklisted: 'Blacklisted'
};
const statusLabel = (status: unknown): string => {
  const s = String(status || '');
  return STATUS_LABELS[s] || (s.charAt(0).toUpperCase() + s.slice(1)).replace(/_/g, ' ');
};

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const hoursBetween = (a?: Date | string | null, b?: Date | string | null): number | null => {
  if (!a || !b) return null;
  const ms = new Date(b).getTime() - new Date(a).getTime();
  return Number.isFinite(ms) && ms >= 0 ? Math.round((ms / 3_600_000) * 10) / 10 : null;
};
const idOf = (v: any): string => String(v?._id ?? v ?? '');
const nameOf = (u: any): string => [u?.firstName, u?.lastName].filter(Boolean).join(' ');
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

function within(at: unknown, w: PeriodWindow): boolean {
  if (!at) return false;
  const t = new Date(at as string).getTime();
  return t >= w.from.getTime() && t < w.to.getTime();
}

function firstHistory(history: any[] | undefined, action: string): Date | undefined {
  const hit = (history || []).find((h) => h?.action === action && h?.timestamp);
  return hit ? new Date(hit.timestamp) : undefined;
}

/** An order line's category, site and vehicle or machine, read from its requisition. */
function lineContext(poItem: any, requisition: any) {
  const lines: any[] = requisition?.items || [];
  const key = text(poItem?.description).toLowerCase();
  const match = lines.find((l) => text(l?.description).toLowerCase() === key);
  const categories = Array.from(new Set(lines.map((l) => text(l?.category)).filter(Boolean)));
  const code = text(match?.category) || (categories.length === 1 ? categories[0] : '');
  const eq = match?.equipment || {};
  const machine = text(eq.plantNumber) || text(eq.registrationNumber);
  return {
    category: code ? getCategoryName(code) || code : 'Not categorised',
    machine: machine
      ? `${machine}${[text(eq.make), text(eq.model)].filter(Boolean).length ? ` (${[text(eq.make), text(eq.model)].filter(Boolean).join(' ')})` : ''}`
      : ''
  };
}

function addTo(map: Map<string, any>, key: string, init: () => any, apply: (row: any) => void) {
  if (!map.has(key)) map.set(key, init());
  apply(map.get(key));
}

const byValueDesc = (a: any, b: any) => (b.value || 0) - (a.value || 0);

function limited(rows: any[], max: number): { rows: any[]; shownOf?: number } {
  return rows.length > max ? { rows: rows.slice(0, max), shownOf: rows.length } : { rows };
}

function sumOf(rows: any[], key: string): number {
  return round2(rows.reduce((s, r) => s + (Number(r[key]) || 0), 0));
}

// ─── The report ───────────────────────────────────────────────────────────

export interface BuildOptions {
  period: ReportPeriod;
  date: string;
  scope: ReportScope;
  now?: Date;
}

export async function buildPeriodicReport(options: BuildOptions): Promise<PeriodicReport> {
  const now = options.now || new Date();
  const w = periodWindow(options.period, options.date);
  const scope = options.scope;
  const departmentScoped = scope.kind === 'department';
  const currency = currentBaseCurrency();
  const sbu = getSbu();
  const branding = await getDocumentBranding();

  // A department report follows that department's requisitions, and through
  // them its orders, deliveries, invoices and payments.
  const deptIds = departmentScoped ? scope.departmentIds || [] : [];
  const reqScope: Record<string, unknown> = departmentScoped ? { department: { $in: deptIds } } : {};
  const scopedReqIds = departmentScoped
    ? (await PurchaseRequisition.find({ ...reqScope, isDeleted: { $ne: true } }).distinct('_id')).map(String)
    : null;
  const poScope: Record<string, unknown> = scopedReqIds ? { purchaseRequisition: { $in: scopedReqIds } } : {};
  const scopedPoIds = scopedReqIds
    ? (await PurchaseOrder.find({ ...poScope, isDeleted: { $ne: true } }).distinct('_id')).map(String)
    : null;
  const byPo: Record<string, unknown> = scopedPoIds ? { purchaseOrder: { $in: scopedPoIds } } : {};

  const departments = new Map<string, string>(
    (await Department.find({}).select('name').lean()).map((d: any) => [String(d._id), d.name])
  );
  const sites = new Map<string, string>((await Site.find({}).select('name').lean()).map((s: any) => [String(s._id), s.name]));

  // ── Orders approved in the period: the spend ──
  const approvedStatuses = ['approved', 'issued', 'partially_received', 'completed'];
  const approvedCandidates = await PurchaseOrder.find({
    ...poScope,
    isDeleted: { $ne: true },
    status: { $in: approvedStatuses },
    $or: [
      { financeApprovedAt: { $gte: w.from, $lt: w.to } },
      { cooApprovedAt: { $gte: w.from, $lt: w.to } },
      { issuedAt: { $gte: w.from, $lt: w.to } }
    ]
  })
    .populate('supplier', 'companyName')
    .populate('purchaseRequisition', 'requisitionNumber title department site items estimatedTotal createdAt statusHistory')
    .lean();
  const approvedAtOf = (po: any): Date | undefined =>
    (po.requiresCooApproval ? po.cooApprovedAt : po.financeApprovedAt) || po.cooApprovedAt || po.financeApprovedAt || po.issuedAt;
  const approved = approvedCandidates.filter((po: any) => within(approvedAtOf(po), w));
  const subtotalOf = (po: any) => round2(po.subtotal ?? (po.totalAmount || 0) - (po.vatAmount || 0));

  const byDept = new Map<string, any>();
  const bySite = new Map<string, any>();
  const bySupplier = new Map<string, any>();
  const byCategory = new Map<string, any>();
  const byMachine = new Map<string, any>();
  for (const po of approved as any[]) {
    const req = po.purchaseRequisition || {};
    const value = subtotalOf(po);
    const dept = departments.get(idOf(req.department)) || 'No department';
    const site = sites.get(idOf(po.deliverToSite)) || sites.get(idOf(req.site)) || 'No site given';
    const supplier = po.supplier?.companyName || 'Unknown supplier';
    addTo(byDept, dept, () => ({ name: dept, orders: 0, value: 0 }), (r) => { r.orders += 1; r.value += value; });
    addTo(bySite, site, () => ({ name: site, orders: 0, value: 0 }), (r) => { r.orders += 1; r.value += value; });
    addTo(bySupplier, supplier, () => ({ name: supplier, orders: 0, value: 0 }), (r) => { r.orders += 1; r.value += value; });
    for (const item of po.items || []) {
      const ctx = lineContext(item, req);
      const lineValue = round2(item.totalPrice ?? (item.quantity || 0) * (item.unitPrice || 0));
      addTo(byCategory, ctx.category, () => ({ name: ctx.category, lines: 0, value: 0 }), (r) => { r.lines += 1; r.value += lineValue; });
      if (ctx.machine) {
        addTo(byMachine, ctx.machine, () => ({ name: ctx.machine, lines: 0, value: 0 }), (r) => { r.lines += 1; r.value += lineValue; });
      }
    }
  }
  const finish = (m: Map<string, any>) => Array.from(m.values()).map((r) => ({ ...r, value: round2(r.value) })).sort(byValueDesc);
  const spendTotal = round2(approved.reduce((s: number, po: any) => s + subtotalOf(po), 0));

  // ── Orders raised in the period, savings and processing time ──
  const raised = await PurchaseOrder.find({ ...poScope, isDeleted: { $ne: true }, createdAt: { $gte: w.from, $lt: w.to } })
    .populate('supplier', 'companyName')
    .populate('purchaseRequisition', 'requisitionNumber title department items estimatedTotal createdAt statusHistory')
    .sort({ createdAt: 1 })
    .lean();

  const rfqIds = Array.from(new Set((raised as any[]).map((po) => idOf(po.rfq)).filter(Boolean)));
  const ordersPerRfq = new Map<string, number>();
  if (rfqIds.length) {
    const counts = await PurchaseOrder.aggregate([
      { $match: { rfq: { $in: (raised as any[]).map((po) => po.rfq).filter(Boolean) }, isDeleted: { $ne: true }, status: { $ne: 'cancelled' } } },
      { $group: { _id: '$rfq', n: { $sum: 1 } } }
    ]);
    for (const c of counts) ordersPerRfq.set(String(c._id), c.n);
  }
  const quotesByRfq = new Map<string, any[]>();
  if (rfqIds.length) {
    const quotes = await Quotation.find({
      rfq: { $in: (raised as any[]).map((po) => po.rfq).filter(Boolean) },
      status: { $in: ['submitted', 'under_review', 'accepted', 'rejected'] },
      isDeleted: { $ne: true }
    })
      .select('rfq subtotal totalAmount vatAmount')
      .lean();
    for (const q of quotes as any[]) {
      const k = idOf(q.rfq);
      if (!quotesByRfq.has(k)) quotesByRfq.set(k, []);
      quotesByRfq.get(k)!.push(q);
    }
  }

  const savingsRows: any[] = [];
  const processingRows: any[] = [];
  for (const po of raised as any[]) {
    const req = po.purchaseRequisition || {};
    const awarded = subtotalOf(po);
    // Savings are worked out only where the order is the whole award, so the
    // estimate and the competing quotations cover the same goods.
    const single = po.rfq && (ordersPerRfq.get(idOf(po.rfq)) || 0) === 1;
    const quotes = single ? quotesByRfq.get(idOf(po.rfq)) || [] : [];
    const quoteValues = quotes.map((q: any) => round2(q.subtotal ?? (q.totalAmount || 0) - (q.vatAmount || 0))).filter((v) => v > 0);
    const average = quoteValues.length ? round2(quoteValues.reduce((s, v) => s + v, 0) / quoteValues.length) : null;
    const estimate = single && req.estimatedTotal > 0 ? round2(req.estimatedTotal) : null;
    savingsRows.push({
      po: po.poNumber,
      supplier: po.supplier?.companyName || '',
      quotes: quoteValues.length || null,
      estimate,
      average,
      awarded,
      vsEstimate: estimate !== null ? round2(estimate - awarded) : null,
      vsAverage: average !== null ? round2(average - awarded) : null
    });
    const requested = firstHistory(req.statusHistory, 'submitted') || req.createdAt;
    processingRows.push({
      po: po.poNumber,
      requisition: req.requisitionNumber || '',
      title: req.title || '',
      department: departments.get(idOf(req.department)) || '',
      requested,
      ordered: po.createdAt,
      duration: hoursBetween(requested, po.createdAt)
    });
  }
  const savedEstimate = sumOf(savingsRows.filter((r) => r.vsEstimate !== null), 'vsEstimate');
  const savedAverage = sumOf(savingsRows.filter((r) => r.vsAverage !== null), 'vsAverage');
  const processingKnown = processingRows.filter((r) => r.duration !== null);
  const averageProcessing = processingKnown.length
    ? Math.round((processingKnown.reduce((s, r) => s + r.duration, 0) / processingKnown.length) * 10) / 10
    : null;

  // ── Requisitions submitted in the period, and those without specifications ──
  const submittedReqs = (
    await PurchaseRequisition.find({
      ...reqScope,
      isDeleted: { $ne: true },
      status: { $ne: 'draft' },
      createdAt: { $lt: w.to },
      updatedAt: { $gte: w.from }
    })
      .populate('requestedBy', 'firstName lastName')
      .lean()
  ).filter((r: any) => within(firstHistory(r.statusHistory, 'submitted') || r.createdAt, w));
  const missingSpecRows = (submittedReqs as any[])
    .filter((r) => !r.restock)
    .map((r) => {
      const lines: any[] = r.items || [];
      // A catalogue item is specified by the catalogue; a typed-in line needs its own.
      const bare = lines.filter((l) => !l.item && !text(l.specification) && !text(l.specifications));
      return {
        requisition: r.requisitionNumber,
        title: r.title,
        department: departments.get(idOf(r.department)) || '',
        requestedBy: nameOf(r.requestedBy),
        lines: `${bare.length} of ${lines.length}`,
        missing: bare.length,
        status: statusLabel(r.status)
      };
    })
    .filter((r) => r.missing > 0)
    .map(({ missing: _m, ...r }) => r);

  // ── Approval times for steps completed in the period ──
  type Stage = { stage: string; hours: number[] };
  const stages: Stage[] = [
    'Department head approval', 'Stores review', 'Procurement acceptance', 'Sourcing to order',
    'Head of Procurement, order', 'Finance, order', 'COO, order', 'Finance, invoice'
  ].map((stage) => ({ stage, hours: [] }));
  const push = (i: number, h: number | null) => { if (h !== null) stages[i].hours.push(h); };

  const reqsMoved = await PurchaseRequisition.find({
    ...reqScope,
    isDeleted: { $ne: true },
    $or: [{ hodApprovedAt: { $gte: w.from, $lt: w.to } }, { storesReviewedAt: { $gte: w.from, $lt: w.to } }, { updatedAt: { $gte: w.from } }]
  })
    .select('hodApprovedAt storesReviewedAt statusHistory createdAt')
    .lean();
  for (const r of reqsMoved as any[]) {
    const submitted = firstHistory(r.statusHistory, 'submitted') || r.createdAt;
    const accepted = firstHistory(r.statusHistory, 'accepted');
    if (within(r.hodApprovedAt, w)) push(0, hoursBetween(submitted, r.hodApprovedAt));
    if (within(r.storesReviewedAt, w)) push(1, hoursBetween(r.hodApprovedAt || submitted, r.storesReviewedAt));
    if (accepted && within(accepted, w)) push(2, hoursBetween(r.storesReviewedAt, accepted));
  }
  for (const po of raised as any[]) {
    push(3, hoursBetween(firstHistory(po.purchaseRequisition?.statusHistory, 'accepted'), po.createdAt));
  }
  const posMoved = await PurchaseOrder.find({
    ...poScope,
    isDeleted: { $ne: true },
    $or: [
      { procHodApprovedAt: { $gte: w.from, $lt: w.to } },
      { financeApprovedAt: { $gte: w.from, $lt: w.to } },
      { cooApprovedAt: { $gte: w.from, $lt: w.to } }
    ]
  })
    .select('procHodApprovedAt financeApprovedAt cooApprovedAt approvalHistory createdAt')
    .lean();
  for (const po of posMoved as any[]) {
    const submitted = firstHistory(po.approvalHistory, 'submitted') || po.createdAt;
    if (within(po.procHodApprovedAt, w)) push(4, hoursBetween(submitted, po.procHodApprovedAt));
    if (within(po.financeApprovedAt, w)) push(5, hoursBetween(po.procHodApprovedAt || submitted, po.financeApprovedAt));
    if (within(po.cooApprovedAt, w)) push(6, hoursBetween(po.financeApprovedAt, po.cooApprovedAt));
  }
  const invoicesPosted = await Invoice.find({ ...byPo, isDeleted: { $ne: true }, approvedAt: { $gte: w.from, $lt: w.to } })
    .populate('supplier', 'companyName')
    .populate('purchaseOrder', 'poNumber')
    .populate('approvedBy', 'firstName lastName')
    .sort({ approvedAt: 1 })
    .lean();
  for (const inv of invoicesPosted as any[]) push(7, hoursBetween(inv.createdAt, inv.approvedAt));
  const stageRows = stages
    .filter((s) => s.hours.length)
    .map((s) => ({
      stage: s.stage,
      completed: s.hours.length,
      average: Math.round((s.hours.reduce((a, b) => a + b, 0) / s.hours.length) * 10) / 10,
      longest: Math.max(...s.hours)
    }));

  // ── Waiting now ──
  const waiting: any[] = [];
  const openReqs = await PurchaseRequisition.find({
    ...reqScope,
    isDeleted: { $ne: true },
    status: { $in: ['pending_hod', 'stores_review', 'pending_acceptance', 'accepted'] }
  })
    .select('requisitionNumber title department status hodApprovedAt storesReviewedAt statusHistory createdAt')
    .lean();
  const reqStage: Record<string, string> = {
    pending_hod: 'Department head approval',
    stores_review: 'Stores review',
    pending_acceptance: 'Procurement acceptance',
    accepted: 'Procurement: put out to quote'
  };
  for (const r of openReqs as any[]) {
    const submitted = firstHistory(r.statusHistory, 'submitted') || r.createdAt;
    const since =
      r.status === 'pending_hod' ? submitted
        : r.status === 'stores_review' ? r.hodApprovedAt || submitted
          : r.status === 'pending_acceptance' ? r.storesReviewedAt || r.hodApprovedAt || submitted
            : firstHistory(r.statusHistory, 'accepted') || r.storesReviewedAt || submitted;
    waiting.push({
      stage: reqStage[r.status],
      reference: r.requisitionNumber,
      title: r.title,
      department: departments.get(idOf(r.department)) || '',
      since,
      waiting: hoursBetween(since, now)
    });
  }
  if (!departmentScoped) {
    const awaitingAward = await RFQ.find({ isDeleted: { $ne: true }, status: { $in: ['closed', 'evaluating'] } })
      .select('rfqNumber title closedAt hodSelection pmAuthorization updatedAt')
      .lean();
    for (const rfq of awaitingAward as any[]) {
      const authorised = Boolean(rfq.pmAuthorization?.quotation);
      const selected = Boolean(rfq.hodSelection?.quotation);
      const since = authorised
        ? rfq.pmAuthorization?.authorizedAt || rfq.updatedAt
        : selected
          ? rfq.hodSelection?.approvedAt || rfq.updatedAt
          : rfq.closedAt || rfq.updatedAt;
      waiting.push({
        stage: authorised
          ? 'Procurement: accept and raise the order'
          : selected
            ? 'Head of Procurement: authorise award'
            : 'Procurement: select the winner',
        reference: rfq.rfqNumber,
        title: rfq.title,
        department: '',
        since,
        waiting: hoursBetween(since, now)
      });
    }
  }
  const openPos = await PurchaseOrder.find({
    ...poScope,
    isDeleted: { $ne: true },
    status: { $in: ['pending_hod', 'pending_dept_hod', 'pending_proc_hod', 'pending_finance', 'pending_coo', 'pending_approvals'] }
  })
    .populate('supplier', 'companyName')
    .select('poNumber supplier status procHodApprovedAt financeApprovedAt approvalHistory createdAt')
    .lean();
  for (const po of openPos as any[]) {
    const submitted = firstHistory(po.approvalHistory, 'submitted') || po.createdAt;
    const stage =
      po.status === 'pending_finance' ? 'Finance: approve order' : po.status === 'pending_coo' ? 'COO: approve order' : 'Head of Procurement: approve order';
    const since = po.status === 'pending_finance' ? po.procHodApprovedAt || submitted : po.status === 'pending_coo' ? po.financeApprovedAt || submitted : submitted;
    waiting.push({ stage, reference: po.poNumber, title: po.supplier?.companyName || '', department: '', since, waiting: hoursBetween(since, now) });
  }
  const openInvoices = await Invoice.find({ ...byPo, isDeleted: { $ne: true }, status: { $in: ['submitted', 'variance'] } })
    .populate('supplier', 'companyName')
    .select('invoiceNumber supplier status createdAt')
    .lean();
  for (const inv of openInvoices as any[]) {
    waiting.push({
      stage: inv.status === 'variance' ? 'Finance: invoice with a variance' : 'Finance: match and approve invoice',
      reference: inv.invoiceNumber,
      title: inv.supplier?.companyName || '',
      department: '',
      since: inv.createdAt,
      waiting: hoursBetween(inv.createdAt, now)
    });
  }
  waiting.sort((a, b) => (b.waiting || 0) - (a.waiting || 0));

  // ── Deliveries, returns ──
  const grvs = (
    await Delivery.find({
      ...byPo,
      isDeleted: { $ne: true },
      status: { $ne: 'pending' },
      $or: [{ receivedAt: { $gte: w.from, $lt: w.to } }, { receivedAt: { $exists: false }, createdAt: { $gte: w.from, $lt: w.to } }]
    })
      .populate('supplier', 'companyName')
      .populate('purchaseOrder', 'poNumber items expectedDeliveryDate')
      .sort({ receivedAt: 1, createdAt: 1 })
      .lean()
  ) as any[];
  const deliveryRows: any[] = [];
  const returnRows: any[] = [];
  const perSupplier = new Map<string, any>();
  for (const grv of grvs) {
    const po = grv.purchaseOrder || {};
    const prices = new Map<string, number>((po.items || []).map((i: any) => [String(i._id), Number(i.unitPrice) || 0]));
    let received = 0;
    let rejected = 0;
    let value = 0;
    for (const line of grv.items || []) {
      const price = prices.get(idOf(line.poItem)) || 0;
      received += line.quantityReceived || 0;
      rejected += line.quantityRejected || 0;
      value += ((line.quantityReceived || 0) - (line.quantityRejected || 0)) * price;
      if ((line.quantityRejected || 0) > 0) {
        returnRows.push({
          grv: grv.grvNumber || '',
          date: grv.receivedAt || grv.createdAt,
          supplier: grv.supplier?.companyName || '',
          po: po.poNumber || '',
          item: line.description || '',
          quantity: line.quantityRejected,
          reason: line.rejectionReason || line.condition || '',
          value: round2(line.quantityRejected * price)
        });
      }
    }
    const deliveredOn = grv.deliveryDate || grv.receivedAt || grv.createdAt;
    const expected = po.expectedDeliveryDate || grv.expectedDeliveryDate;
    const onTime = expected ? new Date(deliveredOn).getTime() < startOf(addDays(localDate(new Date(expected)), 1)).getTime() : null;
    deliveryRows.push({
      grv: grv.grvNumber || '',
      date: grv.receivedAt || grv.createdAt,
      po: po.poNumber || '',
      supplier: grv.supplier?.companyName || '',
      received,
      rejected,
      onTime: onTime === null ? 'No date set' : onTime ? 'On time' : 'Late',
      value: round2(value)
    });
    const sup = grv.supplier?.companyName || 'Unknown supplier';
    addTo(perSupplier, sup, () => ({ name: sup, deliveries: 0, orders: new Set<string>(), late: 0, rejected: 0, value: 0 }), (r) => {
      r.deliveries += 1;
      r.orders.add(po.poNumber || '');
      if (onTime === false) r.late += 1;
      r.rejected += rejected;
      r.value += value;
    });
  }
  const supplierDeliveryRows = Array.from(perSupplier.values())
    .map((r) => ({ name: r.name, deliveries: r.deliveries, orders: r.orders.size, late: r.late, rejected: r.rejected, value: round2(r.value) }))
    .sort(byValueDesc);
  const returnsBySupplier = new Map<string, any>();
  for (const r of returnRows) {
    addTo(returnsBySupplier, r.supplier, () => ({ name: r.supplier, lines: 0, quantity: 0, value: 0 }), (x) => {
      x.lines += 1;
      x.quantity += r.quantity;
      x.value += r.value;
    });
  }

  // ── Delivered on credit: goods accepted, not yet fully paid ──
  const delivered = await PurchaseOrder.find({
    ...poScope,
    isDeleted: { $ne: true },
    status: { $in: ['partially_received', 'completed', 'issued'] },
    'items.quantityReceived': { $gt: 0 }
  })
    .populate('supplier', 'companyName')
    .select('poNumber supplier items subtotal vatAmount totalAmount totalPaid paymentTerms')
    .lean();
  const deliveredIds = (delivered as any[]).map((po) => po._id);
  const firstGrv = new Map<string, Date>();
  if (deliveredIds.length) {
    const firsts = await Delivery.aggregate([
      { $match: { purchaseOrder: { $in: deliveredIds }, isDeleted: { $ne: true }, status: { $ne: 'pending' } } },
      { $group: { _id: '$purchaseOrder', first: { $min: { $ifNull: ['$receivedAt', '$createdAt'] } } } }
    ]);
    for (const f of firsts) firstGrv.set(String(f._id), f.first);
  }
  const creditRows = (delivered as any[])
    .map((po) => {
      const goods = (po.items || []).reduce((s: number, i: any) => s + (i.quantityReceived || 0) * (i.unitPrice || 0), 0);
      const sub = po.subtotal || goods || 1;
      const deliveredValue = round2(goods * (1 + (po.vatAmount || 0) / sub));
      const paid = round2(po.totalPaid || 0);
      const first = firstGrv.get(String(po._id));
      return {
        po: po.poNumber,
        supplier: po.supplier?.companyName || '',
        firstDelivered: first,
        delivered: deliveredValue,
        paid,
        owed: round2(deliveredValue - paid),
        terms: po.paymentTerms || '',
        days: first ? Math.floor((now.getTime() - new Date(first).getTime()) / DAY_MS) : null
      };
    })
    .filter((r) => r.owed > 0.005 && r.firstDelivered && new Date(r.firstDelivered).getTime() < w.to.getTime())
    .sort((a, b) => (b.days || 0) - (a.days || 0));

  // ── Payments and paid orders per category ──
  const payments = await Payment.find({ isDeleted: { $ne: true }, status: { $ne: 'cancelled' }, paymentDate: { $gte: w.from, $lt: w.to } })
    .populate('supplier', 'companyName')
    .populate({
      path: 'invoices',
      select: 'invoiceNumber purchaseOrder totalAmount',
      populate: {
        path: 'purchaseOrder',
        select: 'poNumber items purchaseRequisition',
        populate: { path: 'purchaseRequisition', select: 'items' }
      }
    })
    .sort({ paymentDate: 1 })
    .lean();
  const paymentRows: any[] = [];
  const paidByCategory = new Map<string, any>();
  for (const p of payments as any[]) {
    const invoices = (p.invoices || []).filter((inv: any) => !scopedPoIds || scopedPoIds.includes(idOf(inv?.purchaseOrder)));
    if (!invoices.length) continue;
    const share = (p.invoices || []).length ? invoices.length / p.invoices.length : 1;
    const amount = round2((p.amount || 0) * share);
    paymentRows.push({
      payment: p.paymentNumber,
      date: p.paymentDate,
      supplier: p.supplier?.companyName || '',
      invoices: invoices.map((i: any) => i.invoiceNumber).join(', '),
      orders: invoices.map((i: any) => i.purchaseOrder?.poNumber).filter(Boolean).join(', '),
      method: String(p.paymentMethod || '').replace(/_/g, ' '),
      reference: p.reference || '',
      amount
    });
    // Each invoice's share of the payment is spread over its order's lines.
    const invoiceTotal = invoices.reduce((s: number, i: any) => s + (i.totalAmount || 0), 0) || invoices.length;
    for (const inv of invoices) {
      const part = amount * ((inv.totalAmount || 1) / invoiceTotal);
      const po = inv.purchaseOrder || {};
      const lines: any[] = po.items || [];
      const linesTotal = lines.reduce((s, l) => s + (l.totalPrice || 0), 0);
      if (!lines.length || !linesTotal) {
        addTo(paidByCategory, 'Not categorised', () => ({ name: 'Not categorised', value: 0 }), (r) => { r.value += part; });
        continue;
      }
      for (const l of lines) {
        const { category } = lineContext(l, po.purchaseRequisition);
        addTo(paidByCategory, category, () => ({ name: category, value: 0 }), (r) => { r.value += part * ((l.totalPrice || 0) / linesTotal); });
      }
    }
  }
  const paidTotal = sumOf(paymentRows, 'amount');

  const invoiceRows = (invoicesPosted as any[]).map((inv) => ({
    invoice: inv.invoiceNumber,
    supplierInvoice: inv.vendorInvoiceNumber || '',
    supplier: inv.supplier?.companyName || '',
    po: inv.purchaseOrder?.poNumber || '',
    approved: inv.approvedAt,
    by: nameOf(inv.approvedBy),
    match: inv.varianceOverride ? 'Approved with a variance' : 'Matched',
    amount: round2(inv.totalAmount || 0)
  }));

  // ── Supplier ranking, on delivery and cost (weeks and months) ──
  let rankingRows: any[] = [];
  if (!departmentScoped && options.period !== 'daily') {
    const ranking = new Map<string, any>();
    const supplierOf = (name: string) => {
      if (!ranking.has(name)) ranking.set(name, { name, deliveries: 0, dated: 0, onTime: 0, received: 0, rejected: 0, quotes: 0, priceIndex: [] as number[] });
      return ranking.get(name);
    };
    for (const grv of grvs) {
      const r = supplierOf(grv.supplier?.companyName || 'Unknown supplier');
      const row = deliveryRows.find((d) => d.grv === (grv.grvNumber || '') && d.po === (grv.purchaseOrder?.poNumber || ''));
      r.deliveries += 1;
      if (row && row.onTime !== 'No date set') {
        r.dated += 1;
        if (row.onTime === 'On time') r.onTime += 1;
      }
      r.received += row?.received || 0;
      r.rejected += row?.rejected || 0;
    }
    const closedRfqs = await RFQ.find({ isDeleted: { $ne: true }, closedAt: { $gte: w.from, $lt: w.to } }).select('_id').lean();
    if (closedRfqs.length) {
      const quotes = await Quotation.find({
        rfq: { $in: closedRfqs.map((r: any) => r._id) },
        status: { $in: ['submitted', 'under_review', 'accepted', 'rejected'] },
        isDeleted: { $ne: true }
      })
        .populate('supplier', 'companyName')
        .select('rfq supplier subtotal totalAmount vatAmount')
        .lean();
      const lowest = new Map<string, number>();
      const value = (q: any) => round2(q.subtotal ?? (q.totalAmount || 0) - (q.vatAmount || 0));
      for (const q of quotes as any[]) {
        const v = value(q);
        if (v > 0) lowest.set(idOf(q.rfq), Math.min(lowest.get(idOf(q.rfq)) ?? Infinity, v));
      }
      for (const q of quotes as any[]) {
        const v = value(q);
        const low = lowest.get(idOf(q.rfq));
        if (!(v > 0) || !low) continue;
        const r = supplierOf(q.supplier?.companyName || 'Unknown supplier');
        r.quotes += 1;
        r.priceIndex.push(v / low);
      }
    }
    const evaluations = await SupplierEvaluation.find({ status: 'approved' })
      .populate('supplier', 'companyName')
      .sort({ createdAt: -1 })
      .select('supplier overallScore createdAt')
      .lean();
    const latestScore = new Map<string, number>();
    for (const e of evaluations as any[]) {
      const n = e.supplier?.companyName;
      if (n && !latestScore.has(n)) latestScore.set(n, e.overallScore);
    }
    rankingRows = Array.from(ranking.values())
      .map((r) => {
        const onTimeRate = r.dated ? r.onTime / r.dated : null;
        const acceptRate = r.received ? (r.received - r.rejected) / r.received : null;
        const deliveryParts = [onTimeRate, acceptRate].filter((x): x is number => x !== null);
        const deliveryScore = deliveryParts.length ? (deliveryParts.reduce((a, b) => a + b, 0) / deliveryParts.length) * 100 : null;
        const index = r.priceIndex.length ? r.priceIndex.reduce((a: number, b: number) => a + b, 0) / r.priceIndex.length : null;
        const costScore = index ? 100 / index : null;
        const parts = [deliveryScore, costScore].filter((x): x is number => x !== null);
        return {
          name: r.name,
          deliveries: r.deliveries,
          onTime: onTimeRate === null ? null : Math.round(onTimeRate * 1000) / 10,
          accepted: acceptRate === null ? null : Math.round(acceptRate * 1000) / 10,
          quotes: r.quotes,
          aboveLowest: index === null ? null : Math.round((index - 1) * 1000) / 10,
          evaluation: latestScore.has(r.name) ? latestScore.get(r.name) : null,
          score: parts.length ? Math.round((parts.reduce((a, b) => a + b, 0) / parts.length) * 10) / 10 : null
        };
      })
      .sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
      .map((r, i) => ({ rank: i + 1, ...r }));
  }

  // ── Stock and suppliers (whole organisation only) ──
  let lowStockRows: any[] = [];
  let newSupplierRows: any[] = [];
  let activatedRows: any[] = [];
  let expiringRows: any[] = [];
  if (!departmentScoped) {
    const low = await Inventory.aggregate([
      ...withLiveItem(),
      { $match: { $expr: isLowExpr } },
      { $lookup: { from: 'sites', localField: 'site', foreignField: '_id', as: 'siteDoc' } },
      {
        $project: {
          code: '$itemDoc.code',
          name: '$itemDoc.name',
          site: { $ifNull: [{ $arrayElemAt: ['$siteDoc.name', 0] }, ''] },
          onHand: '$quantityOnHand',
          level: effectiveLevelExpr,
          out: { $cond: [isOutExpr, true, false] }
        }
      },
      { $sort: { out: -1, onHand: 1 } }
    ]);
    lowStockRows = low.map((r: any) => ({ code: r.code, name: r.name, site: r.site, onHand: r.onHand, level: r.level ?? null, state: r.out ? 'Out of stock' : 'Low' }));

    const suppliers = await SupplierProfile.find({
      isDeleted: { $ne: true },
      $or: [{ createdAt: { $gte: w.from, $lt: w.to } }, { 'statusHistory.at': { $gte: w.from, $lt: w.to } }, { 'complianceDocuments.expiryDate': { $lte: new Date(now.getTime() + 30 * DAY_MS) } }]
    })
      .select('companyName supplierCode status createdAt statusHistory complianceDocuments.documentType complianceDocuments.expiryDate categories')
      .lean();
    for (const s of suppliers as any[]) {
      if (within(s.createdAt, w)) {
        newSupplierRows.push({
          name: s.companyName,
          code: s.supplierCode || '',
          categories: (s.categories || []).map((c: string) => getCategoryName(c) || c).join(', '),
          status: statusLabel(s.status)
        });
      }
      const activation = (s.statusHistory || []).find((h: any) => h.to === 'active' && within(h.at, w));
      if (activation) activatedRows.push({ name: s.companyName, code: s.supplierCode || '', at: activation.at });
      for (const doc of s.complianceDocuments || []) {
        if (!doc.expiryDate) continue;
        const days = Math.floor((new Date(doc.expiryDate).getTime() - now.getTime()) / DAY_MS);
        if (days <= 30) {
          expiringRows.push({
            name: s.companyName,
            document: String(doc.documentType || '').replace(/_/g, ' '),
            expiry: doc.expiryDate,
            days
          });
        }
      }
    }
    expiringRows.sort((a, b) => a.days - b.days);
  }

  // ── Assemble ──
  const dept = (title: string, rows: any[], unit: string) => {
    const l = limited(rows, 15);
    return {
      columns: [
        { key: 'name', label: title },
        { key: unit, label: unit === 'orders' ? 'Orders' : 'Lines', format: 'number' as const },
        { key: 'value', label: `Value (${currency})`, format: 'money' as const }
      ],
      rows: l.rows,
      shownOf: l.shownOf,
      totals: rows.length ? { name: 'Total', [unit]: rows.reduce((s, r) => s + (r[unit] || 0), 0), value: sumOf(rows, 'value') } : undefined
    };
  };
  const waitingLimited = limited(waiting, 30);
  const groups: ReportGroup[] = [
    {
      id: 'spend',
      title: 'Spend and orders',
      sections: [
        {
          id: 'spend-department',
          title: 'Spend by department',
          description: `Purchase orders fully approved in the period, excluding VAT, in ${currency}.`,
          empty: 'No orders were approved in this period.',
          ...dept('Department', finish(byDept), 'orders')
        },
        {
          id: 'spend-category',
          title: 'Spend by category',
          description: 'Order lines approved in the period, by the category on the requisition.',
          empty: 'No orders were approved in this period.',
          ...dept('Category', finish(byCategory), 'lines')
        },
        { id: 'spend-site', title: 'Spend by site', empty: 'No orders were approved in this period.', ...dept('Site', finish(bySite), 'orders') },
        {
          id: 'spend-machine',
          title: 'Spend by vehicle or machine',
          description: 'Order lines whose requisition named a plant or registration number.',
          empty: 'No approved order line named a vehicle or machine.',
          ...dept('Vehicle or machine', finish(byMachine), 'lines')
        },
        { id: 'spend-supplier', title: 'Spend by supplier', empty: 'No orders were approved in this period.', ...dept('Supplier', finish(bySupplier), 'orders') },
        {
          id: 'savings',
          title: 'Savings',
          description:
            'Orders raised in the period, against the requisition estimate and the average of the quotations received, excluding VAT. A positive figure is a saving. Orders from a split award are listed without savings.',
          columns: [
            { key: 'po', label: 'Order' },
            { key: 'supplier', label: 'Supplier' },
            { key: 'quotes', label: 'Quotes', format: 'number' },
            { key: 'estimate', label: 'Estimate', format: 'money' },
            { key: 'average', label: 'Average quote', format: 'money' },
            { key: 'awarded', label: 'Awarded', format: 'money' },
            { key: 'vsEstimate', label: 'Saved vs estimate', format: 'money' },
            { key: 'vsAverage', label: 'Saved vs average', format: 'money' }
          ],
          rows: savingsRows,
          totals: savingsRows.length ? { po: 'Total', awarded: sumOf(savingsRows, 'awarded'), vsEstimate: savedEstimate, vsAverage: savedAverage } : undefined,
          empty: 'No orders were raised in this period.'
        }
      ]
    },
    {
      id: 'delays',
      title: 'Approvals and delays',
      sections: [
        {
          id: 'waiting',
          title: 'Waiting now',
          description: `Everything waiting for someone when this report was made, longest first.`,
          columns: [
            { key: 'stage', label: 'Waiting for' },
            { key: 'reference', label: 'Reference' },
            { key: 'title', label: 'Title or supplier' },
            { key: 'department', label: 'Department' },
            { key: 'since', label: 'Since', format: 'datetime' },
            { key: 'waiting', label: 'Waiting', format: 'duration' }
          ],
          rows: waitingLimited.rows,
          shownOf: waitingLimited.shownOf,
          empty: 'Nothing is waiting.'
        },
        {
          id: 'approval-times',
          title: 'Approval times',
          description: 'Steps completed in the period, and how long they took.',
          columns: [
            { key: 'stage', label: 'Step' },
            { key: 'completed', label: 'Completed', format: 'number' },
            { key: 'average', label: 'Average', format: 'duration' },
            { key: 'longest', label: 'Longest', format: 'duration' }
          ],
          rows: stageRows,
          empty: 'No approval step was completed in this period.'
        },
        {
          id: 'processing-time',
          title: 'Request processing time',
          description: 'For each order raised in the period, the time from the requisition being submitted to the order being raised.',
          columns: [
            { key: 'po', label: 'Order' },
            { key: 'requisition', label: 'Requisition' },
            { key: 'title', label: 'Title' },
            { key: 'department', label: 'Department' },
            { key: 'requested', label: 'Requested', format: 'date' },
            { key: 'ordered', label: 'Ordered', format: 'date' },
            { key: 'duration', label: 'Time taken', format: 'duration' }
          ],
          rows: processingRows,
          totals: processingRows.length ? { po: 'Average', duration: averageProcessing } : undefined,
          empty: 'No orders were raised in this period.'
        },
        {
          id: 'missing-specifications',
          title: 'Requests without proper specifications',
          description: 'Requisitions submitted in the period with typed-in lines that have no specification. Catalogue items are specified by the catalogue.',
          columns: [
            { key: 'requisition', label: 'Requisition' },
            { key: 'title', label: 'Title' },
            { key: 'department', label: 'Department' },
            { key: 'requestedBy', label: 'Requested by' },
            { key: 'lines', label: 'Lines without' },
            { key: 'status', label: 'Status' }
          ],
          rows: missingSpecRows,
          empty: 'Every requisition submitted in this period has its specifications.'
        }
      ]
    },
    {
      id: 'receive-pay',
      title: 'Deliveries, invoices and payments',
      sections: [
        {
          id: 'deliveries',
          title: 'Deliveries received',
          description: 'Goods received on a GRV in the period. Value is what was accepted, excluding VAT.',
          columns: [
            { key: 'grv', label: 'GRV' },
            { key: 'date', label: 'Received', format: 'date' },
            { key: 'po', label: 'Order' },
            { key: 'supplier', label: 'Supplier' },
            { key: 'received', label: 'Received', format: 'number' },
            { key: 'rejected', label: 'Rejected', format: 'number' },
            { key: 'onTime', label: 'Delivery' },
            { key: 'value', label: 'Accepted value', format: 'money' }
          ],
          rows: deliveryRows,
          totals: deliveryRows.length ? { grv: 'Total', received: sumOf(deliveryRows, 'received'), rejected: sumOf(deliveryRows, 'rejected'), value: sumOf(deliveryRows, 'value') } : undefined,
          empty: 'No goods were received in this period.'
        },
        {
          id: 'deliveries-supplier',
          title: 'Deliveries per supplier',
          columns: [
            { key: 'name', label: 'Supplier' },
            { key: 'deliveries', label: 'Deliveries', format: 'number' },
            { key: 'orders', label: 'Orders', format: 'number' },
            { key: 'late', label: 'Late', format: 'number' },
            { key: 'rejected', label: 'Items rejected', format: 'number' },
            { key: 'value', label: 'Accepted value', format: 'money' }
          ],
          rows: supplierDeliveryRows,
          empty: 'No goods were received in this period.'
        },
        {
          id: 'returns',
          title: 'Goods returned',
          description: 'Goods rejected on receipt. They stay owed by the supplier and are never paid for.',
          columns: [
            { key: 'grv', label: 'GRV' },
            { key: 'date', label: 'Date', format: 'date' },
            { key: 'supplier', label: 'Supplier' },
            { key: 'po', label: 'Order' },
            { key: 'item', label: 'Item' },
            { key: 'quantity', label: 'Quantity', format: 'number' },
            { key: 'reason', label: 'Reason' },
            { key: 'value', label: 'Value', format: 'money' }
          ],
          rows: returnRows,
          totals: returnRows.length ? { grv: 'Total', quantity: sumOf(returnRows, 'quantity'), value: sumOf(returnRows, 'value') } : undefined,
          empty: 'No goods were returned in this period.'
        },
        {
          id: 'returns-supplier',
          title: 'Goods returned per supplier',
          columns: [
            { key: 'name', label: 'Supplier' },
            { key: 'lines', label: 'Lines', format: 'number' },
            { key: 'quantity', label: 'Quantity', format: 'number' },
            { key: 'value', label: 'Value', format: 'money' }
          ],
          rows: Array.from(returnsBySupplier.values()).map((r) => ({ ...r, value: round2(r.value) })).sort(byValueDesc),
          empty: 'No goods were returned in this period.'
        },
        {
          id: 'credit',
          title: 'Orders delivered on credit',
          description: 'Orders with goods accepted but not yet fully paid, at the time of this report, oldest delivery first. Values include VAT.',
          columns: [
            { key: 'po', label: 'Order' },
            { key: 'supplier', label: 'Supplier' },
            { key: 'firstDelivered', label: 'First delivered', format: 'date' },
            { key: 'delivered', label: 'Delivered value', format: 'money' },
            { key: 'paid', label: 'Paid', format: 'money' },
            { key: 'owed', label: 'Owed', format: 'money' },
            { key: 'terms', label: 'Terms' },
            { key: 'days', label: 'Days since', format: 'number' }
          ],
          rows: creditRows,
          totals: creditRows.length ? { po: 'Total', delivered: sumOf(creditRows, 'delivered'), paid: sumOf(creditRows, 'paid'), owed: sumOf(creditRows, 'owed') } : undefined,
          empty: 'Nothing delivered is waiting to be paid.'
        },
        {
          id: 'invoices',
          title: 'Invoices posted by Finance',
          description: 'Supplier invoices matched and approved by Finance in the period.',
          columns: [
            { key: 'invoice', label: 'Invoice' },
            { key: 'supplierInvoice', label: 'Supplier invoice' },
            { key: 'supplier', label: 'Supplier' },
            { key: 'po', label: 'Order' },
            { key: 'approved', label: 'Approved', format: 'date' },
            { key: 'by', label: 'By' },
            { key: 'match', label: 'Three-way match' },
            { key: 'amount', label: 'Amount', format: 'money' }
          ],
          rows: invoiceRows,
          totals: invoiceRows.length ? { invoice: 'Total', amount: sumOf(invoiceRows, 'amount') } : undefined,
          empty: 'No invoices were approved in this period.'
        },
        {
          id: 'payments',
          title: 'Paid orders',
          description: 'Payments recorded in the period, including VAT.',
          columns: [
            { key: 'payment', label: 'Payment' },
            { key: 'date', label: 'Date', format: 'date' },
            { key: 'supplier', label: 'Supplier' },
            { key: 'orders', label: 'Orders' },
            { key: 'invoices', label: 'Invoices' },
            { key: 'method', label: 'Method' },
            { key: 'reference', label: 'Reference' },
            { key: 'amount', label: 'Amount', format: 'money' }
          ],
          rows: paymentRows,
          totals: paymentRows.length ? { payment: 'Total', amount: paidTotal } : undefined,
          empty: 'No payments were recorded in this period.'
        },
        {
          id: 'paid-category',
          title: 'Paid orders per category',
          columns: [
            { key: 'name', label: 'Category' },
            { key: 'value', label: `Paid (${currency})`, format: 'money' }
          ],
          rows: Array.from(paidByCategory.values()).map((r) => ({ ...r, value: round2(r.value) })).sort(byValueDesc),
          totals: paymentRows.length ? { name: 'Total', value: paidTotal } : undefined,
          empty: 'No payments were recorded in this period.'
        }
      ]
    }
  ];

  if (!departmentScoped) {
    groups.push({
      id: 'stock-suppliers',
      title: 'Stock and suppliers',
      sections: [
        ...(options.period === 'daily'
          ? []
          : [
              {
                id: 'ranking',
                title: 'Supplier ranking',
                description:
                  'Suppliers that delivered or quoted in the period. Delivery is the share delivered on time and the share accepted; cost is how their quotes compared with the lowest on each RFQ. The score is the average of the two, out of 100.',
                columns: [
                  { key: 'rank', label: 'Rank', format: 'number' as const },
                  { key: 'name', label: 'Supplier' },
                  { key: 'deliveries', label: 'Deliveries', format: 'number' as const },
                  { key: 'onTime', label: 'On time', format: 'percent' as const },
                  { key: 'accepted', label: 'Accepted', format: 'percent' as const },
                  { key: 'quotes', label: 'Quotes', format: 'number' as const },
                  { key: 'aboveLowest', label: 'Above lowest', format: 'percent' as const },
                  { key: 'evaluation', label: 'Evaluation (of 5)', format: 'number' as const },
                  { key: 'score', label: 'Score', format: 'number' as const }
                ],
                rows: rankingRows,
                empty: 'No supplier delivered or quoted in this period.'
              }
            ]),
        {
          id: 'low-stock',
          title: 'Low stock',
          description: 'Items at or below their reorder level when this report was made.',
          columns: [
            { key: 'code', label: 'Code' },
            { key: 'name', label: 'Item' },
            { key: 'site', label: 'Site' },
            { key: 'onHand', label: 'On hand', format: 'number' },
            { key: 'level', label: 'Reorder level', format: 'number' },
            { key: 'state', label: 'State' }
          ],
          ...limited(lowStockRows, 25),
          empty: 'No item is low.'
        },
        {
          id: 'new-suppliers',
          title: 'New suppliers',
          columns: [
            { key: 'name', label: 'Supplier' },
            { key: 'code', label: 'Code' },
            { key: 'categories', label: 'Categories' },
            { key: 'status', label: 'Status' }
          ],
          rows: newSupplierRows,
          empty: 'No supplier registered in this period.'
        },
        {
          id: 'activated',
          title: 'Suppliers activated',
          columns: [
            { key: 'name', label: 'Supplier' },
            { key: 'code', label: 'Code' },
            { key: 'at', label: 'Activated', format: 'date' }
          ],
          rows: activatedRows,
          empty: 'No supplier was activated in this period.'
        },
        {
          id: 'expiring',
          title: 'Supplier documents expiring',
          description: 'Documents expired or expiring within 30 days. An expired required document stops new awards to that supplier.',
          columns: [
            { key: 'name', label: 'Supplier' },
            { key: 'document', label: 'Document' },
            { key: 'expiry', label: 'Expires', format: 'date' },
            { key: 'days', label: 'Days left', format: 'number' }
          ],
          rows: expiringRows,
          empty: 'No document expires within 30 days.'
        }
      ]
    });
  }

  const summary: PeriodicReport['summary'] = [
    { key: 'requisitions', label: 'Requisitions submitted', value: submittedReqs.length, format: 'number' },
    { key: 'ordersApproved', label: 'Orders approved', value: approved.length, format: 'number' },
    { key: 'spend', label: 'Spend approved', value: spendTotal, format: 'money' },
    { key: 'deliveries', label: 'Deliveries received', value: deliveryRows.length, format: 'number' },
    { key: 'returns', label: 'Lines returned', value: returnRows.length, format: 'number' },
    { key: 'invoices', label: 'Invoices posted', value: invoiceRows.length, format: 'number' },
    { key: 'paid', label: 'Paid', value: paidTotal, format: 'money' },
    { key: 'saved', label: 'Saved vs estimate', value: savedEstimate, format: 'money' },
    { key: 'waiting', label: 'Waiting now', value: waiting.length, format: 'number' }
  ];

  const hasActivity =
    submittedReqs.length + approved.length + raised.length + deliveryRows.length + invoiceRows.length + paymentRows.length + waiting.length > 0;

  return {
    period: options.period,
    title: PERIOD_TITLES[options.period],
    label: w.label,
    startDate: w.startDate,
    endDate: w.endDate,
    from: w.from.toISOString(),
    to: w.to.toISOString(),
    generatedAt: now.toISOString(),
    timeZone: REPORT_TIME_ZONE,
    organisation: { code: sbu?.code || '', name: sbu?.name || branding.legalName, legalName: branding.legalName, currency },
    scope,
    summary,
    groups,
    hasActivity
  };
}
