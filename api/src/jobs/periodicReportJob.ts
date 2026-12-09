import { User, Notification } from '../models/index.js';
import { reportScopeFor } from '../controllers/reports/periodicReport.controller.js';
import {
  buildPeriodicReport,
  formatCell,
  lastCompletePeriodDate,
  localDate,
  localHour,
  type PeriodicReport,
  type ReportPeriod,
  type ReportScope
} from '../services/periodicReport.service.js';
import { renderPeriodicReportPdf, periodicReportFileName } from '../services/periodicReportPdf.service.js';
import { sendEmailNotification } from '../services/email.service.js';
import { brandSubject, getAppUrl } from '../lib/branding.js';
import { logger } from '../lib/logger.js';

/**
 * Emails the daily, weekly and monthly procurement reports, with the PDF
 * attached and a notice in Procureline linking to the report.
 *
 * Runs inside each SBU's pass of the hourly alert jobs. From 07:00 local time
 * it sends yesterday's daily report, on Mondays last week's and on the 1st
 * last month's. Procurement officers and the Head of Procurement get the whole
 * organisation; other department heads get their own departments.
 *
 * Each person's notice is written before their email is sent, and an existing
 * notice for the same report is what stops a second one, so a job that runs
 * every hour sends each report once. A day with no activity and nothing
 * waiting sends no daily report. PERIODIC_REPORT_EMAILS=false turns it off.
 */

export const REPORT_SEND_HOUR = 7;

/** The reports due at `now`: daily from 07:00, weekly on Mondays, monthly on the 1st. */
export function duePeriods(now: Date = new Date()): ReportPeriod[] {
  if (localHour(now) < REPORT_SEND_HOUR) return [];
  const today = localDate(now);
  const due: ReportPeriod[] = ['daily'];
  if (new Date(`${today}T00:00:00Z`).getUTCDay() === 1) due.push('weekly');
  if (today.endsWith('-01')) due.push('monthly');
  return due;
}

/** Everyone who receives the reports: procurement officers and department heads (the Head of Procurement included). */
async function recipients(): Promise<any[]> {
  return User.find({ role: { $in: ['procurement_officer', 'department_head'] }, status: 'active', isDeleted: { $ne: true } })
    .populate('department', 'name code')
    .select('firstName lastName email role department')
    .lean();
}

function scopeKey(scope: ReportScope): string {
  return scope.kind === 'organisation' ? 'organisation' : `department:${[...(scope.departmentIds || [])].sort().join(',')}`;
}

function keyFigures(report: PeriodicReport): string {
  const pick = (key: string) => report.summary.find((s) => s.key === key);
  const fmt = (key: string) => {
    const s = pick(key);
    return s ? formatCell(s.value, s.format, report.organisation.currency) : '';
  };
  return [
    `Orders approved: ${fmt('ordersApproved')} (${fmt('spend')})`,
    `Deliveries received: ${fmt('deliveries')}`,
    `Paid: ${fmt('paid')}`,
    `Waiting now: ${fmt('waiting')}`
  ].join('   ·   ');
}

export async function runPeriodicReportJob(now: Date = new Date()): Promise<number> {
  if (process.env.PERIODIC_REPORT_EMAILS === 'false') return 0;
  const due = duePeriods(now);
  if (!due.length) return 0;

  const people = await recipients();
  if (!people.length) return 0;

  let sent = 0;
  for (const period of due) {
    const date = lastCompletePeriodDate(period, now);
    const reports = new Map<string, { report: PeriodicReport; pdf?: Buffer }>();

    for (const user of people) {
      if (!user.email) continue;
      const scope = await reportScopeFor(user);
      if (!scope) continue;

      const k = scopeKey(scope);
      if (!reports.has(k)) reports.set(k, { report: await buildPeriodicReport({ period, date, scope, now }) });
      const entry = reports.get(k)!;
      const { report } = entry;
      const key = `${period}:${report.startDate}`;

      const already = await Notification.exists({ recipient: user._id, type: 'periodic_report', 'metadata.key': key });
      if (already) continue;
      if (period === 'daily' && !report.hasActivity) continue;

      const path = `/app/reports?tab=periodic&report=pack&period=${period}&date=${report.startDate}`;
      const where = report.scope.kind === 'department' ? (report.scope.departments || []).join(', ') : 'the whole organisation';
      await Notification.create({
        recipient: user._id,
        type: 'periodic_report',
        title: `${report.title}: ${report.label}`,
        message: `Your ${report.title.toLowerCase()} for ${where} is ready. ${keyFigures(report)}`,
        entity: 'PeriodicReport',
        entityId: user._id,
        metadata: { key, period, date: report.startDate, path }
      });

      try {
        entry.pdf = entry.pdf || (await renderPeriodicReportPdf(report));
        const accepted = await sendEmailNotification({
          emailTo: user.email,
          subject: brandSubject(`${report.title}: ${report.label}`),
          headingText: report.title,
          subText: `${report.label}, for ${where}. The full report is attached as a PDF.`,
          subSubText: keyFigures(report),
          actionButtonText: 'Open the report',
          actionButtonLink: `${getAppUrl()}${path.replace(/^\/app/, '')}`,
          attachments: [{ filename: periodicReportFileName(report, 'pdf'), content: entry.pdf }]
        });
        // The email service reports a refusal by returning nothing, not by throwing.
        if (accepted) sent++;
        else logger.warn(`Periodic report email to ${user.email} was not accepted; the notice in Procureline stands`);
      } catch (error) {
        logger.error(`Periodic report email failed for ${user.email}`, error);
      }
    }
  }

  if (sent > 0) logger.info(`Periodic report job: ${sent} report email(s) sent`);
  return sent;
}
