import { BUSINESS_UTC_OFFSET_HOURS, getCategoryName } from '@fossil/shared';
import { Department, PurchaseOrder, PurchaseRequisition, Site } from '../models/index.js';
import { expenditureSiteId } from '../lib/requestSite.js';
import { currentBaseCurrency, getSbu } from '../tenancy/sbuContext.js';
import { unitsPerUsd } from './fx.service.js';

/**
 * Expenditure by site: what was spent for one site, or for every site, over
 * a range of dates.
 *
 * Expenditure is the value of purchase orders that were fully approved in the
 * range, the same measure the other spend reports use. An order belongs to
 * the site its request was raised for (see lib/requestSite.ts). Amounts are in
 * the organisation's currency; an order in another currency is converted at
 * the rate recorded on it, and listed apart when no rate is known.
 *
 * One builder serves the Reports page, the Excel download and the PDF.
 */

export interface SiteRef {
  _id: string;
  code: string;
  name: string;
}

export interface SiteTotals {
  orders: number;
  /** Excluding VAT: the expenditure. */
  subtotal: number;
  vat: number;
  /** Including VAT. */
  total: number;
  paid: number;
  outstanding: number;
}

export interface SiteRow extends SiteTotals {
  siteId: string;
  code: string;
  name: string;
  /** Requests raised for the site in the range. */
  requests: number;
}

export interface BreakdownRow {
  name: string;
  count: number;
  value: number;
}

export interface OrderRow {
  _id: string;
  poNumber: string;
  approvedAt: string | null;
  supplier: string;
  requisition: string;
  title: string;
  department: string;
  siteCode: string;
  siteName: string;
  status: string;
  subtotal: number;
  vat: number;
  total: number;
  paid: number;
}

export interface SiteExpenditureReport {
  title: string;
  /** The site reported on; null when the report covers every site. */
  site: SiteRef | null;
  /** First and last day, as local dates (YYYY-MM-DD), the last inclusive; null for no limit. */
  startDate: string | null;
  endDate: string | null;
  label: string;
  generatedAt: string;
  organisation: { code: string; name: string };
  currency: string;
  /** Department names, when the report is limited to a department head's own. */
  departments: string[] | null;
  summary: SiteTotals & { requests: number };
  /** Orders for the site still in approval when the report was made: not yet expenditure. */
  awaitingApproval: { orders: number; total: number };
  /** Every site with orders or requests in the range, largest first. */
  sites: SiteRow[];
  byCategory: BreakdownRow[];
  byDepartment: BreakdownRow[];
  bySupplier: BreakdownRow[];
  byMonth: BreakdownRow[];
  orders: OrderRow[];
  /** Orders left out of every figure because no exchange rate converts their currency. */
  notConverted: Array<{ currency: string; orders: number; total: number }>;
}

export interface SiteExpenditureOptions {
  /** One site, or nothing for every site. */
  siteId?: string | null;
  /** Local dates (YYYY-MM-DD), both inclusive. Leave either out for no limit. */
  from?: string | null;
  to?: string | null;
  /** Limit to these departments' requests: a department head's report. */
  departmentIds?: string[] | null;
  now?: Date;
}

// ─── Dates: counted in Zimbabwe time, as everywhere else ──────────────────

const OFFSET_MS = BUSINESS_UTC_OFFSET_HOURS * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function isLocalDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Midnight at the start of a local date, as an instant. */
const startOf = (date: string): Date => new Date(Date.parse(`${date}T00:00:00Z`) - OFFSET_MS);

/** The local month (YYYY-MM) an instant falls in. */
const localMonth = (at: Date | string): string => new Date(new Date(at).getTime() + OFFSET_MS).toISOString().slice(0, 7);

function spoken(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function periodLabel(from: string | null, to: string | null): string {
  if (from && to) return from === to ? spoken(from) : `${spoken(from)} to ${spoken(to)}`;
  if (from) return `From ${spoken(from)}`;
  if (to) return `Up to ${spoken(to)}`;
  return 'All dates';
}

// ─── Helpers ──────────────────────────────────────────────────────────────

const APPROVED_STATUSES = ['approved', 'issued', 'partially_received', 'completed'];
const IN_APPROVAL_STATUSES = ['pending_hod', 'pending_dept_hod', 'pending_proc_hod', 'pending_finance', 'pending_coo', 'pending_approvals'];

// Never the lines' photos: they are stored inline and are large.
const REQUISITION_FIELDS = 'requisitionNumber title department site forSite items.description items.category';
const ORDER_FIELDS =
  'poNumber status supplier purchaseRequisition rfq deliverToSite currency fxRateToUsd subtotal vatAmount totalAmount totalPaid ' +
  'requiresCooApproval financeApprovedAt cooApprovedAt issuedAt createdAt items.description items.quantity items.unitPrice items.totalPrice';

const round2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;
const idOf = (v: any): string => String(v?._id ?? v ?? '');
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const NO_SITE = 'No site recorded';

/** When an order became fully approved; for an old order with no such date, when it was raised. */
function approvedAtOf(po: any): Date | null {
  const at =
    (po.requiresCooApproval ? po.cooApprovedAt : po.financeApprovedAt) ||
    po.cooApprovedAt ||
    po.financeApprovedAt ||
    po.issuedAt ||
    po.createdAt;
  return at ? new Date(at) : null;
}

/** An order's request: linked directly, or through its RFQ. */
const requisitionOf = (po: any): any => po.purchaseRequisition || po.rfq?.purchaseRequisition || null;

/** An order line's category, read from the matching line of its request. */
function lineCategory(poItem: any, requisition: any): string {
  const lines: any[] = requisition?.items || [];
  const key = text(poItem?.description).toLowerCase();
  const match = lines.find((l) => text(l?.description).toLowerCase() === key);
  const categories = Array.from(new Set(lines.map((l) => text(l?.category)).filter(Boolean)));
  const code = text(match?.category) || (categories.length === 1 ? categories[0] : '');
  return code ? getCategoryName(code) || code : 'Not categorised';
}

function populated(query: any): any {
  return query
    .select(ORDER_FIELDS)
    .populate('supplier', 'companyName')
    .populate({ path: 'purchaseRequisition', select: REQUISITION_FIELDS })
    .populate({ path: 'rfq', select: 'purchaseRequisition', populate: { path: 'purchaseRequisition', select: REQUISITION_FIELDS } })
    .lean();
}

const emptyTotals = (): SiteTotals => ({ orders: 0, subtotal: 0, vat: 0, total: 0, paid: 0, outstanding: 0 });

function bump(map: Map<string, BreakdownRow>, name: string, value: number): void {
  const row = map.get(name) || { name, count: 0, value: 0 };
  row.count += 1;
  row.value += value;
  map.set(name, row);
}

const finished = (map: Map<string, BreakdownRow>): BreakdownRow[] =>
  Array.from(map.values())
    .map((r) => ({ ...r, value: round2(r.value) }))
    .sort((a, b) => b.value - a.value);

// ─── The report ───────────────────────────────────────────────────────────

export async function buildSiteExpenditureReport(options: SiteExpenditureOptions = {}): Promise<SiteExpenditureReport> {
  const now = options.now || new Date();
  const from = options.from || null;
  const to = options.to || null;
  const fromAt = from ? startOf(from) : null;
  const toAt = to ? new Date(startOf(to).getTime() + DAY_MS) : null;
  const wantedSite = options.siteId ? String(options.siteId) : '';
  const departmentIds = options.departmentIds ? options.departmentIds.map(String) : null;
  const baseCurrency = currentBaseCurrency().toUpperCase();
  const sbu = getSbu();

  const [siteDocs, departmentDocs] = await Promise.all([
    Site.find({}).select('code name').lean(),
    Department.find({}).select('name').lean()
  ]);
  const sites = new Map<string, SiteRef>((siteDocs as any[]).map((s) => [String(s._id), { _id: String(s._id), code: s.code, name: s.name }]));
  const departments = new Map<string, string>((departmentDocs as any[]).map((d) => [String(d._id), d.name]));

  // ── Orders fully approved in the range ──
  const range: Record<string, Date> = { ...(fromAt ? { $gte: fromAt } : {}), ...(toAt ? { $lt: toAt } : {}) };
  const orderFilter: Record<string, unknown> = { isDeleted: { $ne: true }, status: { $in: APPROVED_STATUSES } };
  if (fromAt || toAt) {
    orderFilter.$or = [
      { financeApprovedAt: range },
      { cooApprovedAt: range },
      { issuedAt: range },
      // An old order with no approval date counts on the day it was raised.
      { financeApprovedAt: null, cooApprovedAt: null, issuedAt: null, createdAt: range }
    ];
  }
  const inRange = (at: Date | null): boolean =>
    Boolean(at) && (!fromAt || at!.getTime() >= fromAt.getTime()) && (!toAt || at!.getTime() < toAt.getTime());

  const [approvedCandidates, inApproval] = await Promise.all([
    populated(PurchaseOrder.find(orderFilter)),
    populated(PurchaseOrder.find({ isDeleted: { $ne: true }, status: { $in: IN_APPROVAL_STATUSES } }))
  ]);

  /** Whether the report covers this order: its department, then its site. */
  const covers = (po: any): boolean => {
    const requisition = requisitionOf(po);
    if (departmentIds && !departmentIds.includes(idOf(requisition?.department))) return false;
    return !wantedSite || expenditureSiteId(po, requisition) === wantedSite;
  };
  /** Whether the organisation-wide table of sites counts this order. */
  const inScope = (po: any): boolean => !departmentIds || departmentIds.includes(idOf(requisitionOf(po)?.department));

  // Rates to bring an order in another currency into the organisation's.
  const foreign = new Set<string>();
  for (const po of [...approvedCandidates, ...inApproval] as any[]) {
    const currency = String(po.currency || baseCurrency).toUpperCase();
    if (currency !== baseCurrency && !(Number(po.fxRateToUsd) > 0)) foreign.add(currency);
  }
  const rates = new Map<string, number | null>();
  await Promise.all([baseCurrency, ...foreign].map(async (c) => rates.set(c, await unitsPerUsd(c))));
  /** What one unit of the order's currency is worth in the organisation's; null when unknown. */
  const factorOf = (po: any): number | null => {
    const currency = String(po.currency || baseCurrency).toUpperCase();
    if (currency === baseCurrency) return 1;
    const orderRate = Number(po.fxRateToUsd) > 0 ? Number(po.fxRateToUsd) : rates.get(currency) || null;
    const baseRate = rates.get(baseCurrency) || null;
    return orderRate && baseRate ? baseRate / orderRate : null;
  };

  const summary = emptyTotals();
  const perSite = new Map<string, SiteRow>();
  const siteRow = (siteId: string): SiteRow => {
    if (!perSite.has(siteId)) {
      const ref = sites.get(siteId);
      perSite.set(siteId, { siteId, code: ref?.code || '', name: ref?.name || NO_SITE, requests: 0, ...emptyTotals() });
    }
    return perSite.get(siteId)!;
  };
  const byCategory = new Map<string, BreakdownRow>();
  const byDepartment = new Map<string, BreakdownRow>();
  const bySupplier = new Map<string, BreakdownRow>();
  const byMonth = new Map<string, BreakdownRow>();
  const notConverted = new Map<string, { currency: string; orders: number; total: number }>();
  const orders: OrderRow[] = [];

  for (const po of approvedCandidates as any[]) {
    const approvedAt = approvedAtOf(po);
    if (!inRange(approvedAt) && (fromAt || toAt)) continue;
    if (!inScope(po)) continue;

    const requisition = requisitionOf(po);
    const siteId = expenditureSiteId(po, requisition);
    const counted = !wantedSite || siteId === wantedSite;
    const factor = factorOf(po);
    if (factor === null) {
      if (counted) {
        const currency = String(po.currency).toUpperCase();
        const row = notConverted.get(currency) || { currency, orders: 0, total: 0 };
        row.orders += 1;
        row.total = round2(row.total + (po.totalAmount || 0));
        notConverted.set(currency, row);
      }
      continue;
    }

    const total = round2((po.totalAmount || 0) * factor);
    const vat = round2((po.vatAmount || 0) * factor);
    const subtotal = po.subtotal !== undefined && po.subtotal !== null ? round2(po.subtotal * factor) : round2(total - vat);
    const paid = round2((po.totalPaid || 0) * factor);

    // Every site's row, whichever site the report is for.
    const row = siteRow(siteId);
    row.orders += 1;
    row.subtotal += subtotal;
    row.vat += vat;
    row.total += total;
    row.paid += paid;

    if (!counted) continue;

    summary.orders += 1;
    summary.subtotal += subtotal;
    summary.vat += vat;
    summary.total += total;
    summary.paid += paid;

    const department = departments.get(idOf(requisition?.department)) || 'No department';
    const supplier = po.supplier?.companyName || 'Unknown supplier';
    bump(byDepartment, department, subtotal);
    bump(bySupplier, supplier, subtotal);
    if (approvedAt) bump(byMonth, localMonth(approvedAt), subtotal);
    for (const item of po.items || []) {
      const lineValue = round2((item.totalPrice ?? (item.quantity || 0) * (item.unitPrice || 0)) * factor);
      bump(byCategory, lineCategory(item, requisition), lineValue);
    }

    const ref = sites.get(siteId);
    orders.push({
      _id: String(po._id),
      poNumber: po.poNumber,
      approvedAt: approvedAt ? approvedAt.toISOString() : null,
      supplier,
      requisition: requisition?.requisitionNumber || '',
      title: requisition?.title || '',
      department: department === 'No department' ? '' : department,
      siteCode: ref?.code || '',
      siteName: ref?.name || NO_SITE,
      status: String(po.status || '').replace(/_/g, ' '),
      subtotal,
      vat,
      total,
      paid
    });
  }
  orders.sort((a, b) => String(b.approvedAt || '').localeCompare(String(a.approvedAt || '')));

  // ── Orders still in approval: not yet expenditure, shown beside it ──
  const awaitingApproval = { orders: 0, total: 0 };
  for (const po of inApproval as any[]) {
    if (!covers(po)) continue;
    const factor = factorOf(po);
    if (factor === null) continue;
    awaitingApproval.orders += 1;
    awaitingApproval.total += (po.totalAmount || 0) * factor;
  }
  awaitingApproval.total = round2(awaitingApproval.total);

  // ── Requests raised for each site in the range: not drafts, nor ones since cancelled ──
  const requestFilter: Record<string, unknown> = { isDeleted: { $ne: true }, status: { $nin: ['draft', 'cancelled'] } };
  if (fromAt || toAt) requestFilter.createdAt = range;
  if (departmentIds) requestFilter.department = { $in: departmentIds };
  const requests = await PurchaseRequisition.find(requestFilter).select('site forSite').lean();
  let requestCount = 0;
  for (const request of requests as any[]) {
    const siteId = expenditureSiteId(null, request);
    siteRow(siteId).requests += 1;
    if (!wantedSite || siteId === wantedSite) requestCount += 1;
  }

  const siteRows = Array.from(perSite.values())
    .map((r) => ({
      ...r,
      subtotal: round2(r.subtotal),
      vat: round2(r.vat),
      total: round2(r.total),
      paid: round2(r.paid),
      outstanding: round2(r.total - r.paid)
    }))
    .sort((a, b) => b.subtotal - a.subtotal || b.requests - a.requests || a.name.localeCompare(b.name));

  const months = finished(byMonth)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((r) => ({ ...r, name: `${MONTHS[Number(r.name.slice(5, 7)) - 1]} ${r.name.slice(0, 4)}` }));

  const departmentNames = departmentIds ? departmentIds.map((id) => departments.get(id) || '').filter(Boolean).sort() : null;

  return {
    title: 'Site expenditure report',
    site: wantedSite ? sites.get(wantedSite) || null : null,
    startDate: from,
    endDate: to,
    label: periodLabel(from, to),
    generatedAt: now.toISOString(),
    organisation: { code: sbu?.code || '', name: sbu?.name || '' },
    currency: baseCurrency,
    departments: departmentNames,
    summary: {
      orders: summary.orders,
      requests: requestCount,
      subtotal: round2(summary.subtotal),
      vat: round2(summary.vat),
      total: round2(summary.total),
      paid: round2(summary.paid),
      outstanding: round2(summary.total - summary.paid)
    },
    awaitingApproval,
    sites: siteRows,
    byCategory: finished(byCategory),
    byDepartment: finished(byDepartment),
    bySupplier: finished(bySupplier),
    byMonth: months,
    orders,
    notConverted: Array.from(notConverted.values())
  };
}
