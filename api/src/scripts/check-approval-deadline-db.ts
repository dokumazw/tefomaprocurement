/**
 * Check what the approval deadline job writes, on ONE requisition of your own,
 * in a development unit:
 *
 *     APP_ENV=development npx tsx src/scripts/check-approval-deadline-db.ts \
 *       --sbu DOKUMA --requisition <id>
 *
 * Use the id that check-approval-deadline-api.mjs prints: a requisition it
 * raised for the purpose, still waiting on the department head. This moves that
 * record's clock back and applies the deadline to it alone, as a pass of the
 * job would: a reminder, then a warning, then the cancellation. It checks the
 * writes after each (notices, bookkeeping, the system's history entry, the
 * audit entry) and that nothing is sent twice. It never runs the job over the
 * unit, so nobody else's requisition is touched.
 *
 * Refuses to run outside APP_ENV=development, and on any requisition the API
 * check did not raise within the last two hours.
 */
import mongoose from 'mongoose';
import { loadEnvFiles } from '../config/loadEnv.js';

loadEnvFiles();

import { approvalTimeoutCancellationReason, isSystemCancellation } from '@fossil/shared';
import { AuditLog, Notification, PurchaseRequisition } from '../models/index.js';
import { runWithSbu } from '../tenancy/sbuContext.js';
import { sbuByCode } from '../tenancy/registry.js';
import { getRequisitionDeadlinePolicy } from '../services/sbuSettings.service.js';
import { applyApprovalDeadline } from '../jobs/approvalDeadlineJobs.js';

/** The title prefix check-approval-deadline-api.mjs gives the requisitions it raises. */
const MARKER = 'Approval deadline check';
const DAY_MS = 24 * 60 * 60 * 1000;

function arg(name: string): string | null {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return null;
  const value = process.argv[index + 1];
  return value && !value.startsWith('--') ? value : null;
}

let pass = 0;
let fail = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
}

/** Moves the latest submission back so the requisition has waited `days`. */
async function waitedFor(id: unknown, days: number): Promise<void> {
  await PurchaseRequisition.updateOne(
    { _id: id },
    { $set: { 'statusHistory.$[s].timestamp': new Date(Date.now() - days * DAY_MS) } },
    { arrayFilters: [{ 's.action': 'submitted' }], timestamps: false }
  );
}

const countNotices = (id: unknown, type: string) =>
  Notification.countDocuments({ entity: 'PurchaseRequisition', entityId: id, type });

async function main(): Promise<void> {
  const appEnv = process.env.APP_ENV || process.env.NODE_ENV || 'development';
  if (appEnv !== 'development') throw new Error(`Refusing to run with APP_ENV=${appEnv}: development only`);

  const code = arg('sbu');
  const id = arg('requisition');
  if (!code || !id) throw new Error('--sbu and --requisition are required');
  if (!mongoose.isValidObjectId(id)) throw new Error('--requisition must be a requisition id');

  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('The database address is not set');
  await mongoose.connect(uri);

  const sbu = await sbuByCode(code);
  if (!sbu) throw new Error(`Not in the registry: ${code}`);

  await runWithSbu(sbu, async () => {
    const before: any = await PurchaseRequisition.findById(id).lean();
    if (!before || before.isDeleted) throw new Error('Requisition not found in this unit');
    if (!String(before.title || '').startsWith(MARKER)) {
      throw new Error(`Refusing: the requisition's title does not start with "${MARKER}"`);
    }
    if (Date.now() - new Date(before.createdAt).getTime() > 2 * 60 * 60 * 1000) {
      throw new Error('Refusing: the requisition was raised more than two hours ago');
    }
    if (before.status !== 'pending_hod') throw new Error(`Refusing: status is ${before.status}, not pending_hod`);

    const policy = await getRequisitionDeadlinePolicy();
    console.log(
      `\n${before.requisitionNumber} in ${sbu.code}: remind ${policy.reminderDays}d, warn ${policy.warningDays}d before, cancel ${policy.autoCancelDays}d\n`
    );
    if (policy.autoCancelDays === 0) throw new Error('This unit does not cancel; nothing to check past the reminder');

    console.log('Fresh');
    const fresh = await applyApprovalDeadline(id);
    check('just submitted: nothing is done', !fresh.acted && fresh.action === 'none', JSON.stringify(fresh));

    console.log('\nReminder');
    await waitedFor(id, policy.reminderDays + 0.5);
    const reminded = await applyApprovalDeadline(id);
    check('past the reminder day: a reminder goes out', reminded.acted && reminded.action === 'remind', JSON.stringify(reminded));
    const reminders = await countNotices(id, 'requisition_approval_reminder');
    check('reminder sent to the head(s) and the requester', reminders >= 2, `${reminders} notices`);
    const afterReminder: any = await PurchaseRequisition.findById(id).select('approvalDeadline updatedAt').lean();
    check('the reminder is recorded', Boolean(afterReminder?.approvalDeadline?.remindedAt));
    const again = await applyApprovalDeadline(id);
    check('a second pass sends no second reminder', !again.acted, JSON.stringify(again));
    check('…and adds no notice', (await countNotices(id, 'requisition_approval_reminder')) === reminders);

    console.log('\nWarning (a backlog: long past the date, never warned)');
    await waitedFor(id, policy.autoCancelDays + 20);
    const warned = await applyApprovalDeadline(id);
    check('past the date but never warned: warned, not cancelled', warned.acted && warned.action === 'warn', JSON.stringify(warned));
    const stillWaiting: any = await PurchaseRequisition.findById(id).select('status approvalDeadline').lean();
    check('still waiting after the warning', stillWaiting?.status === 'pending_hod', stillWaiting?.status);
    check('the warning is recorded', Boolean(stillWaiting?.approvalDeadline?.warnedAt));
    const warnings = await Notification.find({ entity: 'PurchaseRequisition', entityId: id, type: 'requisition_cancel_warning' })
      .select('title')
      .lean();
    check('warning sent to the head(s) and the requester', warnings.length >= 2, `${warnings.length} notices`);
    check('the warning names the date', warnings.every((n: any) => /cancelled on \d{1,2} \w{3} \d{4}/.test(n.title)), warnings[0]?.title);
    const tooSoon = await applyApprovalDeadline(id);
    check('the pass after the warning: not cancelled yet, nothing sent', !tooSoon.acted && tooSoon.action === 'none', JSON.stringify(tooSoon));

    console.log('\nCancellation');
    await PurchaseRequisition.updateOne(
      { _id: id },
      { $set: { 'approvalDeadline.warnedAt': new Date(Date.now() - (policy.warningDays + 0.5) * DAY_MS) } },
      { timestamps: false }
    );
    const cancelled = await applyApprovalDeadline(id);
    check('the warning has been out long enough: cancelled', cancelled.acted && cancelled.action === 'cancel', JSON.stringify(cancelled));

    const after: any = await PurchaseRequisition.findById(id).lean();
    const last = after?.statusHistory?.[after.statusHistory.length - 1];
    check('status is cancelled', after?.status === 'cancelled', after?.status);
    check('no user is named as cancelling it', !after?.cancelledBy);
    check(
      'the reason is recorded',
      after?.cancellationReason === approvalTimeoutCancellationReason(policy.autoCancelDays),
      after?.cancellationReason
    );
    check('the history entry is the system\'s', last?.action === 'cancelled' && last?.role === 'system' && !last?.by, JSON.stringify(last));
    check('it reads as a system cancellation', isSystemCancellation(after));

    const doc = await PurchaseRequisition.findById(id);
    let validates = true;
    try {
      await doc!.validate();
    } catch {
      validates = false;
    }
    check('the record still validates, so later saves are not blocked', validates);

    const audit: any = await AuditLog.findOne({ entity: 'PurchaseRequisition', entityId: id, action: 'cancel' }).lean();
    check('an audit entry is written', Boolean(audit));
    check('…with no user, marked as the system', Boolean(audit) && !audit.user && audit.metadata?.cancelledBy === 'system');

    const finals = await countNotices(id, 'requisition_auto_cancelled');
    check('the requester and the head(s) are told', finals >= 2, `${finals} notices`);
    const afterCancel = await applyApprovalDeadline(id);
    check('a later pass does nothing more', !afterCancel.acted);
    check('…and sends nothing more', (await countNotices(id, 'requisition_auto_cancelled')) === finals);
  });

  console.log(`\n${pass} passed, ${fail} failed\n`);
  await mongoose.disconnect();
  process.exit(fail === 0 ? 0 : 1);
}

main().catch(async (error) => {
  console.error('Approval deadline DB check failed:', error instanceof Error ? error.message : 'unknown error');
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
