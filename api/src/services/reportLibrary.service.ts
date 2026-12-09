import mongoose from 'mongoose';
import { getCategoryName } from '@fossil/shared';
import { Department, Site, SupplierProfile, PurchaseRequisition } from '../models/index.js';
import { getSbu } from '../tenancy/sbuContext.js';
import { getDocumentBranding } from './sbuSettings.service.js';
import {
  asAtLabel,
  rangeWindow,
  REPORT_TIME_ZONE,
  type ReportDocument,
  type ReportScope,
  type ReportSection,
  type ReportTile
} from './reportCore.service.js';
import * as data from './reportData.service.js';

/**
 * The report library: each procurement report by name, as the procurement
 * department listed them, to run on its own with its own filters and download.
 *
 * Like an ERP's report manager, a reader picks one report, sets the period and
 * filters, and gets just that report on screen, as a PDF or in Excel. Each
 * report says which filters apply to it, so the screen offers only those.
 */

export type FilterKey = 'department' | 'site' | 'supplier' | 'category';

export interface LibraryReport {
  id: string;
  group: string;
  title: string;
  description: string;
  filters: FilterKey[];
  /** A choice of how to break the report down. */
  showBy?: { label: string; options: Array<{ value: string; label: string }>; default: string };
  /** Shows what stands now, so it takes no period. */
  asAtNow?: boolean;
  /** For readers of the whole organisation; not offered to department heads. */
  organisationOnly?: boolean;
  build?: (ctx: data.ReportContext, showBy?: string) => Promise<{ summary?: ReportTile[]; sections: ReportSection[] }>;
}

export const REPORT_GROUPS = [
  { id: 'requests', title: 'Requests and approvals' },
  { id: 'spend', title: 'Spend and savings' },
  { id: 'deliveries', title: 'Orders and deliveries' },
  { id: 'payments', title: 'Invoices and payments' },
  { id: 'suppliers', title: 'Suppliers and stock' },
  { id: 'packs', title: 'Report packs' }
];

const ALL: FilterKey[] = ['department', 'site', 'supplier', 'category'];
const tile = (key: string, label: string, value: number, format: ReportTile['format']): ReportTile => ({ key, label, value, format });
const total = (s: ReportSection, key: string) => Number(s.totals?.[key] ?? 0);
const days = (ctx: data.ReportContext) => Math.round((ctx.to.getTime() - ctx.from.getTime()) / 86_400_000);

export const LIBRARY: LibraryReport[] = [
  // ── Requests and approvals ──
  {
    id: 'requests-without-specifications',
    group: 'requests',
    title: 'Requests without proper specifications',
    description: 'Requisitions with typed-in lines that have no specification: the incomplete requests suppliers cannot quote on.',
    filters: ['department', 'site', 'category'],
    build: async (ctx) => {
      const section = await data.missingSpecifications(ctx);
      const submitted = (await data.submittedRequisitions(ctx)).length;
      return {
        summary: [
          tile('submitted', 'Requisitions submitted', submitted, 'number'),
          tile('missing', 'Without specifications', section.rows.length, 'number'),
          tile('share', 'Share', submitted ? Math.round((section.rows.length / submitted) * 1000) / 10 : 0, 'percent')
        ],
        sections: [section]
      };
    }
  },
  {
    id: 'approval-delays',
    group: 'requests',
    title: 'Approval delays',
    description: 'How long each approval step took, from the department head to Finance, and the slowest approvals.',
    filters: ['department', 'site', 'supplier'],
    build: async (ctx) => {
      const steps = await data.approvalTimes(ctx);
      const slowest = await data.slowestSteps(ctx);
      const count = steps.rows.reduce((s: number, r: any) => s + r.completed, 0);
      return {
        summary: [
          tile('steps', 'Steps completed', count, 'number'),
          tile('longest', 'Longest single wait', Number((slowest.rows[0] as any)?.duration ?? 0), 'duration')
        ],
        sections: [steps, slowest]
      };
    }
  },
  {
    id: 'request-processing-time',
    group: 'requests',
    title: 'Request processing time',
    description: 'From the requisition being submitted to the purchase order being raised, for each order.',
    filters: ALL,
    build: async (ctx) => {
      const s = await data.processingTime(ctx);
      const known = s.rows.map((r: any) => r.duration).filter((d: any) => d !== null) as number[];
      return {
        summary: [
          tile('orders', 'Orders raised', s.rows.length, 'number'),
          tile('average', 'Average time', Number(s.totals?.duration ?? 0), 'duration'),
          tile('longest', 'Longest', known.length ? Math.max(...known) : 0, 'duration')
        ],
        sections: [s]
      };
    }
  },
  {
    id: 'waiting',
    group: 'requests',
    title: 'Waiting now',
    description: 'Every requisition, award, order and invoice waiting for someone, and for how long.',
    filters: ['department', 'site', 'supplier'],
    asAtNow: true,
    build: async (ctx) => {
      const s = await data.waitingNow(ctx);
      return {
        summary: [
          tile('waiting', 'Waiting', s.rows.length, 'number'),
          tile('longest', 'Longest wait', Number((s.rows[0] as any)?.waiting ?? 0), 'duration')
        ],
        sections: [s]
      };
    }
  },

  // ── Spend and savings ──
  {
    id: 'spend-analysis',
    group: 'spend',
    title: 'Spend analysis',
    description: 'Spend over the period and where it went: by department, supplier and category.',
    filters: ALL,
    build: async (ctx) => ({
      summary: await data.spendTiles(ctx),
      sections: [
        await data.spendTrend(ctx, days(ctx) <= 31 ? 'day' : days(ctx) <= 120 ? 'week' : 'month'),
        await data.spendBy(ctx, 'department'),
        { ...(await data.spendBy(ctx, 'supplier')), title: 'Spend by supplier' },
        await data.spendBy(ctx, 'category')
      ]
    })
  },
  {
    id: 'expenditure',
    group: 'spend',
    title: 'Expenditure per category, site, vehicle or machine',
    description: 'Approved spend broken down the way you choose.',
    filters: ALL,
    showBy: {
      label: 'Show by',
      default: 'category',
      options: [
        { value: 'category', label: 'Category' },
        { value: 'site', label: 'Site' },
        { value: 'machine', label: 'Vehicle or machine' },
        { value: 'department', label: 'Department' },
        { value: 'supplier', label: 'Supplier' }
      ]
    },
    build: async (ctx, showBy) => {
      const dim = (['category', 'site', 'machine', 'department', 'supplier'].includes(showBy || '') ? showBy : 'category') as data.SpendDimension;
      const s = await data.spendBy(ctx, dim);
      return {
        summary: [
          tile('spend', 'Spend', total(s, 'value'), 'money'),
          tile('count', s.columns[1].label, total(s, 'count'), 'number'),
          tile('groups', { category: 'Categories', site: 'Sites', machine: 'Vehicles or machines', department: 'Departments', supplier: 'Suppliers' }[dim], s.rows.length, 'number')
        ],
        sections: [s]
      };
    }
  },
  {
    id: 'savings',
    group: 'spend',
    title: 'Savings report',
    description: 'What was saved on each order against the requisition estimate and the average quotation.',
    filters: ALL,
    build: async (ctx) => {
      const s = await data.savings(ctx);
      return {
        summary: [
          tile('orders', 'Orders raised', s.rows.length, 'number'),
          tile('awarded', 'Awarded', total(s, 'awarded'), 'money'),
          tile('vsEstimate', 'Saved vs estimate', total(s, 'vsEstimate'), 'money'),
          tile('vsAverage', 'Saved vs average quote', total(s, 'vsAverage'), 'money')
        ],
        sections: [s]
      };
    }
  },

  // ── Orders and deliveries ──
  {
    id: 'deliveries',
    group: 'deliveries',
    title: 'Deliveries per order and per supplier',
    description: 'Every GRV in the period, on time or late, and each supplier\'s deliveries.',
    filters: ALL,
    build: async (ctx) => {
      const perOrder = await data.deliveriesPerOrder(ctx);
      const perSupplier = await data.deliveriesPerSupplier(ctx);
      return {
        summary: [
          tile('grvs', 'Deliveries', perOrder.rows.length, 'number'),
          tile('orders', 'Orders delivered', new Set(perOrder.rows.map((r: any) => r.po)).size, 'number'),
          tile('late', 'Late', perOrder.rows.filter((r: any) => r.onTime === 'Late').length, 'number'),
          tile('value', 'Accepted value', total(perOrder, 'value'), 'money')
        ],
        sections: [perOrder, perSupplier]
      };
    }
  },
  {
    id: 'orders-delivered',
    group: 'deliveries',
    title: 'Orders delivered per week or month',
    description: 'How many orders were delivered each week or month, and how many late.',
    filters: ALL,
    showBy: { label: 'Per', default: 'week', options: [{ value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }] },
    build: async (ctx, showBy) => {
      const s = await data.deliveredPerPeriod(ctx, showBy === 'month' ? 'month' : 'week');
      return {
        summary: [tile('orders', 'Orders delivered', total(s, 'orders'), 'number'), tile('late', 'Late deliveries', total(s, 'late'), 'number'), tile('value', 'Accepted value', total(s, 'value'), 'money')],
        sections: [s]
      };
    }
  },
  {
    id: 'goods-returned',
    group: 'deliveries',
    title: 'Goods returned',
    description: 'Goods rejected on receipt, with the reason, the supplier and the order.',
    filters: ALL,
    build: async (ctx) => {
      const s = await data.goodsReturned(ctx);
      return {
        summary: [tile('lines', 'Lines returned', s.rows.length, 'number'), tile('quantity', 'Quantity', total(s, 'quantity'), 'number'), tile('value', 'Value', total(s, 'value'), 'money')],
        sections: [s]
      };
    }
  },
  {
    id: 'goods-returned-supplier',
    group: 'deliveries',
    title: 'Goods returned per supplier',
    description: 'Which suppliers had goods rejected, how often and for how much.',
    filters: ALL,
    build: async (ctx) => {
      const s = await data.goodsReturnedPerSupplier(ctx);
      return { summary: [tile('suppliers', 'Suppliers', s.rows.length, 'number'), tile('value', 'Value returned', total(s, 'value'), 'money')], sections: [s] };
    }
  },
  {
    id: 'delivered-on-credit',
    group: 'deliveries',
    title: 'Orders delivered on credit',
    description: 'Orders with goods accepted but not yet fully paid, oldest first.',
    filters: ALL,
    asAtNow: true,
    build: async (ctx) => {
      const s = await data.deliveredOnCredit(ctx);
      return {
        summary: [tile('orders', 'Orders', s.rows.length, 'number'), tile('owed', 'Owed', total(s, 'owed'), 'money'), tile('oldest', 'Oldest (days)', Number((s.rows[0] as any)?.days ?? 0), 'number')],
        sections: [s]
      };
    }
  },

  // ── Invoices and payments ──
  {
    id: 'invoices-posted',
    group: 'payments',
    title: 'Orders with invoices posted by Finance',
    description: 'Supplier invoices Finance matched and approved, with the order each is for.',
    filters: ALL,
    build: async (ctx) => {
      const s = await data.invoicesPostedSection(ctx);
      return {
        summary: [
          tile('invoices', 'Invoices posted', s.rows.length, 'number'),
          tile('amount', 'Amount', total(s, 'amount'), 'money'),
          tile('variance', 'Approved with a variance', s.rows.filter((r: any) => r.match !== 'Matched').length, 'number')
        ],
        sections: [s]
      };
    }
  },
  {
    id: 'paid-orders',
    group: 'payments',
    title: 'Paid orders',
    description: 'Payments recorded, with the orders and invoices they paid.',
    filters: ALL,
    build: async (ctx) => {
      const s = await data.paidOrders(ctx);
      return {
        summary: [
          tile('payments', 'Payments', s.rows.length, 'number'),
          tile('amount', 'Paid', total(s, 'amount'), 'money'),
          tile('suppliers', 'Suppliers paid', new Set(s.rows.map((r: any) => r.supplier)).size, 'number')
        ],
        sections: [s]
      };
    }
  },
  {
    id: 'paid-per-category',
    group: 'payments',
    title: 'Paid orders per category',
    description: 'What was paid, spread over the categories of the orders paid.',
    filters: ALL,
    build: async (ctx) => {
      const s = await data.paidPerCategory(ctx);
      return { summary: [tile('amount', 'Paid', total(s, 'value'), 'money'), tile('categories', 'Categories', s.rows.length, 'number')], sections: [s] };
    }
  },

  // ── Suppliers and stock ──
  {
    id: 'supplier-ranking',
    group: 'suppliers',
    title: 'Supplier ranking based on delivery and cost',
    description: 'Suppliers ranked on delivering on time, goods accepted and how their prices compared.',
    filters: ['supplier'],
    organisationOnly: true,
    build: async (ctx) => {
      const s = await data.supplierRanking(ctx);
      return { summary: [tile('suppliers', 'Suppliers ranked', s.rows.length, 'number')], sections: [s] };
    }
  },
  {
    id: 'supplier-documents',
    group: 'suppliers',
    title: 'Supplier documents expiring',
    description: 'Compliance documents expired or expiring within 30 days.',
    filters: ['supplier'],
    asAtNow: true,
    organisationOnly: true,
    build: async (ctx) => {
      const s = await data.expiringDocuments(ctx);
      return {
        summary: [tile('documents', 'Documents', s.rows.length, 'number'), tile('expired', 'Already expired', s.rows.filter((r: any) => r.days < 0).length, 'number')],
        sections: [s]
      };
    }
  },
  {
    id: 'new-suppliers',
    group: 'suppliers',
    title: 'New and activated suppliers',
    description: 'Suppliers registered, and suppliers approved for work, in the period.',
    filters: [],
    organisationOnly: true,
    build: async (ctx) => {
      const created = await data.newSuppliers(ctx);
      const activated = await data.activatedSuppliers(ctx);
      return { summary: [tile('new', 'Registered', created.rows.length, 'number'), tile('activated', 'Activated', activated.rows.length, 'number')], sections: [created, activated] };
    }
  },
  {
    id: 'low-stock',
    group: 'suppliers',
    title: 'Low stock',
    description: 'Items at or below their reorder level, at every site.',
    filters: ['site'],
    asAtNow: true,
    organisationOnly: true,
    build: async (ctx) => {
      const s = await data.lowStock(ctx);
      return {
        summary: [tile('low', 'Items low', s.rows.length, 'number'), tile('out', 'Out of stock', s.rows.filter((r: any) => r.state === 'Out of stock').length, 'number')],
        sections: [s]
      };
    }
  },

  // ── Packs ──
  {
    id: 'pack',
    group: 'packs',
    title: 'Daily, weekly or monthly pack',
    description: 'Every report in one document, as emailed each morning, on Mondays and on the 1st.',
    filters: []
  }
];

export function reportsFor(scope: ReportScope): LibraryReport[] {
  return LIBRARY.filter((r) => scope.kind === 'organisation' || !r.organisationOnly);
}

const OBJECT_ID = /^[a-f0-9]{24}$/i;

export interface RunOptions {
  reportId: string;
  startDate: string;
  endDate: string;
  filters: data.ReportFilters;
  showBy?: string;
  scope: ReportScope;
  now?: Date;
}

/** Filters that are not well formed, or not offered for this report, are dropped. */
export function cleanFilters(report: LibraryReport, raw: Record<string, unknown>): data.ReportFilters {
  const out: data.ReportFilters = {};
  for (const key of report.filters) {
    const value = typeof raw[key] === 'string' ? (raw[key] as string).trim() : '';
    if (!value) continue;
    if (key === 'category' ? /^[A-Z0-9-]{2,30}$/.test(value) : OBJECT_ID.test(value)) out[key] = value;
  }
  return out;
}

export async function runLibraryReport(options: RunOptions): Promise<ReportDocument> {
  const report = LIBRARY.find((r) => r.id === options.reportId && r.build);
  if (!report || !report.build) throw Object.assign(new Error('There is no such report'), { status: 404 });
  if (report.organisationOnly && options.scope.kind !== 'organisation') {
    throw Object.assign(new Error('This report covers the whole organisation'), { status: 403 });
  }
  const now = options.now || new Date();
  const window = rangeWindow(options.startDate, options.endDate);
  const ctx = await data.createContext({
    from: window.from,
    to: report.asAtNow ? now : window.to,
    startDate: window.startDate,
    endDate: window.endDate,
    scope: options.scope,
    filters: options.filters,
    now
  });
  const showBy = report.showBy ? options.showBy || report.showBy.default : undefined;
  const result = await report.build(ctx, showBy);

  // The filters in words, for the heading and the PDF.
  const filters: Array<{ label: string; value: string }> = [];
  if (options.filters.department) filters.push({ label: 'Department', value: ctx.departments.get(options.filters.department) || 'Unknown' });
  if (options.filters.site) filters.push({ label: 'Site', value: ctx.sites.get(options.filters.site) || 'Unknown' });
  if (options.filters.supplier) {
    const s = (await SupplierProfile.findById(options.filters.supplier).select('companyName').lean()) as any;
    filters.push({ label: 'Supplier', value: s?.companyName || 'Unknown' });
  }
  if (options.filters.category) filters.push({ label: 'Category', value: getCategoryName(options.filters.category) || options.filters.category });
  if (report.showBy && showBy) filters.push({ label: report.showBy.label, value: report.showBy.options.find((o) => o.value === showBy)?.label || showBy });

  const sbu = getSbu();
  const branding = await getDocumentBranding();
  return {
    reportId: report.id,
    title: report.title,
    description: report.description,
    label: report.asAtNow ? asAtLabel(now) : window.label,
    startDate: window.startDate,
    endDate: window.endDate,
    from: ctx.from.toISOString(),
    to: ctx.to.toISOString(),
    generatedAt: now.toISOString(),
    timeZone: REPORT_TIME_ZONE,
    organisation: { code: sbu?.code || '', name: sbu?.name || branding.legalName, legalName: branding.legalName, currency: ctx.currency },
    scope: options.scope,
    filters,
    summary: result.summary || [],
    groups: [{ id: report.id, title: '', sections: result.sections }],
    hasActivity: result.sections.some((s) => s.rows.length > 0)
  };
}

/** The choices for each filter: the reader's own departments for a department head. */
export async function filterOptions(scope: ReportScope) {
  const deptMatch: Record<string, unknown> = { isDeleted: { $ne: true } };
  if (scope.kind === 'department') deptMatch._id = { $in: (scope.departmentIds || []).map((id) => new mongoose.Types.ObjectId(id)) };
  const [departments, sites, suppliers, codes] = await Promise.all([
    Department.find(deptMatch).select('name').sort({ name: 1 }).lean(),
    Site.find({ isDeleted: { $ne: true } }).select('name').sort({ name: 1 }).lean(),
    SupplierProfile.find({ isDeleted: { $ne: true } }).select('companyName').sort({ companyName: 1 }).lean(),
    PurchaseRequisition.distinct('items.category', { isDeleted: { $ne: true } })
  ]);
  return {
    departments: (departments as any[]).map((d) => ({ value: String(d._id), label: d.name })),
    sites: (sites as any[]).map((s) => ({ value: String(s._id), label: s.name })),
    suppliers: (suppliers as any[]).map((s) => ({ value: String(s._id), label: s.companyName })),
    categories: (codes as string[])
      .filter((c) => typeof c === 'string' && c.trim())
      .map((c) => ({ value: c, label: getCategoryName(c) || c }))
      .sort((a, b) => a.label.localeCompare(b.label))
  };
}

/** The library as the screen lists it: group, title, description and which filters apply. */
export function catalogueFor(scope: ReportScope) {
  return {
    groups: REPORT_GROUPS,
    reports: reportsFor(scope).map(({ build: _b, ...r }) => r)
  };
}
