import type { Request, Response } from 'express';
import { isProcurementHead } from '@fossil/shared';
import { Department } from '../../models/index.js';
import { createAuditLog } from '../../middleware/index.js';
import { resolveUserDepartmentIds } from '../../lib/departmentScope.js';
import {
  buildPeriodicReport,
  isLocalDate,
  lastCompletePeriodDate,
  REPORT_PERIODS,
  type ReportPeriod,
  type ReportScope
} from '../../services/periodicReport.service.js';
import { renderPeriodicReportPdf, periodicReportFileName } from '../../services/periodicReportPdf.service.js';

/** Roles that read the whole organisation's report. */
const ORGANISATION_ROLES = ['procurement_officer', 'finance', 'coo', 'admin'];

/**
 * What a user's report covers: the whole organisation for Procurement (the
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

/** The period and date asked for, or a message saying what is wrong. */
function readQuery(req: Request): { period: ReportPeriod; date: string } | { error: string } {
  const period = String(req.query.period || 'daily') as ReportPeriod;
  if (!REPORT_PERIODS.includes(period)) return { error: 'Choose a daily, weekly or monthly report' };
  const date = req.query.date ? String(req.query.date) : lastCompletePeriodDate(period);
  if (!isLocalDate(date)) return { error: 'Choose a date as YYYY-MM-DD' };
  return { period, date };
}

async function prepare(req: Request, res: Response) {
  const query = readQuery(req);
  if ('error' in query) {
    res.status(400).json({ success: false, message: query.error });
    return null;
  }
  const scope = await reportScopeFor(req.user);
  if (!scope) {
    res.status(403).json({ success: false, message: 'Your role does not receive procurement reports' });
    return null;
  }
  return buildPeriodicReport({ ...query, scope });
}

export const getPeriodicReport = async (req: Request, res: Response): Promise<void> => {
  try {
    const report = await prepare(req, res);
    if (report) res.json({ success: true, data: report });
  } catch (error) {
    console.error('Periodic report error:', error);
    res.status(500).json({ success: false, message: 'The report could not be made. Please try again.' });
  }
};

export const getPeriodicReportPdf = async (req: Request, res: Response): Promise<void> => {
  try {
    const report = await prepare(req, res);
    if (!report) return;
    const pdf = await renderPeriodicReportPdf(report);
    await createAuditLog({
      action: 'download',
      entity: 'PeriodicReport',
      entityLabel: `${report.period} ${report.startDate}`,
      user: req.user,
      description: `Downloaded the ${report.title.toLowerCase()} for ${report.label}`,
      req
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${periodicReportFileName(report, 'pdf')}"`);
    res.send(pdf);
  } catch (error) {
    console.error('Periodic report PDF error:', error);
    res.status(500).json({ success: false, message: 'The report could not be made. Please try again.' });
  }
};
