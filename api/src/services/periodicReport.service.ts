import { getSbu } from '../tenancy/sbuContext.js';
import { getDocumentBranding } from './sbuSettings.service.js';
import {
  periodWindow,
  PERIOD_TITLES,
  REPORT_TIME_ZONE,
  type ReportDocument,
  type ReportGroup,
  type ReportPeriod,
  type ReportScope
} from './reportCore.service.js';
import * as data from './reportData.service.js';

export {
  REPORT_PERIODS,
  REPORT_TIME_ZONE,
  PERIOD_TITLES,
  formatCell,
  formatDuration,
  isLocalDate,
  lastCompletePeriodDate,
  localDate,
  localHour,
  periodWindow
} from './reportCore.service.js';
export type { ColumnFormat, ReportColumn, ReportGroup, ReportPeriod, ReportScope, ReportSection } from './reportCore.service.js';

/**
 * The daily, weekly and monthly pack: every procurement report for one day,
 * Monday-to-Sunday week or month, in one document. It is what the scheduled
 * email attaches, and it is built from the same tables as the report library,
 * so the pack and the single reports always agree.
 */

export type PeriodicReport = ReportDocument & { period: ReportPeriod };

export interface BuildOptions {
  period: ReportPeriod;
  date: string;
  scope: ReportScope;
  now?: Date;
  /** Every row of every table, for the Excel copy; the screen, PDF and email list the first few of the longest. */
  allRows?: boolean;
}

function limitTo<T extends { rows: any[] }>(section: T, max: number): T & { shownOf?: number } {
  return section.rows.length > max ? { ...section, rows: section.rows.slice(0, max), shownOf: section.rows.length } : section;
}

export async function buildPeriodicReport(options: BuildOptions): Promise<PeriodicReport> {
  const now = options.now || new Date();
  const w = periodWindow(options.period, options.date);
  const ctx = await data.createContext({ from: w.from, to: w.to, startDate: w.startDate, endDate: w.endDate, scope: options.scope, now });
  const organisationWide = options.scope.kind === 'organisation';
  const waiting = await data.waitingNow(ctx);
  const cap = <T extends { rows: any[] }>(section: T, max: number) => (options.allRows ? section : limitTo(section, max));

  const groups: ReportGroup[] = [
    {
      id: 'spend',
      title: 'Spend and orders',
      sections: [
        await data.spendBy(ctx, 'department'),
        await data.spendBy(ctx, 'category'),
        await data.spendBy(ctx, 'site'),
        await data.spendBy(ctx, 'machine'),
        await data.spendBy(ctx, 'supplier'),
        await data.savings(ctx)
      ]
    },
    {
      id: 'delays',
      title: 'Approvals and delays',
      sections: [cap(waiting, 30), await data.approvalTimes(ctx), await data.processingTime(ctx), await data.missingSpecifications(ctx)]
    },
    {
      id: 'receive-pay',
      title: 'Deliveries, invoices and payments',
      sections: [
        await data.deliveriesPerOrder(ctx),
        await data.deliveriesPerSupplier(ctx),
        await data.goodsReturned(ctx),
        await data.goodsReturnedPerSupplier(ctx),
        await data.deliveredOnCredit(ctx),
        await data.invoicesPostedSection(ctx),
        await data.paidOrders(ctx),
        await data.paidPerCategory(ctx)
      ]
    }
  ];
  if (organisationWide) {
    groups.push({
      id: 'stock-suppliers',
      title: 'Stock and suppliers',
      sections: [
        ...(options.period === 'daily' ? [] : [await data.supplierRanking(ctx)]),
        cap(await data.lowStock(ctx), 25),
        await data.newSuppliers(ctx),
        await data.activatedSuppliers(ctx),
        await data.expiringDocuments(ctx)
      ]
    });
  }

  const section = (id: string) => groups.flatMap((g) => g.sections).find((s) => s.id === id);
  const sum = (id: string, key: string) => Number(section(id)?.totals?.[key] ?? 0);
  const rows = (id: string) => section(id)?.rows.length ?? 0;
  const sbu = getSbu();
  const branding = await getDocumentBranding();

  return {
    reportId: 'pack',
    period: options.period,
    title: PERIOD_TITLES[options.period],
    label: w.label,
    startDate: w.startDate,
    endDate: w.endDate,
    from: w.from.toISOString(),
    to: w.to.toISOString(),
    generatedAt: now.toISOString(),
    timeZone: REPORT_TIME_ZONE,
    organisation: { code: sbu?.code || '', name: sbu?.name || branding.legalName, legalName: branding.legalName, currency: ctx.currency },
    scope: options.scope,
    filters: [],
    summary: [
      { key: 'requisitions', label: 'Requisitions submitted', value: (await data.submittedRequisitions(ctx)).length, format: 'number' },
      { key: 'ordersApproved', label: 'Orders approved', value: (await data.approvedOrders(ctx)).length, format: 'number' },
      { key: 'spend', label: 'Spend approved', value: sum('spend-department', 'value'), format: 'money' },
      { key: 'deliveries', label: 'Deliveries received', value: rows('deliveries'), format: 'number' },
      { key: 'returns', label: 'Lines returned', value: rows('returns'), format: 'number' },
      { key: 'invoices', label: 'Invoices posted', value: rows('invoices'), format: 'number' },
      { key: 'paid', label: 'Paid', value: sum('payments', 'amount'), format: 'money' },
      { key: 'saved', label: 'Saved vs estimate', value: sum('savings', 'vsEstimate'), format: 'money' },
      { key: 'waiting', label: 'Waiting now', value: waiting.rows.length, format: 'number' }
    ],
    groups,
    hasActivity: await data.hasActivity(ctx)
  };
}
