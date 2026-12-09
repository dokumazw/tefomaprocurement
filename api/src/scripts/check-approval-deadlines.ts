/**
 * Exercise the approval deadline decision against fixtures.
 *
 *     npx tsx src/scripts/check-approval-deadlines.ts      (from api/)
 *
 * Calls the pure `decideApprovalDeadline` and `resolveWaitingSince`, so no
 * database is involved and this is safe to run anywhere. A wrong answer here
 * cancels somebody's request, so the cases that would hurt are pinned: nothing
 * is cancelled without a warning that has been out for the full notice, a
 * backlog is warned before it is cancelled, and a unit that turns cancellation
 * off only ever gets reminders.
 *
 * Exits non-zero on any failing expectation, so it can gate a deploy.
 */
import {
  PR_CANCELLATION_REASONS,
  PR_SYSTEM_CANCELLATION_REASONS,
  approvalTimeoutCancellationReason,
  isSystemCancellation,
  isValidPrCancellationReason
} from '@fossil/shared';
import { decideApprovalDeadline, resolveWaitingSince } from '../services/approvalDeadline.service.js';

let pass = 0;
let fail = 0;

function check(label: string, actual: any, expected: any) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) {
    pass += 1;
    console.log(`  ok    ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${label}\n          expected ${JSON.stringify(expected)}\n          actual   ${JSON.stringify(actual)}`);
  }
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** Submitted at 09:00 Zimbabwe time on 1 Dec 2026. */
const START = new Date('2026-12-01T07:00:00.000Z');
const at = (days: number, hours = 0) => new Date(START.getTime() + days * DAY + hours * HOUR);
const iso = (date: Date | null) => (date ? date.toISOString() : null);

/** The unit defaults the user chose: remind at 3 days, warn at 12, cancel at 14. */
const POLICY = { reminderDays: 3, autoCancelDays: 14, warningDays: 2 };

function decide(now: Date, bookkeeping: any = {}, policy = POLICY, waitingSince = START) {
  const d = decideApprovalDeadline({ waitingSince, policy, bookkeeping, now });
  return { action: d.action, cancelOn: iso(d.cancelOn), overdue: d.overdue, daysWaiting: d.daysWaiting };
}

console.log('\nNot yet due');
check('an hour after submitting: nothing', decide(at(0, 1)).action, 'none');
check('the page already knows the cancellation date', decide(at(0, 1)).cancelOn, iso(at(14)));
check('an hour short of the reminder: nothing', decide(at(3, -1)).action, 'none');

console.log('\nReminder due');
check('at 3 days: remind', decide(at(3)).action, 'remind');
check('reminder counts the days waited', decide(at(3, 5)).daysWaiting, 3);
check('reminder already sent: nothing more at day 5', decide(at(5), { remindedAt: at(3) }).action, 'none');
check('reminder sent, dates read back as strings', decide(at(5), { remindedAt: at(3).toISOString() }).action, 'none');

console.log('\nWarning due');
check('at 12 days, reminded: warn', decide(at(12), { remindedAt: at(3) }).action, 'warn');
check('the warning names day 14', decide(at(12), { remindedAt: at(3) }).cancelOn, iso(at(14)));
check('an on-time warning is not overdue', decide(at(12), { remindedAt: at(3) }).overdue, false);
check('a due warning takes the place of a reminder never sent', decide(at(12)).action, 'warn');
check('an hour short of the warning: nothing', decide(at(12, -1), { remindedAt: at(3) }).action, 'none');

console.log('\nCancellation due');
const warnedOnTime = { remindedAt: at(3), warnedAt: at(12) };
check('warned, a day before the date: nothing', decide(at(13), warnedOnTime).action, 'none');
check('warned, on the date: cancel', decide(at(14), warnedOnTime).action, 'cancel');
check('warned, long after the date: cancel', decide(at(30), warnedOnTime).action, 'cancel');
check('never warned, past the date: warn, not cancel', decide(at(14)).action, 'warn');
check('one action per pass: nothing sent at day 14 gives a warning only', decide(at(14), {}).action, 'warn');

console.log('\nWarning late (the job was down)');
const warnedLate = { remindedAt: at(3), warnedAt: at(13) };
check('warned at day 13: not cancelled at day 14', decide(at(14), warnedLate).action, 'none');
check('the notice is kept in full: cancelled on day 15', decide(at(14), warnedLate).cancelOn, iso(at(15)));
check('cancelled at day 15', decide(at(15), warnedLate).action, 'cancel');

console.log('\nBacklog on first run');
const firstRun = at(40);
const backlog = decide(firstRun);
check('40 days old, nothing sent: warn first', backlog.action, 'warn');
check('backlog warning names a date warningDays away', backlog.cancelOn, iso(new Date(firstRun.getTime() + 2 * DAY)));
check('backlog is marked overdue', backlog.overdue, true);
const backlogWarned = { warnedAt: firstRun };
check('a day after the backlog warning: nothing', decide(at(41), backlogWarned).action, 'none');
check('two days after the backlog warning: cancel', decide(at(42), backlogWarned).action, 'cancel');
check(
  'reminded long ago but never warned: still warned first',
  decide(firstRun, { remindedAt: at(3) }).action,
  'warn'
);

console.log('\nCancellation off');
const OFF = { reminderDays: 3, autoCancelDays: 0, warningDays: 2 };
check('cancellation off, 40 days, nothing sent: remind', decide(at(40), {}, OFF).action, 'remind');
check('cancellation off, reminded: nothing ever again', decide(at(400), { remindedAt: at(3) }, OFF).action, 'none');
check('cancellation off: no date to show', decide(at(5), {}, OFF).cancelOn, null);
check(
  'cancellation off, a warning recorded under the old policy: never cancels',
  decide(at(400), { remindedAt: at(3), warnedAt: at(12) }, OFF).action,
  'none'
);
check('cancellation off, before the reminder: nothing', decide(at(1), {}, OFF).action, 'none');

console.log('\nResubmitted');
const resubmitted = {
  createdAt: at(-1),
  statusHistory: [
    { action: 'submitted', timestamp: at(0) },
    { action: 'returned', timestamp: at(10) },
    { action: 'submitted', timestamp: at(20) }
  ]
};
const since = resolveWaitingSince(resubmitted);
check('the clock starts at the latest submission', iso(since), iso(at(20)));
// Submitting again clears the bookkeeping, so the old warning no longer counts.
check(
  'a day after resubmitting: nothing, though day 21 is past 14 days from the first',
  decideApprovalDeadline({ waitingSince: since!, policy: POLICY, bookkeeping: {}, now: at(21) }).action,
  'none'
);
check(
  'resubmitted: the new date is 14 days from the resubmission',
  iso(decideApprovalDeadline({ waitingSince: since!, policy: POLICY, bookkeeping: {}, now: at(21) }).cancelOn),
  iso(at(34))
);
check(
  'an old record with no submission entry falls back to when it was created',
  iso(resolveWaitingSince({ createdAt: at(-2), statusHistory: [{ action: 'item_removed', timestamp: at(5) }] })),
  iso(at(-2))
);
check('no dates at all: no clock, so nothing is ever done', resolveWaitingSince({ statusHistory: [] }), null);

console.log('\nOdd policies');
const NO_NOTICE = { reminderDays: 3, autoCancelDays: 14, warningDays: 0 };
check('no notice: warned on the day', decide(at(14), {}, NO_NOTICE).action, 'warn');
check('no notice: cancelled the pass after the warning', decide(at(14, 1), { warnedAt: at(14) }, NO_NOTICE).action, 'cancel');
const LONG_NOTICE = { reminderDays: 3, autoCancelDays: 5, warningDays: 10 };
check('notice longer than the wait: warned at once', decide(at(0, 1), {}, LONG_NOTICE).action, 'warn');
check('notice longer than the wait: cancelled at the limit', decide(at(5), { warnedAt: at(0, 1) }, LONG_NOTICE).cancelOn, iso(new Date(at(0, 1).getTime() + 5 * DAY)));
const LATE_REMINDER = { reminderDays: 13, autoCancelDays: 14, warningDays: 2 };
check('reminder set after the warning point: the warning goes instead', decide(at(12), {}, LATE_REMINDER).action, 'warn');
check('…and no reminder follows the warning', decide(at(13), { warnedAt: at(12) }, LATE_REMINDER).action, 'none');

console.log('\nSystem cancellation reason');
check('the recorded reason', approvalTimeoutCancellationReason(14), 'Not approved within 14 days: cancelled automatically');
check('one day is singular', approvalTimeoutCancellationReason(1), 'Not approved within 1 day: cancelled automatically');
check(
  'the system reason is not one a person can pick',
  PR_CANCELLATION_REASONS.some((r) => (r.code as string) === PR_SYSTEM_CANCELLATION_REASONS[0].code),
  false
);
check('…nor one a person can send', isValidPrCancellationReason('approval_timeout'), false);
check(
  'a system-cancelled record is recognised',
  isSystemCancellation({ status: 'cancelled', statusHistory: [{ action: 'cancelled', role: 'system' }] }),
  true
);
check(
  'a person-cancelled record is not',
  isSystemCancellation({
    status: 'cancelled',
    cancelledBy: 'u1',
    statusHistory: [{ action: 'cancelled', role: 'end_user' }]
  }),
  false
);

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
