import mongoose from 'mongoose';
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
import { expenditureSiteId } from '../lib/requestSite.js';
import { currentBaseCurrency } from '../tenancy/sbuContext.js';
import { DAY_MS, addDays, localDate, startOf, type ReportScope, type ReportSection, type ReportTile } from './reportCore.service.js';

/**
 * The data behind the procurement reports, and the tables built from it.
 *
 * A report runs against a context: its period, the reader's scope (a
 * department head sees their own departments) and any filters chosen
 * (department, site, supplier, category). The filters are applied here, once,
 * so every table in every report honours them the same way. Each loader runs
 * at most once per context, so a report or pack that shows the same data in
 * several tables queries it once.
 */

export interface ReportFilters {
  department?: string;
  site?: string;
  supplier?: string;
  category?: string;
}

export interface ReportContext {
  from: Date;
  to: Date;
  now: Date;
  startDate: string;
  endDate: string;
  scope: ReportScope;
  filters: ReportFilters;
  currency: string;
  departments: Map<string, string>;
  sites: Map<string, string>;
  cache: Map<string, Promise<any>>;
}

export async function createContext(options: {
  from: Date;
  to: Date;
  startDate: string;
  endDate: string;
  scope: ReportScope;
  filters?: ReportFilters;
  now?: Date;
}): Promise<ReportContext> {
  const [departments, sites] = await Promise.all([
    Department.find({}).select('name').lean(),
    Site.find({}).select('name').lean()
  ]);
  return {
    from: options.from,
    to: options.to,
    now: options.now || new Date(),
    startDate: options.startDate,
    endDate: options.endDate,
    scope: options.scope,
    filters: options.filters || {},
    currency: currentBaseCurrency(),
    departments: new Map((departments as any[]).map((d) => [String(d._id), d.name])),
    sites: new Map((sites as any[]).map((s) => [String(s._id), s.name])),
    cache: new Map()
  };
}

function memo<T>(ctx: ReportContext, key: string, load: () => Promise<T>): Promise<T> {
  if (!ctx.cache.has(key)) ctx.cache.set(key, load());
  return ctx.cache.get(key)!;
}

// ─── Small helpers ────────────────────────────────────────────────────────

export const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
export const idOf = (v: any): string => String(v?._id ?? v ?? '');
const nameOf = (u: any): string => [u?.firstName, u?.lastName].filter(Boolean).join(' ');
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const byValueDesc = (a: any, b: any) => (b.value || 0) - (a.value || 0);

export function hoursBetween(a?: Date | string | null, b?: Date | string | null): number | null {
  if (!a || !b) return null;
  const ms = new Date(b).getTime() - new Date(a).getTime();
  return Number.isFinite(ms) && ms >= 0 ? Math.round((ms / 3_600_000) * 10) / 10 : null;
}

function within(at: unknown, ctx: { from: Date; to: Date }): boolean {
  if (!at) return false;
  const t = new Date(at as string).getTime();
  return t >= ctx.from.getTime() && t < ctx.to.getTime();
}

function firstHistory(history: any[] | undefined, action: string): Date | undefined {
  const hit = (history || []).find((h) => h?.action === action && h?.timestamp);
  return hit ? new Date(hit.timestamp) : undefined;
}

function addTo(map: Map<string, any>, key: string, init: () => any, apply: (row: any) => void) {
  if (!map.has(key)) map.set(key, init());
  apply(map.get(key));
}

function sumOf(rows: any[], key: string): number {
  return round2(rows.reduce((s, r) => s + (Number(r[key]) || 0), 0));
}

function limited(rows: any[], max: number): { rows: any[]; shownOf?: number } {
  return rows.length > max ? { rows: rows.slice(0, max), shownOf: rows.length } : { rows };
}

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
export const statusLabel = (status: unknown): string => {
  const s = String(status || '');
  return STATUS_LABELS[s] || (s.charAt(0).toUpperCase() + s.slice(1)).replace(/_/g, ' ');
};

/** An order line's category code and name, and its vehicle or machine, read from its requisition. */
function lineContext(poItem: any, requisition: any) {
  const lines: any[] = requisition?.items || [];
  const key = text(poItem?.description).toLowerCase();
  const match = lines.find((l) => text(l?.description).toLowerCase() === key);
  const codes = Array.from(new Set(lines.map((l) => text(l?.category)).filter(Boolean)));
  const code = text(match?.category) || (codes.length === 1 ? codes[0] : '');
  const eq = match?.equipment || {};
  const machine = text(eq.plantNumber) || text(eq.registrationNumber);
  const makeModel = [text(eq.make), text(eq.model)].filter(Boolean).join(' ');
  return {
    code,
    category: code ? getCategoryName(code) || code : 'Not categorised',
    machine: machine ? `${machine}${makeModel ? ` (${makeModel})` : ''}` : ''
  };
}

const subtotalOf = (doc: any) => round2(doc.subtotal ?? (doc.totalAmount || 0) - (doc.vatAmount || 0));

// ─── Filters ──────────────────────────────────────────────────────────────

/** The departments a report may cover: the reader's, narrowed by the department filter. */
function departmentIds(ctx: ReportContext): string[] | null {
  const scoped = ctx.scope.kind === 'department' ? ctx.scope.departmentIds || [] : null;
  const chosen = ctx.filters.department;
  if (chosen) return scoped ? scoped.filter((id) => id === chosen) : [chosen];
  return scoped;
}

/**
 * Requisitions raised for a site: the site chosen on the request, or on older
 * requests that have none, the store that served them. The same rule as the
 * site expenditure report (expenditureSiteId).
 */
const raisedForSite = (site: string) => ({ $or: [{ forSite: site }, { forSite: null, site }] });

/** Requisitions in the reader's scope and the chosen department, site and category. */
export function requisitionMatch(ctx: ReportContext): Record<string, unknown> {
  const match: Record<string, unknown> = { isDeleted: { $ne: true } };
  const depts = departmentIds(ctx);
  if (depts) match.department = { $in: depts };
  // In $and, so a caller's own $or does not replace it.
  if (ctx.filters.site) match.$and = [raisedForSite(ctx.filters.site)];
  if (ctx.filters.category) match['items.category'] = ctx.filters.category;
  return match;
}

/** Ids of every requisition a filter narrows orders to, or null when nothing narrows them. */
function narrowedRequisitionIds(ctx: ReportContext): Promise<string[] | null> {
  return memo(ctx, 'reqIds', async () => {
    const depts = departmentIds(ctx);
    if (!depts && !ctx.filters.category) return null;
    const match: Record<string, unknown> = { isDeleted: { $ne: true } };
    if (depts) match.department = { $in: depts };
    if (ctx.filters.category) match['items.category'] = ctx.filters.category;
    return (await PurchaseRequisition.find(match).distinct('_id')).map(String);
  });
}

/** Orders in scope: through their requisition's department and category, their site and their supplier. */
export async function orderMatch(ctx: ReportContext): Promise<Record<string, unknown>> {
  const and: Record<string, unknown>[] = [{ isDeleted: { $ne: true } }];
  const reqIds = await narrowedRequisitionIds(ctx);
  if (reqIds) and.push({ purchaseRequisition: { $in: reqIds } });
  if (ctx.filters.site) {
    const site = ctx.filters.site;
    const atSite = await memo(ctx, 'reqIdsAtSite', async () =>
      (await PurchaseRequisition.find({ ...raisedForSite(site), isDeleted: { $ne: true } }).distinct('_id')).map(String)
    );
    // An order goes by the site its request was raised for; only an order whose
    // request names no site at all goes by where it is delivered.
    const siteless = await memo(ctx, 'reqIdsNoSite', async () =>
      (await PurchaseRequisition.find({ forSite: null, site: null }).distinct('_id')).map(String)
    );
    and.push({
      $or: [
        { purchaseRequisition: { $in: atSite } },
        { deliverToSite: site, purchaseRequisition: { $in: [null, ...siteless] } }
      ]
    });
  }
  if (ctx.filters.supplier) and.push({ supplier: ctx.filters.supplier });
  return and.length === 1 ? and[0] : { $and: and };
}

/** Ids of the orders in scope, or null when no filter or scope narrows them. */
async function scopedOrderIds(ctx: ReportContext): Promise<string[] | null> {
  return memo(ctx, 'poIds', async () => {
    const narrowed = ctx.scope.kind === 'department' || ctx.filters.department || ctx.filters.site || ctx.filters.category;
    if (!narrowed) return null;
    return (await PurchaseOrder.find(await orderMatch(ctx)).distinct('_id')).map(String);
  });
}

/** A line counts when no category is chosen, or it is in the chosen one. */
const lineInCategory = (ctx: ReportContext, code: string) => !ctx.filters.category || code === ctx.filters.category;

// ─── Loaders ──────────────────────────────────────────────────────────────

const APPROVED_STATUSES = ['approved', 'issued', 'partially_received', 'completed'];
const approvedAtOf = (po: any): Date | undefined =>
  (po.requiresCooApproval ? po.cooApprovedAt : po.financeApprovedAt) || po.cooApprovedAt || po.financeApprovedAt || po.issuedAt;

/** Orders fully approved in the period: the spend. */
export function approvedOrders(ctx: ReportContext): Promise<any[]> {
  return memo(ctx, 'approved', async () => {
    const orders = await PurchaseOrder.find({
      ...(await orderMatch(ctx)),
      status: { $in: APPROVED_STATUSES },
      $or: [
        { financeApprovedAt: { $gte: ctx.from, $lt: ctx.to } },
        { cooApprovedAt: { $gte: ctx.from, $lt: ctx.to } },
        { issuedAt: { $gte: ctx.from, $lt: ctx.to } }
      ]
    })
      .populate('supplier', 'companyName')
      .populate('purchaseRequisition', 'requisitionNumber title department site forSite items estimatedTotal createdAt statusHistory')
      .lean();
    return (orders as any[]).filter((po) => within(approvedAtOf(po), ctx)).map((po) => ({ ...po, approvedAt: approvedAtOf(po) }));
  });
}

/** Orders raised in the period. */
export function raisedOrders(ctx: ReportContext): Promise<any[]> {
  return memo(ctx, 'raised', async () =>
    PurchaseOrder.find({ ...(await orderMatch(ctx)), createdAt: { $gte: ctx.from, $lt: ctx.to } })
      .populate('supplier', 'companyName')
      .populate('purchaseRequisition', 'requisitionNumber title department items estimatedTotal createdAt statusHistory')
      .sort({ createdAt: 1 })
      .lean()
  );
}

/** Requisitions submitted in the period. */
export function submittedRequisitions(ctx: ReportContext): Promise<any[]> {
  return memo(ctx, 'submitted', async () => {
    const reqs = await PurchaseRequisition.find({
      ...requisitionMatch(ctx),
      status: { $ne: 'draft' },
      createdAt: { $lt: ctx.to },
      updatedAt: { $gte: ctx.from }
    })
      .populate('requestedBy', 'firstName lastName')
      .lean();
    return (reqs as any[]).filter((r) => within(firstHistory(r.statusHistory, 'submitted') || r.createdAt, ctx));
  });
}

/** GRVs received in the period, with what was received, rejected and accepted. */
export function receivedGoods(ctx: ReportContext): Promise<any[]> {
  return memo(ctx, 'grvs', async () => {
    const poIds = await scopedOrderIds(ctx);
    const grvs = (await Delivery.find({
      ...(poIds ? { purchaseOrder: { $in: poIds } } : {}),
      ...(ctx.filters.supplier ? { supplier: ctx.filters.supplier } : {}),
      isDeleted: { $ne: true },
      status: { $ne: 'pending' },
      $or: [{ receivedAt: { $gte: ctx.from, $lt: ctx.to } }, { receivedAt: { $exists: false }, createdAt: { $gte: ctx.from, $lt: ctx.to } }]
    })
      .populate('supplier', 'companyName')
      .populate('purchaseOrder', 'poNumber items expectedDeliveryDate')
      .sort({ receivedAt: 1, createdAt: 1 })
      .lean()) as any[];
    return grvs.map((grv) => {
      const po = grv.purchaseOrder || {};
      const prices = new Map<string, number>((po.items || []).map((i: any) => [String(i._id), Number(i.unitPrice) || 0]));
      let received = 0;
      let rejected = 0;
      let value = 0;
      const returns: any[] = [];
      for (const line of grv.items || []) {
        const price = prices.get(idOf(line.poItem)) || 0;
        received += line.quantityReceived || 0;
        rejected += line.quantityRejected || 0;
        value += ((line.quantityReceived || 0) - (line.quantityRejected || 0)) * price;
        if ((line.quantityRejected || 0) > 0) {
          returns.push({ item: line.description || '', quantity: line.quantityRejected, reason: line.rejectionReason || line.condition || '', value: round2(line.quantityRejected * price) });
        }
      }
      const deliveredOn = grv.deliveryDate || grv.receivedAt || grv.createdAt;
      const expected = po.expectedDeliveryDate || grv.expectedDeliveryDate;
      const onTime = expected ? new Date(deliveredOn).getTime() < startOf(addDays(localDate(new Date(expected)), 1)).getTime() : null;
      return {
        grv,
        po,
        supplier: grv.supplier?.companyName || 'Unknown supplier',
        supplierId: idOf(grv.supplier),
        date: grv.receivedAt || grv.createdAt,
        received,
        rejected,
        value: round2(value),
        onTime,
        returns
      };
    });
  });
}

export function invoicesPosted(ctx: ReportContext): Promise<any[]> {
  return memo(ctx, 'invoices', async () => {
    const poIds = await scopedOrderIds(ctx);
    return Invoice.find({
      ...(poIds ? { purchaseOrder: { $in: poIds } } : {}),
      ...(ctx.filters.supplier ? { supplier: ctx.filters.supplier } : {}),
      isDeleted: { $ne: true },
      approvedAt: { $gte: ctx.from, $lt: ctx.to }
    })
      .populate('supplier', 'companyName')
      .populate('purchaseOrder', 'poNumber')
      .populate('approvedBy', 'firstName lastName')
      .sort({ approvedAt: 1 })
      .lean();
  });
}

/** Payments in the period, each cut down to the invoices in scope. */
export function paymentsMade(ctx: ReportContext): Promise<any[]> {
  return memo(ctx, 'payments', async () => {
    const poIds = await scopedOrderIds(ctx);
    const payments = await Payment.find({
      ...(ctx.filters.supplier ? { supplier: ctx.filters.supplier } : {}),
      isDeleted: { $ne: true },
      status: { $ne: 'cancelled' },
      paymentDate: { $gte: ctx.from, $lt: ctx.to }
    })
      .populate('supplier', 'companyName')
      .populate({
        path: 'invoices',
        select: 'invoiceNumber purchaseOrder totalAmount',
        populate: { path: 'purchaseOrder', select: 'poNumber items purchaseRequisition', populate: { path: 'purchaseRequisition', select: 'items' } }
      })
      .sort({ paymentDate: 1 })
      .lean();
    const out: any[] = [];
    for (const p of payments as any[]) {
      const all = p.invoices || [];
      const invoices = all.filter((inv: any) => !poIds || poIds.includes(idOf(inv?.purchaseOrder)));
      if (!invoices.length) continue;
      out.push({ ...p, invoices, amountInScope: round2((p.amount || 0) * (all.length ? invoices.length / all.length : 1)) });
    }
    return out;
  });
}

// ─── Tables ───────────────────────────────────────────────────────────────

export type SpendDimension = 'department' | 'category' | 'site' | 'machine' | 'supplier';
const DIMENSION_LABELS: Record<SpendDimension, string> = {
  department: 'Department',
  category: 'Category',
  site: 'Site',
  machine: 'Vehicle or machine',
  supplier: 'Supplier'
};

/** Spend (orders approved in the period, excluding VAT) by one dimension. */
export async function spendBy(ctx: ReportContext, dim: SpendDimension): Promise<ReportSection> {
  const orders = await approvedOrders(ctx);
  const rows = new Map<string, any>();
  const lineLevel = dim === 'category' || dim === 'machine' || Boolean(ctx.filters.category);
  for (const po of orders) {
    const req = po.purchaseRequisition || {};
    const orderKey = (): { name: string; id?: string } => {
      if (dim === 'department') return { name: ctx.departments.get(idOf(req.department)) || 'No department' };
      if (dim === 'site') return { name: ctx.sites.get(expenditureSiteId(po, req)) || 'No site given' };
      return { name: po.supplier?.companyName || 'Unknown supplier', id: idOf(po.supplier) };
    };
    if (!lineLevel) {
      const k = orderKey();
      addTo(rows, k.name, () => ({ name: k.name, count: 0, value: 0, _ids: k.id ? { supplier: k.id } : undefined }), (r) => {
        r.count += 1;
        r.value += subtotalOf(po);
      });
      continue;
    }
    for (const item of po.items || []) {
      const lc = lineContext(item, req);
      if (!lineInCategory(ctx, lc.code)) continue;
      const lineValue = round2(item.totalPrice ?? (item.quantity || 0) * (item.unitPrice || 0));
      const k = dim === 'category' ? { name: lc.category } : dim === 'machine' ? { name: lc.machine } : orderKey();
      if (!k.name) continue;
      addTo(rows, k.name, () => ({ name: k.name, count: 0, value: 0, _ids: (k as any).id ? { supplier: (k as any).id } : undefined }), (r) => {
        r.count += 1;
        r.value += lineValue;
      });
    }
  }
  const list = Array.from(rows.values()).map((r) => ({ ...r, value: round2(r.value) })).sort(byValueDesc);
  const unit = lineLevel ? 'Lines' : 'Orders';
  return {
    id: `spend-${dim}`,
    title: `Spend by ${DIMENSION_LABELS[dim].toLowerCase()}`,
    description:
      dim === 'machine'
        ? 'Order lines whose requisition named a plant or registration number, approved in the period, excluding VAT.'
        : `Purchase orders fully approved in the period, excluding VAT, in ${ctx.currency}.`,
    columns: [
      { key: 'name', label: DIMENSION_LABELS[dim], ...(dim === 'supplier' ? { link: 'supplier' as const } : {}) },
      { key: 'count', label: unit, format: 'number' },
      { key: 'share', label: 'Share', format: 'percent' },
      { key: 'value', label: `Value (${ctx.currency})`, format: 'money' }
    ],
    rows: (() => {
      const total = sumOf(list, 'value') || 1;
      return list.map((r) => ({ ...r, share: Math.round((r.value / total) * 1000) / 10 }));
    })(),
    totals: list.length ? { name: 'Total', count: list.reduce((s, r) => s + r.count, 0), share: 100, value: sumOf(list, 'value') } : undefined,
    empty: dim === 'machine' ? 'No approved order line named a vehicle or machine.' : 'No orders were approved in this period.'
  };
}

/** Spend over time within the period, by day, week or month. */
export async function spendTrend(ctx: ReportContext, bucket: 'day' | 'week' | 'month'): Promise<ReportSection> {
  const orders = await approvedOrders(ctx);
  const rows = new Map<string, any>();
  for (const po of orders) {
    const d = localDate(new Date(po.approvedAt));
    const key = bucket === 'month' ? d.slice(0, 7) : bucket === 'week' ? addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7)) : d;
    let value = 0;
    for (const item of po.items || []) {
      if (!lineInCategory(ctx, lineContext(item, po.purchaseRequisition).code)) continue;
      value += item.totalPrice ?? (item.quantity || 0) * (item.unitPrice || 0);
    }
    if (!ctx.filters.category) value = subtotalOf(po);
    addTo(rows, key, () => ({ key, orders: 0, value: 0 }), (r) => {
      r.orders += 1;
      r.value += value;
    });
  }
  const label = (key: string) =>
    bucket === 'month'
      ? new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
      : bucket === 'week'
        ? `Week of ${new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}`
        : new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const list = Array.from(rows.values())
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((r) => ({ period: label(r.key), orders: r.orders, value: round2(r.value) }));
  return {
    id: 'spend-trend',
    title: `Spend by ${bucket}`,
    description: 'Orders fully approved, excluding VAT.',
    columns: [
      { key: 'period', label: bucket === 'month' ? 'Month' : bucket === 'week' ? 'Week' : 'Day' },
      { key: 'orders', label: 'Orders', format: 'number' },
      { key: 'value', label: `Value (${ctx.currency})`, format: 'money' }
    ],
    rows: list,
    totals: list.length ? { period: 'Total', orders: list.reduce((s, r) => s + r.orders, 0), value: sumOf(list, 'value') } : undefined,
    empty: 'No orders were approved in this period.'
  };
}

export async function spendTiles(ctx: ReportContext): Promise<ReportTile[]> {
  const orders = await approvedOrders(ctx);
  const spend = (await spendBy(ctx, 'department')).totals?.value as number | undefined;
  const suppliers = new Set(orders.map((po) => idOf(po.supplier)));
  return [
    { key: 'spend', label: 'Spend approved', value: spend || 0, format: 'money' },
    { key: 'orders', label: 'Orders approved', value: orders.length, format: 'number' },
    { key: 'suppliers', label: 'Suppliers used', value: suppliers.size, format: 'number' },
    { key: 'average', label: 'Average order', value: orders.length ? round2((spend || 0) / orders.length) : 0, format: 'money' }
  ];
}

/** Savings on orders raised in the period, against the estimate and the average quotation. */
export async function savings(ctx: ReportContext): Promise<ReportSection> {
  const raised = await raisedOrders(ctx);
  const rfqIds = raised.map((po) => po.rfq).filter(Boolean);
  const ordersPerRfq = new Map<string, number>();
  const quotesByRfq = new Map<string, any[]>();
  if (rfqIds.length) {
    const counts = await PurchaseOrder.aggregate([
      { $match: { rfq: { $in: rfqIds }, isDeleted: { $ne: true }, status: { $ne: 'cancelled' } } },
      { $group: { _id: '$rfq', n: { $sum: 1 } } }
    ]);
    for (const c of counts) ordersPerRfq.set(String(c._id), c.n);
    const quotes = await Quotation.find({ rfq: { $in: rfqIds }, status: { $in: ['submitted', 'under_review', 'accepted', 'rejected'] }, isDeleted: { $ne: true } })
      .select('rfq subtotal totalAmount vatAmount')
      .lean();
    for (const q of quotes as any[]) {
      const k = idOf(q.rfq);
      if (!quotesByRfq.has(k)) quotesByRfq.set(k, []);
      quotesByRfq.get(k)!.push(q);
    }
  }
  const rows = raised.map((po) => {
    const req = po.purchaseRequisition || {};
    const awarded = subtotalOf(po);
    // Only where the order is the whole award do the estimate and the quotes cover the same goods.
    const single = po.rfq && (ordersPerRfq.get(idOf(po.rfq)) || 0) === 1;
    const values = (single ? quotesByRfq.get(idOf(po.rfq)) || [] : []).map(subtotalOf).filter((v: number) => v > 0);
    const average = values.length ? round2(values.reduce((s: number, v: number) => s + v, 0) / values.length) : null;
    const estimate = single && req.estimatedTotal > 0 ? round2(req.estimatedTotal) : null;
    return {
      po: po.poNumber,
      supplier: po.supplier?.companyName || '',
      quotes: values.length || null,
      estimate,
      average,
      awarded,
      vsEstimate: estimate !== null ? round2(estimate - awarded) : null,
      vsAverage: average !== null ? round2(average - awarded) : null,
      _ids: { po: idOf(po), supplier: idOf(po.supplier) }
    };
  });
  return {
    id: 'savings',
    title: 'Savings',
    description:
      'Orders raised in the period, against the requisition estimate and the average of the quotations received, excluding VAT. A positive figure is a saving. Orders from a split award are listed without savings.',
    columns: [
      { key: 'po', label: 'Order', link: 'po' },
      { key: 'supplier', label: 'Supplier', link: 'supplier' },
      { key: 'quotes', label: 'Quotes', format: 'number' },
      { key: 'estimate', label: 'Estimate', format: 'money' },
      { key: 'average', label: 'Average quote', format: 'money' },
      { key: 'awarded', label: 'Awarded', format: 'money' },
      { key: 'vsEstimate', label: 'Saved vs estimate', format: 'money' },
      { key: 'vsAverage', label: 'Saved vs average', format: 'money' }
    ],
    rows,
    totals: rows.length
      ? {
          po: 'Total',
          awarded: sumOf(rows, 'awarded'),
          vsEstimate: sumOf(rows.filter((r) => r.vsEstimate !== null), 'vsEstimate'),
          vsAverage: sumOf(rows.filter((r) => r.vsAverage !== null), 'vsAverage')
        }
      : undefined,
    empty: 'No orders were raised in this period.'
  };
}

/** Everything waiting for someone now, longest first. */
export async function waitingNow(ctx: ReportContext): Promise<ReportSection> {
  const rows = await memo(ctx, 'waiting', async () => {
    const out: any[] = [];
    const now = ctx.now;
    const reqStage: Record<string, string> = {
      pending_hod: 'Department head approval',
      stores_review: 'Stores review',
      pending_acceptance: 'Procurement acceptance',
      accepted: 'Procurement: put out to quote'
    };
    const reqs = await PurchaseRequisition.find({ ...requisitionMatch(ctx), status: { $in: Object.keys(reqStage) } })
      .select('requisitionNumber title department status hodApprovedAt storesReviewedAt statusHistory createdAt')
      .lean();
    for (const r of reqs as any[]) {
      const submitted = firstHistory(r.statusHistory, 'submitted') || r.createdAt;
      const since =
        r.status === 'pending_hod' ? submitted
          : r.status === 'stores_review' ? r.hodApprovedAt || submitted
            : r.status === 'pending_acceptance' ? r.storesReviewedAt || r.hodApprovedAt || submitted
              : firstHistory(r.statusHistory, 'accepted') || r.storesReviewedAt || submitted;
      out.push({ stage: reqStage[r.status], reference: r.requisitionNumber, title: r.title, department: ctx.departments.get(idOf(r.department)) || '', since, waiting: hoursBetween(since, now), _ids: { reference: idOf(r) }, _kind: 'requisition' });
    }
    if (ctx.scope.kind === 'organisation' && !ctx.filters.department && !ctx.filters.site && !ctx.filters.category && !ctx.filters.supplier) {
      const rfqs = await RFQ.find({ isDeleted: { $ne: true }, status: { $in: ['closed', 'evaluating'] } })
        .select('rfqNumber title closedAt hodSelection pmAuthorization updatedAt')
        .lean();
      for (const rfq of rfqs as any[]) {
        const authorised = Boolean(rfq.pmAuthorization?.quotation);
        const selected = Boolean(rfq.hodSelection?.quotation);
        const since = authorised ? rfq.pmAuthorization?.authorizedAt || rfq.updatedAt : selected ? rfq.hodSelection?.approvedAt || rfq.updatedAt : rfq.closedAt || rfq.updatedAt;
        out.push({
          stage: authorised ? 'Procurement: accept and raise the order' : selected ? 'Head of Procurement: authorise award' : 'Procurement: select the winner',
          reference: rfq.rfqNumber,
          title: rfq.title,
          department: '',
          since,
          waiting: hoursBetween(since, now),
          _ids: { reference: idOf(rfq) },
          _kind: 'rfq'
        });
      }
    }
    const pos = await PurchaseOrder.find({ ...(await orderMatch(ctx)), status: { $in: ['pending_hod', 'pending_dept_hod', 'pending_proc_hod', 'pending_finance', 'pending_coo', 'pending_approvals'] } })
      .populate('supplier', 'companyName')
      .select('poNumber supplier status procHodApprovedAt financeApprovedAt approvalHistory createdAt')
      .lean();
    for (const po of pos as any[]) {
      const submitted = firstHistory(po.approvalHistory, 'submitted') || po.createdAt;
      const stage = po.status === 'pending_finance' ? 'Finance: approve order' : po.status === 'pending_coo' ? 'COO: approve order' : 'Head of Procurement: approve order';
      const since = po.status === 'pending_finance' ? po.procHodApprovedAt || submitted : po.status === 'pending_coo' ? po.financeApprovedAt || submitted : submitted;
      out.push({ stage, reference: po.poNumber, title: po.supplier?.companyName || '', department: '', since, waiting: hoursBetween(since, now), _ids: { reference: idOf(po) }, _kind: 'po' });
    }
    const poIds = await scopedOrderIds(ctx);
    const invoices = await Invoice.find({
      ...(poIds ? { purchaseOrder: { $in: poIds } } : {}),
      ...(ctx.filters.supplier ? { supplier: ctx.filters.supplier } : {}),
      isDeleted: { $ne: true },
      status: { $in: ['submitted', 'variance'] }
    })
      .populate('supplier', 'companyName')
      .select('invoiceNumber supplier status createdAt')
      .lean();
    for (const inv of invoices as any[]) {
      out.push({
        stage: inv.status === 'variance' ? 'Finance: invoice with a variance' : 'Finance: match and approve invoice',
        reference: inv.invoiceNumber,
        title: inv.supplier?.companyName || '',
        department: '',
        since: inv.createdAt,
        waiting: hoursBetween(inv.createdAt, now),
        _ids: { reference: idOf(inv) },
        _kind: 'invoice'
      });
    }
    // The reference column links to whichever record the row is.
    return out
      .sort((a, b) => (b.waiting || 0) - (a.waiting || 0))
      .map(({ _kind, _ids, ...r }) => ({ ...r, _ids: { [_kind]: _ids.reference }, _link: _kind }));
  });
  return {
    id: 'waiting',
    title: 'Waiting now',
    description: 'Everything waiting for someone when this report was made, longest first.',
    columns: [
      { key: 'stage', label: 'Waiting for' },
      { key: 'reference', label: 'Reference', link: 'requisition' },
      { key: 'title', label: 'Title or supplier' },
      { key: 'department', label: 'Department' },
      { key: 'since', label: 'Since', format: 'datetime' },
      { key: 'waiting', label: 'Waiting', format: 'duration' }
    ],
    rows,
    empty: 'Nothing is waiting.'
  };
}

/** Each approval step completed in the period, with how long it took. */
function completedSteps(ctx: ReportContext): Promise<any[]> {
  return memo(ctx, 'steps', async () => {
    const steps: any[] = [];
    const add = (stage: string, reference: string, title: string, start: any, end: any, ids: Record<string, string>) => {
      const hours = hoursBetween(start, end);
      if (hours !== null) steps.push({ stage, reference, title, started: start, finished: end, duration: hours, _ids: ids });
    };
    const reqs = await PurchaseRequisition.find({
      ...requisitionMatch(ctx),
      $or: [{ hodApprovedAt: { $gte: ctx.from, $lt: ctx.to } }, { storesReviewedAt: { $gte: ctx.from, $lt: ctx.to } }, { updatedAt: { $gte: ctx.from } }]
    })
      .select('requisitionNumber title hodApprovedAt storesReviewedAt statusHistory createdAt')
      .lean();
    for (const r of reqs as any[]) {
      const submitted = firstHistory(r.statusHistory, 'submitted') || r.createdAt;
      const accepted = firstHistory(r.statusHistory, 'accepted');
      const ids = { reference: idOf(r), kind: 'requisition' };
      if (within(r.hodApprovedAt, ctx)) add('Department head approval', r.requisitionNumber, r.title, submitted, r.hodApprovedAt, ids);
      if (within(r.storesReviewedAt, ctx)) add('Stores review', r.requisitionNumber, r.title, r.hodApprovedAt || submitted, r.storesReviewedAt, ids);
      if (accepted && within(accepted, ctx)) add('Procurement acceptance', r.requisitionNumber, r.title, r.storesReviewedAt, accepted, ids);
    }
    for (const po of await raisedOrders(ctx)) {
      add('Sourcing to order', po.poNumber, po.purchaseRequisition?.title || '', firstHistory(po.purchaseRequisition?.statusHistory, 'accepted'), po.createdAt, { reference: idOf(po), kind: 'po' });
    }
    const pos = await PurchaseOrder.find({
      ...(await orderMatch(ctx)),
      $or: [{ procHodApprovedAt: { $gte: ctx.from, $lt: ctx.to } }, { financeApprovedAt: { $gte: ctx.from, $lt: ctx.to } }, { cooApprovedAt: { $gte: ctx.from, $lt: ctx.to } }]
    })
      .populate('supplier', 'companyName')
      .select('poNumber supplier procHodApprovedAt financeApprovedAt cooApprovedAt approvalHistory createdAt')
      .lean();
    for (const po of pos as any[]) {
      const submitted = firstHistory(po.approvalHistory, 'submitted') || po.createdAt;
      const ids = { reference: idOf(po), kind: 'po' };
      const name = po.supplier?.companyName || '';
      if (within(po.procHodApprovedAt, ctx)) add('Head of Procurement, order', po.poNumber, name, submitted, po.procHodApprovedAt, ids);
      if (within(po.financeApprovedAt, ctx)) add('Finance, order', po.poNumber, name, po.procHodApprovedAt || submitted, po.financeApprovedAt, ids);
      if (within(po.cooApprovedAt, ctx)) add('COO, order', po.poNumber, name, po.financeApprovedAt, po.cooApprovedAt, ids);
    }
    for (const inv of await invoicesPosted(ctx)) {
      add('Finance, invoice', inv.invoiceNumber, inv.supplier?.companyName || '', inv.createdAt, inv.approvedAt, { reference: idOf(inv), kind: 'invoice' });
    }
    return steps;
  });
}

const STEP_ORDER = ['Department head approval', 'Stores review', 'Procurement acceptance', 'Sourcing to order', 'Head of Procurement, order', 'Finance, order', 'COO, order', 'Finance, invoice'];

export async function approvalTimes(ctx: ReportContext): Promise<ReportSection> {
  const steps = await completedSteps(ctx);
  const rows = STEP_ORDER.map((stage) => {
    const hours = steps.filter((s) => s.stage === stage).map((s) => s.duration as number);
    return hours.length
      ? { stage, completed: hours.length, average: Math.round((hours.reduce((a, b) => a + b, 0) / hours.length) * 10) / 10, longest: Math.max(...hours) }
      : null;
  }).filter(Boolean) as any[];
  return {
    id: 'approval-times',
    title: 'Approval times by step',
    description: 'Steps completed in the period, and how long they took.',
    columns: [
      { key: 'stage', label: 'Step' },
      { key: 'completed', label: 'Completed', format: 'number' },
      { key: 'average', label: 'Average', format: 'duration' },
      { key: 'longest', label: 'Longest', format: 'duration' }
    ],
    rows,
    empty: 'No approval step was completed in this period.'
  };
}

export async function slowestSteps(ctx: ReportContext, max = 25): Promise<ReportSection> {
  const steps = (await completedSteps(ctx)).slice().sort((a, b) => b.duration - a.duration);
  const l = limited(steps.map(({ _ids, ...s }) => ({ ...s, _ids: { [_ids.kind]: _ids.reference }, _link: _ids.kind })), max);
  return {
    id: 'slowest-steps',
    title: 'The slowest approvals',
    description: 'Individual steps completed in the period, longest first.',
    columns: [
      { key: 'stage', label: 'Step' },
      { key: 'reference', label: 'Reference', link: 'requisition' },
      { key: 'title', label: 'Title or supplier' },
      { key: 'started', label: 'Waiting from', format: 'datetime' },
      { key: 'finished', label: 'Done', format: 'datetime' },
      { key: 'duration', label: 'Took', format: 'duration' }
    ],
    ...l,
    empty: 'No approval step was completed in this period.'
  };
}

export async function processingTime(ctx: ReportContext): Promise<ReportSection> {
  const rows = (await raisedOrders(ctx)).map((po) => {
    const req = po.purchaseRequisition || {};
    const requested = firstHistory(req.statusHistory, 'submitted') || req.createdAt;
    return {
      po: po.poNumber,
      requisition: req.requisitionNumber || '',
      title: req.title || '',
      department: ctx.departments.get(idOf(req.department)) || '',
      requested,
      ordered: po.createdAt,
      duration: hoursBetween(requested, po.createdAt),
      _ids: { po: idOf(po), requisition: idOf(req) }
    };
  });
  const known = rows.filter((r) => r.duration !== null);
  return {
    id: 'processing-time',
    title: 'Request processing time',
    description: 'For each order raised in the period, the time from the requisition being submitted to the order being raised.',
    columns: [
      { key: 'po', label: 'Order', link: 'po' },
      { key: 'requisition', label: 'Requisition', link: 'requisition' },
      { key: 'title', label: 'Title' },
      { key: 'department', label: 'Department' },
      { key: 'requested', label: 'Requested', format: 'date' },
      { key: 'ordered', label: 'Ordered', format: 'date' },
      { key: 'duration', label: 'Time taken', format: 'duration' }
    ],
    rows,
    totals: rows.length
      ? { po: 'Average', duration: known.length ? Math.round((known.reduce((s, r) => s + (r.duration as number), 0) / known.length) * 10) / 10 : null }
      : undefined,
    empty: 'No orders were raised in this period.'
  };
}

export async function missingSpecifications(ctx: ReportContext): Promise<ReportSection> {
  const rows = (await submittedRequisitions(ctx))
    .filter((r) => !r.restock)
    .map((r) => {
      const lines: any[] = r.items || [];
      // A catalogue item is specified by the catalogue; a typed-in line needs its own.
      const bare = lines.filter((l) => !l.item && !text(l.specification) && !text(l.specifications));
      return {
        requisition: r.requisitionNumber,
        title: r.title,
        department: ctx.departments.get(idOf(r.department)) || '',
        requestedBy: nameOf(r.requestedBy),
        submitted: firstHistory(r.statusHistory, 'submitted') || r.createdAt,
        lines: `${bare.length} of ${lines.length}`,
        missing: bare.length,
        status: statusLabel(r.status),
        _ids: { requisition: idOf(r) }
      };
    })
    .filter((r) => r.missing > 0)
    .map(({ missing: _m, ...r }) => r);
  return {
    id: 'missing-specifications',
    title: 'Requests without proper specifications',
    description: 'Requisitions submitted in the period with typed-in lines that have no specification. Catalogue items are specified by the catalogue.',
    columns: [
      { key: 'requisition', label: 'Requisition', link: 'requisition' },
      { key: 'title', label: 'Title' },
      { key: 'department', label: 'Department' },
      { key: 'requestedBy', label: 'Requested by' },
      { key: 'submitted', label: 'Submitted', format: 'date' },
      { key: 'lines', label: 'Lines without' },
      { key: 'status', label: 'Status' }
    ],
    rows,
    empty: 'Every requisition submitted in this period has its specifications.'
  };
}

export async function deliveriesPerOrder(ctx: ReportContext): Promise<ReportSection> {
  const rows = (await receivedGoods(ctx)).map((d) => ({
    grv: d.grv.grvNumber || '',
    date: d.date,
    po: d.po.poNumber || '',
    supplier: d.supplier,
    received: d.received,
    rejected: d.rejected,
    onTime: d.onTime === null ? 'No date set' : d.onTime ? 'On time' : 'Late',
    value: d.value,
    _ids: { po: idOf(d.po), supplier: d.supplierId }
  }));
  return {
    id: 'deliveries',
    title: 'Deliveries per order',
    description: 'Goods received on a GRV in the period. Value is what was accepted, excluding VAT.',
    columns: [
      { key: 'grv', label: 'GRV' },
      { key: 'date', label: 'Received', format: 'date' },
      { key: 'po', label: 'Order', link: 'po' },
      { key: 'supplier', label: 'Supplier', link: 'supplier' },
      { key: 'received', label: 'Received', format: 'number' },
      { key: 'rejected', label: 'Rejected', format: 'number' },
      { key: 'onTime', label: 'Delivery' },
      { key: 'value', label: 'Accepted value', format: 'money' }
    ],
    rows,
    totals: rows.length ? { grv: 'Total', received: sumOf(rows, 'received'), rejected: sumOf(rows, 'rejected'), value: sumOf(rows, 'value') } : undefined,
    empty: 'No goods were received in this period.'
  };
}

export async function deliveriesPerSupplier(ctx: ReportContext): Promise<ReportSection> {
  const map = new Map<string, any>();
  for (const d of await receivedGoods(ctx)) {
    addTo(map, d.supplier, () => ({ name: d.supplier, deliveries: 0, orders: new Set<string>(), late: 0, rejected: 0, value: 0, _ids: { supplier: d.supplierId } }), (r) => {
      r.deliveries += 1;
      r.orders.add(d.po.poNumber || '');
      if (d.onTime === false) r.late += 1;
      r.rejected += d.rejected;
      r.value += d.value;
    });
  }
  const rows = Array.from(map.values()).map((r) => ({ ...r, orders: r.orders.size, value: round2(r.value) })).sort(byValueDesc);
  return {
    id: 'deliveries-supplier',
    title: 'Deliveries per supplier',
    columns: [
      { key: 'name', label: 'Supplier', link: 'supplier' },
      { key: 'deliveries', label: 'Deliveries', format: 'number' },
      { key: 'orders', label: 'Orders', format: 'number' },
      { key: 'late', label: 'Late', format: 'number' },
      { key: 'rejected', label: 'Items rejected', format: 'number' },
      { key: 'value', label: 'Accepted value', format: 'money' }
    ],
    rows,
    totals: rows.length ? { name: 'Total', deliveries: sumOf(rows, 'deliveries'), orders: sumOf(rows, 'orders'), late: sumOf(rows, 'late'), rejected: sumOf(rows, 'rejected'), value: sumOf(rows, 'value') } : undefined,
    empty: 'No goods were received in this period.'
  };
}

export async function deliveredPerPeriod(ctx: ReportContext, bucket: 'week' | 'month'): Promise<ReportSection> {
  const map = new Map<string, any>();
  for (const d of await receivedGoods(ctx)) {
    const day = localDate(new Date(d.date));
    const key = bucket === 'month' ? day.slice(0, 7) : addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
    addTo(map, key, () => ({ key, deliveries: 0, orders: new Set<string>(), late: 0, value: 0 }), (r) => {
      r.deliveries += 1;
      r.orders.add(d.po.poNumber || '');
      if (d.onTime === false) r.late += 1;
      r.value += d.value;
    });
  }
  const rows = Array.from(map.values())
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((r) => ({
      period:
        bucket === 'month'
          ? new Date(`${r.key}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
          : `Week of ${new Date(`${r.key}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}`,
      orders: r.orders.size,
      deliveries: r.deliveries,
      late: r.late,
      value: round2(r.value)
    }));
  return {
    id: 'delivered-per-period',
    title: `Orders delivered per ${bucket}`,
    description: 'Orders with goods received on a GRV, by the week or month received.',
    columns: [
      { key: 'period', label: bucket === 'month' ? 'Month' : 'Week' },
      { key: 'orders', label: 'Orders delivered', format: 'number' },
      { key: 'deliveries', label: 'GRVs', format: 'number' },
      { key: 'late', label: 'Late', format: 'number' },
      { key: 'value', label: 'Accepted value', format: 'money' }
    ],
    rows,
    totals: rows.length ? { period: 'Total', orders: sumOf(rows, 'orders'), deliveries: sumOf(rows, 'deliveries'), late: sumOf(rows, 'late'), value: sumOf(rows, 'value') } : undefined,
    empty: 'No goods were received in this period.'
  };
}

export async function goodsReturned(ctx: ReportContext): Promise<ReportSection> {
  const rows: any[] = [];
  for (const d of await receivedGoods(ctx)) {
    for (const r of d.returns) {
      rows.push({ grv: d.grv.grvNumber || '', date: d.date, supplier: d.supplier, po: d.po.poNumber || '', ...r, _ids: { po: idOf(d.po), supplier: d.supplierId } });
    }
  }
  return {
    id: 'returns',
    title: 'Goods returned',
    description: 'Goods rejected on receipt. They stay owed by the supplier and are never paid for.',
    columns: [
      { key: 'grv', label: 'GRV' },
      { key: 'date', label: 'Date', format: 'date' },
      { key: 'supplier', label: 'Supplier', link: 'supplier' },
      { key: 'po', label: 'Order', link: 'po' },
      { key: 'item', label: 'Item' },
      { key: 'quantity', label: 'Quantity', format: 'number' },
      { key: 'reason', label: 'Reason' },
      { key: 'value', label: 'Value', format: 'money' }
    ],
    rows,
    totals: rows.length ? { grv: 'Total', quantity: sumOf(rows, 'quantity'), value: sumOf(rows, 'value') } : undefined,
    empty: 'No goods were returned in this period.'
  };
}

export async function goodsReturnedPerSupplier(ctx: ReportContext): Promise<ReportSection> {
  const map = new Map<string, any>();
  for (const d of await receivedGoods(ctx)) {
    if (!d.returns.length) continue;
    addTo(map, d.supplier, () => ({ name: d.supplier, deliveries: 0, lines: 0, quantity: 0, value: 0, _ids: { supplier: d.supplierId } }), (r) => {
      r.deliveries += 1;
      for (const x of d.returns) {
        r.lines += 1;
        r.quantity += x.quantity;
        r.value += x.value;
      }
    });
  }
  const rows = Array.from(map.values()).map((r) => ({ ...r, value: round2(r.value) })).sort(byValueDesc);
  return {
    id: 'returns-supplier',
    title: 'Goods returned per supplier',
    columns: [
      { key: 'name', label: 'Supplier', link: 'supplier' },
      { key: 'deliveries', label: 'GRVs with returns', format: 'number' },
      { key: 'lines', label: 'Lines', format: 'number' },
      { key: 'quantity', label: 'Quantity', format: 'number' },
      { key: 'value', label: 'Value', format: 'money' }
    ],
    rows,
    totals: rows.length ? { name: 'Total', deliveries: sumOf(rows, 'deliveries'), lines: sumOf(rows, 'lines'), quantity: sumOf(rows, 'quantity'), value: sumOf(rows, 'value') } : undefined,
    empty: 'No goods were returned in this period.'
  };
}

/** Orders with goods accepted but not fully paid, now. */
export async function deliveredOnCredit(ctx: ReportContext): Promise<ReportSection> {
  const orders = await PurchaseOrder.find({
    ...(await orderMatch(ctx)),
    status: { $in: ['partially_received', 'completed', 'issued'] },
    'items.quantityReceived': { $gt: 0 }
  })
    .populate('supplier', 'companyName')
    .select('poNumber supplier items subtotal vatAmount totalAmount totalPaid paymentTerms')
    .lean();
  const ids = (orders as any[]).map((po) => po._id);
  const first = new Map<string, Date>();
  if (ids.length) {
    const firsts = await Delivery.aggregate([
      { $match: { purchaseOrder: { $in: ids }, isDeleted: { $ne: true }, status: { $ne: 'pending' } } },
      { $group: { _id: '$purchaseOrder', first: { $min: { $ifNull: ['$receivedAt', '$createdAt'] } } } }
    ]);
    for (const f of firsts) first.set(String(f._id), f.first);
  }
  const rows = (orders as any[])
    .map((po) => {
      const goods = (po.items || []).reduce((s: number, i: any) => s + (i.quantityReceived || 0) * (i.unitPrice || 0), 0);
      const sub = po.subtotal || goods || 1;
      const delivered = round2(goods * (1 + (po.vatAmount || 0) / sub));
      const paid = round2(po.totalPaid || 0);
      const firstDelivered = first.get(String(po._id));
      return {
        po: po.poNumber,
        supplier: po.supplier?.companyName || '',
        firstDelivered,
        delivered,
        paid,
        owed: round2(delivered - paid),
        terms: po.paymentTerms || '',
        days: firstDelivered ? Math.floor((ctx.now.getTime() - new Date(firstDelivered).getTime()) / DAY_MS) : null,
        _ids: { po: idOf(po), supplier: idOf(po.supplier) }
      };
    })
    .filter((r) => r.owed > 0.005 && r.firstDelivered && new Date(r.firstDelivered).getTime() < ctx.to.getTime())
    .sort((a, b) => (b.days || 0) - (a.days || 0));
  return {
    id: 'credit',
    title: 'Orders delivered on credit',
    description: 'Orders with goods accepted but not yet fully paid, at the time of this report, oldest delivery first. Values include VAT.',
    columns: [
      { key: 'po', label: 'Order', link: 'po' },
      { key: 'supplier', label: 'Supplier', link: 'supplier' },
      { key: 'firstDelivered', label: 'First delivered', format: 'date' },
      { key: 'delivered', label: 'Delivered value', format: 'money' },
      { key: 'paid', label: 'Paid', format: 'money' },
      { key: 'owed', label: 'Owed', format: 'money' },
      { key: 'terms', label: 'Terms' },
      { key: 'days', label: 'Days since', format: 'number' }
    ],
    rows,
    totals: rows.length ? { po: 'Total', delivered: sumOf(rows, 'delivered'), paid: sumOf(rows, 'paid'), owed: sumOf(rows, 'owed') } : undefined,
    empty: 'Nothing delivered is waiting to be paid.'
  };
}

export async function invoicesPostedSection(ctx: ReportContext): Promise<ReportSection> {
  const rows = (await invoicesPosted(ctx)).map((inv: any) => ({
    invoice: inv.invoiceNumber,
    supplierInvoice: inv.vendorInvoiceNumber || '',
    supplier: inv.supplier?.companyName || '',
    po: inv.purchaseOrder?.poNumber || '',
    approved: inv.approvedAt,
    by: nameOf(inv.approvedBy),
    match: inv.varianceOverride ? 'Approved with a variance' : 'Matched',
    amount: round2(inv.totalAmount || 0),
    _ids: { invoice: idOf(inv), po: idOf(inv.purchaseOrder), supplier: idOf(inv.supplier) }
  }));
  return {
    id: 'invoices',
    title: 'Orders with invoices posted by Finance',
    description: 'Supplier invoices matched and approved by Finance in the period.',
    columns: [
      { key: 'invoice', label: 'Invoice', link: 'invoice' },
      { key: 'supplierInvoice', label: 'Supplier invoice' },
      { key: 'supplier', label: 'Supplier', link: 'supplier' },
      { key: 'po', label: 'Order', link: 'po' },
      { key: 'approved', label: 'Approved', format: 'date' },
      { key: 'by', label: 'By' },
      { key: 'match', label: 'Three-way match' },
      { key: 'amount', label: 'Amount', format: 'money' }
    ],
    rows,
    totals: rows.length ? { invoice: 'Total', amount: sumOf(rows, 'amount') } : undefined,
    empty: 'No invoices were approved in this period.'
  };
}

export async function paidOrders(ctx: ReportContext): Promise<ReportSection> {
  const rows = (await paymentsMade(ctx)).map((p) => ({
    payment: p.paymentNumber,
    date: p.paymentDate,
    supplier: p.supplier?.companyName || '',
    orders: p.invoices.map((i: any) => i.purchaseOrder?.poNumber).filter(Boolean).join(', '),
    invoices: p.invoices.map((i: any) => i.invoiceNumber).join(', '),
    method: String(p.paymentMethod || '').replace(/_/g, ' '),
    reference: p.reference || '',
    amount: p.amountInScope,
    _ids: { supplier: idOf(p.supplier), po: p.invoices.length === 1 ? idOf(p.invoices[0].purchaseOrder) : undefined }
  }));
  return {
    id: 'payments',
    title: 'Paid orders',
    description: 'Payments recorded in the period, including VAT.',
    columns: [
      { key: 'payment', label: 'Payment' },
      { key: 'date', label: 'Date', format: 'date' },
      { key: 'supplier', label: 'Supplier', link: 'supplier' },
      { key: 'orders', label: 'Orders', link: 'po' },
      { key: 'invoices', label: 'Invoices' },
      { key: 'method', label: 'Method' },
      { key: 'reference', label: 'Reference' },
      { key: 'amount', label: 'Amount', format: 'money' }
    ],
    rows,
    totals: rows.length ? { payment: 'Total', amount: sumOf(rows, 'amount') } : undefined,
    empty: 'No payments were recorded in this period.'
  };
}

export async function paidPerCategory(ctx: ReportContext): Promise<ReportSection> {
  const map = new Map<string, any>();
  let total = 0;
  for (const p of await paymentsMade(ctx)) {
    const invoiceTotal = p.invoices.reduce((s: number, i: any) => s + (i.totalAmount || 0), 0) || p.invoices.length;
    for (const inv of p.invoices) {
      const part = p.amountInScope * ((inv.totalAmount || 1) / invoiceTotal);
      const po = inv.purchaseOrder || {};
      const lines: any[] = po.items || [];
      const linesTotal = lines.reduce((s, l) => s + (l.totalPrice || 0), 0);
      if (!lines.length || !linesTotal) {
        if (ctx.filters.category) continue;
        addTo(map, 'Not categorised', () => ({ name: 'Not categorised', value: 0 }), (r) => { r.value += part; });
        total += part;
        continue;
      }
      for (const l of lines) {
        const lc = lineContext(l, po.purchaseRequisition);
        if (!lineInCategory(ctx, lc.code)) continue;
        const share = part * ((l.totalPrice || 0) / linesTotal);
        addTo(map, lc.category, () => ({ name: lc.category, value: 0 }), (r) => { r.value += share; });
        total += share;
      }
    }
  }
  const rows = Array.from(map.values()).map((r) => ({ ...r, value: round2(r.value), share: total ? Math.round((r.value / total) * 1000) / 10 : 0 })).sort(byValueDesc);
  return {
    id: 'paid-category',
    title: 'Paid orders per category',
    description: 'Payments recorded in the period, spread over the categories of the orders paid, including VAT.',
    columns: [
      { key: 'name', label: 'Category' },
      { key: 'share', label: 'Share', format: 'percent' },
      { key: 'value', label: `Paid (${ctx.currency})`, format: 'money' }
    ],
    rows,
    totals: rows.length ? { name: 'Total', share: 100, value: round2(total) } : undefined,
    empty: 'No payments were recorded in this period.'
  };
}

/** Suppliers that delivered or quoted in the period, ranked on delivery and cost. */
export async function supplierRanking(ctx: ReportContext): Promise<ReportSection> {
  const ranking = new Map<string, any>();
  const of = (name: string, id: string) => {
    if (!ranking.has(name)) ranking.set(name, { name, id, deliveries: 0, dated: 0, onTime: 0, received: 0, rejected: 0, quotes: 0, priceIndex: [] as number[] });
    return ranking.get(name);
  };
  for (const d of await receivedGoods(ctx)) {
    const r = of(d.supplier, d.supplierId);
    r.deliveries += 1;
    if (d.onTime !== null) {
      r.dated += 1;
      if (d.onTime) r.onTime += 1;
    }
    r.received += d.received;
    r.rejected += d.rejected;
  }
  const closed = await RFQ.find({ isDeleted: { $ne: true }, closedAt: { $gte: ctx.from, $lt: ctx.to } }).select('_id').lean();
  if (closed.length) {
    const quotes = await Quotation.find({
      rfq: { $in: closed.map((r: any) => r._id) },
      status: { $in: ['submitted', 'under_review', 'accepted', 'rejected'] },
      isDeleted: { $ne: true },
      ...(ctx.filters.supplier ? { supplier: ctx.filters.supplier } : {})
    })
      .populate('supplier', 'companyName')
      .select('rfq supplier subtotal totalAmount vatAmount')
      .lean();
    const all = ctx.filters.supplier
      ? await Quotation.find({ rfq: { $in: closed.map((r: any) => r._id) }, status: { $in: ['submitted', 'under_review', 'accepted', 'rejected'] }, isDeleted: { $ne: true } })
          .select('rfq subtotal totalAmount vatAmount')
          .lean()
      : quotes;
    const lowest = new Map<string, number>();
    for (const q of all as any[]) {
      const v = subtotalOf(q);
      if (v > 0) lowest.set(idOf(q.rfq), Math.min(lowest.get(idOf(q.rfq)) ?? Infinity, v));
    }
    for (const q of quotes as any[]) {
      const v = subtotalOf(q);
      const low = lowest.get(idOf(q.rfq));
      if (!(v > 0) || !low) continue;
      const r = of(q.supplier?.companyName || 'Unknown supplier', idOf(q.supplier));
      r.quotes += 1;
      r.priceIndex.push(v / low);
    }
  }
  const evaluations = await SupplierEvaluation.find({ status: 'approved' }).populate('supplier', 'companyName').sort({ createdAt: -1 }).select('supplier overallScore').lean();
  const latest = new Map<string, number>();
  for (const e of evaluations as any[]) {
    const n = e.supplier?.companyName;
    if (n && !latest.has(n)) latest.set(n, e.overallScore);
  }
  const rows = Array.from(ranking.values())
    .map((r) => {
      const onTimeRate = r.dated ? r.onTime / r.dated : null;
      const acceptRate = r.received ? (r.received - r.rejected) / r.received : null;
      const parts = [onTimeRate, acceptRate].filter((x): x is number => x !== null);
      const deliveryScore = parts.length ? (parts.reduce((a, b) => a + b, 0) / parts.length) * 100 : null;
      const index = r.priceIndex.length ? r.priceIndex.reduce((a: number, b: number) => a + b, 0) / r.priceIndex.length : null;
      const costScore = index ? 100 / index : null;
      const both = [deliveryScore, costScore].filter((x): x is number => x !== null);
      return {
        name: r.name,
        deliveries: r.deliveries,
        onTime: onTimeRate === null ? null : Math.round(onTimeRate * 1000) / 10,
        accepted: acceptRate === null ? null : Math.round(acceptRate * 1000) / 10,
        quotes: r.quotes,
        aboveLowest: index === null ? null : Math.round((index - 1) * 1000) / 10,
        evaluation: latest.has(r.name) ? latest.get(r.name) : null,
        score: both.length ? Math.round((both.reduce((a, b) => a + b, 0) / both.length) * 10) / 10 : null,
        _ids: { supplier: r.id }
      };
    })
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
    .map((r, i) => ({ rank: i + 1, ...r }));
  return {
    id: 'ranking',
    title: 'Supplier ranking',
    description:
      'Suppliers that delivered or quoted in the period. Delivery is the share delivered on time and the share accepted; cost is how their quotes compared with the lowest on each RFQ. The score is the average of the two, out of 100.',
    columns: [
      { key: 'rank', label: 'Rank', format: 'number' },
      { key: 'name', label: 'Supplier', link: 'supplier' },
      { key: 'deliveries', label: 'Deliveries', format: 'number' },
      { key: 'onTime', label: 'On time', format: 'percent' },
      { key: 'accepted', label: 'Accepted', format: 'percent' },
      { key: 'quotes', label: 'Quotes', format: 'number' },
      { key: 'aboveLowest', label: 'Above lowest', format: 'percent' },
      { key: 'evaluation', label: 'Evaluation (of 5)', format: 'number' },
      { key: 'score', label: 'Score', format: 'number' }
    ],
    rows,
    empty: 'No supplier delivered or quoted in this period.'
  };
}

export async function lowStock(ctx: ReportContext): Promise<ReportSection> {
  const rows = await Inventory.aggregate([
    ...withLiveItem(ctx.filters.site ? { site: new mongoose.Types.ObjectId(ctx.filters.site) } : {}),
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
  return {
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
    rows: (rows as any[]).map((r) => ({ code: r.code, name: r.name, site: r.site, onHand: r.onHand, level: r.level ?? null, state: r.out ? 'Out of stock' : 'Low' })),
    empty: 'No item is low.'
  };
}

function supplierChanges(ctx: ReportContext) {
  return memo(ctx, 'supplierChanges', async () => {
    const soon = new Date(ctx.now.getTime() + 30 * DAY_MS);
    const suppliers = await SupplierProfile.find({
      isDeleted: { $ne: true },
      ...(ctx.filters.supplier ? { _id: ctx.filters.supplier } : {}),
      $or: [{ createdAt: { $gte: ctx.from, $lt: ctx.to } }, { 'statusHistory.at': { $gte: ctx.from, $lt: ctx.to } }, { 'complianceDocuments.expiryDate': { $lte: soon } }]
    })
      .select('companyName supplierCode status createdAt statusHistory complianceDocuments.documentType complianceDocuments.expiryDate categories')
      .lean();
    const created: any[] = [];
    const activated: any[] = [];
    const expiring: any[] = [];
    for (const s of suppliers as any[]) {
      const ids = { supplier: idOf(s) };
      if (within(s.createdAt, ctx)) {
        created.push({ name: s.companyName, code: s.supplierCode || '', categories: (s.categories || []).map((c: string) => getCategoryName(c) || c).join(', '), registered: s.createdAt, status: statusLabel(s.status), _ids: ids });
      }
      const activation = (s.statusHistory || []).find((h: any) => h.to === 'active' && within(h.at, ctx));
      if (activation) activated.push({ name: s.companyName, code: s.supplierCode || '', at: activation.at, _ids: ids });
      for (const doc of s.complianceDocuments || []) {
        if (!doc.expiryDate) continue;
        const days = Math.floor((new Date(doc.expiryDate).getTime() - ctx.now.getTime()) / DAY_MS);
        if (days <= 30) expiring.push({ name: s.companyName, document: String(doc.documentType || '').replace(/_/g, ' '), expiry: doc.expiryDate, days, _ids: ids });
      }
    }
    expiring.sort((a, b) => a.days - b.days);
    return { created, activated, expiring };
  });
}

export async function newSuppliers(ctx: ReportContext): Promise<ReportSection> {
  return {
    id: 'new-suppliers',
    title: 'New suppliers',
    columns: [
      { key: 'name', label: 'Supplier', link: 'supplier' },
      { key: 'code', label: 'Code' },
      { key: 'categories', label: 'Categories' },
      { key: 'registered', label: 'Registered', format: 'date' },
      { key: 'status', label: 'Status' }
    ],
    rows: (await supplierChanges(ctx)).created,
    empty: 'No supplier registered in this period.'
  };
}

export async function activatedSuppliers(ctx: ReportContext): Promise<ReportSection> {
  return {
    id: 'activated',
    title: 'Suppliers activated',
    columns: [
      { key: 'name', label: 'Supplier', link: 'supplier' },
      { key: 'code', label: 'Code' },
      { key: 'at', label: 'Activated', format: 'date' }
    ],
    rows: (await supplierChanges(ctx)).activated,
    empty: 'No supplier was activated in this period.'
  };
}

export async function expiringDocuments(ctx: ReportContext): Promise<ReportSection> {
  return {
    id: 'expiring',
    title: 'Supplier documents expiring',
    description: 'Documents expired or expiring within 30 days. An expired required document stops new awards to that supplier.',
    columns: [
      { key: 'name', label: 'Supplier', link: 'supplier' },
      { key: 'document', label: 'Document' },
      { key: 'expiry', label: 'Expires', format: 'date' },
      { key: 'days', label: 'Days left', format: 'number' }
    ],
    rows: (await supplierChanges(ctx)).expiring,
    empty: 'No document expires within 30 days.'
  };
}

/** Whether anything happened in the period, or anything is waiting: a daily pack with neither is not sent. */
export async function hasActivity(ctx: ReportContext): Promise<boolean> {
  const counts = await Promise.all([
    submittedRequisitions(ctx), approvedOrders(ctx), raisedOrders(ctx), receivedGoods(ctx), invoicesPosted(ctx), paymentsMade(ctx)
  ]);
  if (counts.some((c) => c.length > 0)) return true;
  return (await waitingNow(ctx)).rows.length > 0;
}
