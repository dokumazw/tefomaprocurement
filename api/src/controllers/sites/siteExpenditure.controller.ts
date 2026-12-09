import type { Request, Response } from 'express';
import { isProcurementHead } from '@fossil/shared';
import { Site } from '../../models/index.js';
import { createAuditLog } from '../../middleware/index.js';
import { resolveUserDepartmentIds } from '../../lib/departmentScope.js';
import { buildSiteExpenditureReport, isLocalDate, type SiteExpenditureReport } from '../../services/siteExpenditure.service.js';
import { renderSiteExpenditurePdf, siteExpenditureFileName, siteLabel } from '../../services/siteExpenditurePdf.service.js';

/** Roles that read every department's expenditure. */
const ORGANISATION_ROLES = ['procurement_officer', 'finance', 'coo', 'admin'];

/**
 * Whose expenditure a user's report covers: every department's for
 * Procurement (its head included), Finance, the COO and the administrator;
 * their own departments' for any other department head; nobody else reads it.
 * Returns the departments to limit to, null for no limit, or false to refuse.
 */
async function departmentLimit(user: any): Promise<string[] | null | false> {
  if (ORGANISATION_ROLES.includes(user?.role) || isProcurementHead(user)) return null;
  if (user?.role !== 'department_head') return false;
  const ids = await resolveUserDepartmentIds(user);
  return ids.length ? ids : false;
}

/** The report asked for; answers the request itself, and returns null, when it cannot be made. */
async function prepare(req: Request, res: Response): Promise<SiteExpenditureReport | null> {
  const { siteId, from, to } = req.query as Record<string, string | undefined>;

  if (from && !isLocalDate(from)) {
    res.status(400).json({ success: false, message: 'Choose the first date as YYYY-MM-DD', errors: { from: 'Choose a date' } });
    return null;
  }
  if (to && !isLocalDate(to)) {
    res.status(400).json({ success: false, message: 'Choose the last date as YYYY-MM-DD', errors: { to: 'Choose a date' } });
    return null;
  }
  if (from && to && from > to) {
    const message = 'The last date is before the first';
    res.status(400).json({ success: false, message, errors: { to: message } });
    return null;
  }
  if (siteId) {
    // A deleted site keeps its history, so it can still be reported on.
    const known = /^[a-f\d]{24}$/i.test(siteId) && (await Site.exists({ _id: siteId }));
    if (!known) {
      res.status(404).json({ success: false, message: 'Site not found', errors: { siteId: 'Choose a site from the list' } });
      return null;
    }
  }

  const limit = await departmentLimit(req.user);
  if (limit === false) {
    res.status(403).json({ success: false, message: 'Your role does not read expenditure reports' });
    return null;
  }

  return buildSiteExpenditureReport({ siteId: siteId || null, from: from || null, to: to || null, departmentIds: limit });
}

/** GET /api/sites/expenditure?siteId=&from=YYYY-MM-DD&to=YYYY-MM-DD */
export const getSiteExpenditure = async (req: Request, res: Response): Promise<void> => {
  try {
    const report = await prepare(req, res);
    if (report) res.json({ success: true, data: report });
  } catch (error) {
    console.error('Site expenditure report error:', error);
    res.status(500).json({ success: false, message: 'The report could not be made. Please try again.' });
  }
};

/** GET /api/sites/expenditure/pdf, with the same query. */
export const getSiteExpenditurePdf = async (req: Request, res: Response): Promise<void> => {
  try {
    const report = await prepare(req, res);
    if (!report) return;
    const pdf = await renderSiteExpenditurePdf(report);
    await createAuditLog({
      action: 'download',
      entity: 'SiteExpenditureReport',
      entityLabel: `${siteLabel(report)}, ${report.label}`,
      user: req.user,
      description: `Downloaded the site expenditure report for ${siteLabel(report)}, ${report.label}`,
      req
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${siteExpenditureFileName(report, 'pdf')}"`);
    res.send(pdf);
  } catch (error) {
    console.error('Site expenditure PDF error:', error);
    res.status(500).json({ success: false, message: 'The report could not be made. Please try again.' });
  }
};
