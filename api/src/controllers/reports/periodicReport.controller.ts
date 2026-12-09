import type { Request, Response } from 'express';
import { isProcurementHead } from '@fossil/shared';
import { Department } from '../../models/index.js';
import { createAuditLog } from '../../middleware/index.js';
import { resolveUserDepartmentIds } from '../../lib/departmentScope.js';
import { buildPeriodicReport, type PeriodicReport } from '../../services/periodicReport.service.js';
import {
  addDays,
  isLocalDate,
  lastCompletePeriodDate,
  localDate,
  REPORT_PERIODS,
  type ReportDocument,
  type ReportPeriod,
  type ReportScope
} from '../../services/reportCore.service.js';
import { catalogueFor, cleanFilters, filterOptions, LIBRARY, runLibraryReport } from '../../services/reportLibrary.service.js';
import { renderPeriodicReportPdf, periodicReportFileName } from '../../services/periodicReportPdf.service.js';
import { renderReportWorkbook } from '../../services/reportWorkbook.service.js';

/** Roles that read the whole organisation's reports. */
const ORGANISATION_ROLES = ['procurement_officer', 'finance', 'coo', 'admin'];

/**
 * What a user's reports cover: the whole organisation for Procurement (the
 * Head of Procurement included), Finance, the COO and the administrator; only
 * their own departments for any other department head; nothing for anyone else.
 */
export async function reportScopeFor(user: any): Promise<ReportScope | null> {
  if (ORGANISATION_ROLES.includes(user?.role) || isProcurementHead(user)) return { kind: 'organisation' };
  if (user?.role !== 'department_head') return null;
  const ids = await resolveUserDepartmentIds(user);
  if (!ids.length) return null;
  const names = (await Department.find({ _id: { $in: ids } }).select('name').lean()).map((d: any) => d.name).sort();
  return { kind: 'department', departmentIds: ids, departments: names };
}

async function scopeOr403(req: Request, res: Response): Promise<ReportScope | null> {
  const scope = await reportScopeFor(req.user);
  if (!scope) res.status(403).json({ success: false, message: 'Your role does not receive procurement reports' });
  return scope;
}

function fail(res: Response, error: any, what: string) {
  const status = Number(error?.status) || 500;
  if (status === 500) console.error(`${what} error:`, error);
  res.status(status).json({ success: false, message: status === 500 ? 'The report could not be made. Please try again.' : error.message });
}

const FILE_TYPES = {
  pdf: { name: 'PDF', contentType: 'application/pdf', render: renderPeriodicReportPdf },
  xlsx: { name: 'Excel', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', render: renderReportWorkbook }
} as const;

/** The report as a file to download, recorded in the audit log like every other download. */
async function sendFile(req: Request, res: Response, report: ReportDocument, kind: keyof typeof FILE_TYPES) {
  const type = FILE_TYPES[kind];
  const file = await type.render(report);
  await createAuditLog({
    action: 'download',
    entity: 'PeriodicReport',
    entityLabel: `${report.reportId} ${report.startDate}${report.endDate !== report.startDate ? ` to ${report.endDate}` : ''}`,
    user: req.user,
    description: `Downloaded "${report.title}" ${/^At /.test(report.label) ? report.label.replace(/^At /, 'as at ') : `for ${report.label}`} as ${type.name}`,
    req
  });
  res.setHeader('Content-Type', type.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${periodicReportFileName(report, kind)}"`);
  res.send(file);
}

// ─── The daily, weekly and monthly pack ───────────────────────────────────

function readPackQuery(req: Request): { period: ReportPeriod; date: string } | { error: string } {
  const period = String(req.query.period || 'daily') as ReportPeriod;
  if (!REPORT_PERIODS.includes(period)) return { error: 'Choose a daily, weekly or monthly report' };
  const date = req.query.date ? String(req.query.date) : lastCompletePeriodDate(period);
  if (!isLocalDate(date)) return { error: 'Choose a date as YYYY-MM-DD' };
  return { period, date };
}

async function buildPack(req: Request, res: Response, allRows = false): Promise<PeriodicReport | null> {
  const query = readPackQuery(req);
  if ('error' in query) {
    res.status(400).json({ success: false, message: query.error });
    return null;
  }
  const scope = await scopeOr403(req, res);
  return scope ? buildPeriodicReport({ ...query, scope, allRows }) : null;
}

export const getPeriodicReport = async (req: Request, res: Response): Promise<void> => {
  try {
    const report = await buildPack(req, res);
    if (report) res.json({ success: true, data: report });
  } catch (error) {
    fail(res, error, 'Periodic report');
  }
};

export const getPeriodicReportPdf = async (req: Request, res: Response): Promise<void> => {
  try {
    const report = await buildPack(req, res);
    if (report) await sendFile(req, res, report, 'pdf');
  } catch (error) {
    fail(res, error, 'Periodic report PDF');
  }
};

export const getPeriodicReportExcel = async (req: Request, res: Response): Promise<void> => {
  try {
    const report = await buildPack(req, res, true);
    if (report) await sendFile(req, res, report, 'xlsx');
  } catch (error) {
    fail(res, error, 'Periodic report Excel');
  }
};

// ─── The report library ───────────────────────────────────────────────────

const MAX_DAYS = 731;

/** The report, period and filters asked for, or a message saying what is wrong. */
/** The first value of a query parameter, when it is given more than once. */
const one = (v: unknown): string => String(Array.isArray(v) ? v[0] ?? '' : v ?? '');

function readRunQuery(req: Request) {
  const reportId = one(req.query.report);
  const report = LIBRARY.find((r) => r.id === reportId && r.build);
  if (!report) return { error: 'Choose a report from the list', status: 404 };
  const today = localDate();
  const from = one(req.query.from) || `${today.slice(0, 7)}-01`;
  const to = one(req.query.to) || today;
  if (!isLocalDate(from) || !isLocalDate(to)) return { error: 'Choose the dates as YYYY-MM-DD', status: 400 };
  if (from > to) return { error: 'The start date is after the end date', status: 400 };
  if (addDays(from, MAX_DAYS) < to) return { error: 'Choose a period of two years or less', status: 400 };
  return {
    reportId,
    startDate: from,
    endDate: to > today ? today : to,
    filters: cleanFilters(report, Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, one(v)]))),
    showBy: one(req.query.showBy) || undefined
  };
}

async function runFromQuery(req: Request, res: Response): Promise<ReportDocument | null> {
  const query = readRunQuery(req);
  if ('error' in query) {
    res.status(query.status as number).json({ success: false, message: query.error });
    return null;
  }
  const scope = await scopeOr403(req, res);
  return scope ? runLibraryReport({ ...query, scope }) : null;
}

export const getReportCatalogue = async (req: Request, res: Response): Promise<void> => {
  try {
    const scope = await scopeOr403(req, res);
    if (scope) res.json({ success: true, data: { ...catalogueFor(scope), scope } });
  } catch (error) {
    fail(res, error, 'Report catalogue');
  }
};

export const getReportFilterOptions = async (req: Request, res: Response): Promise<void> => {
  try {
    const scope = await scopeOr403(req, res);
    if (scope) res.json({ success: true, data: await filterOptions(scope) });
  } catch (error) {
    fail(res, error, 'Report filter options');
  }
};

export const runReport = async (req: Request, res: Response): Promise<void> => {
  try {
    const report = await runFromQuery(req, res);
    if (report) res.json({ success: true, data: report });
  } catch (error) {
    fail(res, error, 'Report');
  }
};

export const runReportPdf = async (req: Request, res: Response): Promise<void> => {
  try {
    const report = await runFromQuery(req, res);
    if (report) await sendFile(req, res, report, 'pdf');
  } catch (error) {
    fail(res, error, 'Report PDF');
  }
};

export const runReportExcel = async (req: Request, res: Response): Promise<void> => {
  try {
    const report = await runFromQuery(req, res);
    if (report) await sendFile(req, res, report, 'xlsx');
  } catch (error) {
    fail(res, error, 'Report Excel');
  }
};
