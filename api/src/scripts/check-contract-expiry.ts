/**
 * Exercise the supplier contract rules against fixtures.
 *
 *     cd api && npx tsx src/scripts/check-contract-expiry.ts
 *
 * Calls only pure functions (a contract's state, the notice the expiry job owes
 * for it, the register's order, the form checks), so no database is involved
 * and this is safe to run anywhere. Pins the cases that would be embarrassing
 * to get wrong: a contract warned twice for the same stage, or not at all; the
 * day a contract expires in Zimbabwe time; a terminated or open-ended contract
 * raising a notice.
 *
 * Exits non-zero when any expectation fails.
 */
import {
  contractDaysLeft,
  contractNoticeDue,
  contractState,
  contractWarningStages,
  validateContract,
  validateContractDocument,
  validateContractTermination
} from '@fossil/shared';
import { contractNoticeText, dueContractNotices } from '../jobs/contractJobs.js';
import { compareContracts, presentContract } from '../services/supplierContract.service.js';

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

// Midday in Harare on Wednesday 9 December 2026.
const NOW = new Date('2026-12-09T10:00:00Z');

/** A day as the API stores a date input: midnight UTC. */
function day(key: string): Date {
  return new Date(`${key}T00:00:00.000Z`);
}

/** The date `n` days after (or before) 9 Dec 2026, as YYYY-MM-DD. */
function offset(n: number): string {
  return new Date(Date.UTC(2026, 11, 9 + n)).toISOString().slice(0, 10);
}

function contract(fields: Record<string, unknown> = {}) {
  return { _id: 'c1', title: 'Fuel supply', type: 'supply', startDate: day('2026-01-01'), noticeDays: 60, ...fields };
}

console.log('\nState');
check('in force, far from its end: active', contractState(contract({ endDate: day(offset(200)) }), NOW), 'active');
check('61 days left on a 60-day warning: active', contractState(contract({ endDate: day(offset(61)) }), NOW), 'active');
check('60 days left: expiring', contractState(contract({ endDate: day(offset(60)) }), NOW), 'expiring');
check('end date today: still expiring, not expired', contractState(contract({ endDate: day(offset(0)) }), NOW), 'expiring');
check('end date yesterday: expired', contractState(contract({ endDate: day(offset(-1)) }), NOW), 'expired');
check('starts next month: upcoming', contractState(contract({ startDate: day(offset(30)), endDate: day(offset(400)) }), NOW), 'upcoming');
check('starts today: active', contractState(contract({ startDate: day(offset(0)), endDate: day(offset(400)) }), NOW), 'active');
check('no end date: active', contractState(contract({ endDate: undefined }), NOW), 'active');
check(
  'terminated, though its dates say active',
  contractState(contract({ endDate: day(offset(200)), termination: { at: day(offset(-2)), reason: 'Poor service' } }), NOW),
  'terminated'
);
check('no warning period: active up to the end', contractState(contract({ endDate: day(offset(3)), noticeDays: 0 }), NOW), 'active');
check('no warning period given: the default 60 days', contractState(contract({ endDate: day(offset(45)), noticeDays: undefined }), NOW), 'expiring');

console.log('\nZimbabwe time');
// 22:30 UTC on 9 Dec is 00:30 on 10 Dec in Harare.
const AFTER_MIDNIGHT_HARARE = new Date('2026-12-09T22:30:00Z');
check('a contract ending 9 Dec is expired at 00:30 on 10 Dec', contractState(contract({ endDate: day('2026-12-09') }), AFTER_MIDNIGHT_HARARE), 'expired');
check('days left count from the Harare day', contractDaysLeft(contract({ endDate: day('2026-12-20') }), AFTER_MIDNIGHT_HARARE), 10);
check('an end date stored as Harare midnight (22:00 UTC the day before)', contractDaysLeft(contract({ endDate: new Date('2026-12-19T22:00:00Z') }), NOW), 11);

console.log('\nWarning stages');
check('60-day warning: 60, 30 and 7', contractWarningStages({ noticeDays: 60 }), [60, 30, 7]);
check('90-day warning: 90, 30 and 7', contractWarningStages({ noticeDays: 90 }), [90, 30, 7]);
check('30-day warning: 30 and 7', contractWarningStages({ noticeDays: 30 }), [30, 7]);
check('14-day warning: 14 and 7', contractWarningStages({ noticeDays: 14 }), [14, 7]);
check('7-day warning: 7 only', contractWarningStages({ noticeDays: 7 }), [7]);
check('5-day warning: 5 only', contractWarningStages({ noticeDays: 5 }), [5]);
check('no warning period: none', contractWarningStages({ noticeDays: 0 }), []);
check('none given: the default', contractWarningStages({}), [60, 30, 7]);

console.log('\nNotice due today');
const stageOf = (fields: Record<string, unknown>) => {
  const notice = contractNoticeDue(contract(fields), NOW);
  return notice ? `${notice.kind}:${notice.stage}` : null;
};
check('61 days left: nothing yet', stageOf({ endDate: day(offset(61)) }), null);
check('60 days left: the warning period starts', stageOf({ endDate: day(offset(60)) }), 'expiring:60');
check('45 days left: still the first warning', stageOf({ endDate: day(offset(45)) }), 'expiring:60');
check('30 days left: the 30-day reminder', stageOf({ endDate: day(offset(30)) }), 'expiring:30');
check('8 days left: still the 30-day reminder', stageOf({ endDate: day(offset(8)) }), 'expiring:30');
check('7 days left: the 7-day reminder', stageOf({ endDate: day(offset(7)) }), 'expiring:7');
check('ends today: still the 7-day reminder', stageOf({ endDate: day(offset(0)) }), 'expiring:7');
check('ended yesterday: expired', stageOf({ endDate: day(offset(-1)) }), 'expired:expired');
check('ended 14 days ago: still announced', stageOf({ endDate: day(offset(-14)) }), 'expired:expired');
check('ended 15 days ago: too old to announce', stageOf({ endDate: day(offset(-15)) }), null);
check('terminated: nothing', stageOf({ endDate: day(offset(5)), termination: { at: day(offset(-1)), reason: 'x' } }), null);
check('no end date: nothing', stageOf({ endDate: undefined }), null);
check('no warning period: nothing before the end', stageOf({ endDate: day(offset(3)), noticeDays: 0 }), null);
check('no warning period: still told when it expires', stageOf({ endDate: day(offset(-1)), noticeDays: 0 }), 'expired:expired');
check('14-day warning, 10 days left: the 14-day stage', stageOf({ endDate: day(offset(10)), noticeDays: 14 }), 'expiring:14');
check(
  'not started yet but ending inside the warning period: warned',
  stageOf({ startDate: day(offset(5)), endDate: day(offset(20)) }),
  'expiring:30'
);
const notice = contractNoticeDue(contract({ endDate: day(offset(30)) }), NOW);
check('the notice names the end date and days left', notice && { endDate: notice.endDate, daysLeft: notice.daysLeft }, {
  endDate: offset(30),
  daysLeft: 30
});

console.log('\nOne notice per stage across the hourly runs');
// Walk a contract from 70 days out to 20 days past its end, hour by hour at
// 08:00, 14:00 and 23:30 Harare time, keeping what was sent as the job's
// dedupe does (contract, stage, end date).
{
  const walked = contract({ endDate: day(offset(70)) });
  const sent = new Set<string>();
  const sequence: string[] = [];
  for (let d = 0; d <= 90; d++) {
    for (const hourUtc of [6, 12, 21.5]) {
      const at = new Date(Date.UTC(2026, 11, 9 + d) + hourUtc * 3_600_000);
      const due = contractNoticeDue(walked, at);
      if (!due) continue;
      const key = `${due.stage}|${due.endDate}`;
      if (sent.has(key)) continue;
      sent.add(key);
      sequence.push(`${due.stage}@${due.daysLeft}`);
    }
  }
  check('warned at 60, 30 and 7 days, then once when expired', sequence, ['60@60', '30@30', '7@7', 'expired@-1']);
}
{
  // Captured a week before it ends: only the stage it is in, not the ones it missed.
  const late = contract({ endDate: day(offset(6)) });
  const sent = new Set<string>();
  const sequence: string[] = [];
  for (let d = 0; d <= 10; d++) {
    const due = contractNoticeDue(late, new Date(Date.UTC(2026, 11, 9 + d, 8)));
    if (!due || sent.has(`${due.stage}|${due.endDate}`)) continue;
    sent.add(`${due.stage}|${due.endDate}`);
    sequence.push(`${due.stage}@${due.daysLeft}`);
  }
  check('captured 6 days before the end: one reminder, then expired', sequence, ['7@6', 'expired@-1']);
}
{
  // Renewed: the end date moves out a year, so the warnings start again.
  const renewedKeys = new Set<string>(['60|2027-02-07', '30|2027-02-07']);
  const renewed = contractNoticeDue(contract({ endDate: day('2028-02-07') }), new Date(Date.UTC(2027, 11, 9, 8)));
  check(
    'end date moved out a year: warned afresh at the new 60-day mark',
    renewed && !renewedKeys.has(`${renewed.stage}|${renewed.endDate}`) ? `${renewed.stage}|${renewed.endDate}` : null,
    '60|2028-02-07'
  );
}

console.log('\nAcross suppliers');
const due = dueContractNotices(
  [
    {
      _id: 's1',
      companyName: 'Acme Fuels',
      contracts: [
        contract({ _id: 'a', title: 'Diesel', reference: 'CT-001', endDate: day(offset(30)) }),
        contract({ _id: 'b', title: 'Lubricants', endDate: day(offset(200)) }),
        contract({ _id: 'c', title: 'Old', endDate: day(offset(-3)) })
      ]
    },
    { _id: 's2', companyName: 'Gone Ltd', isDeleted: true, contracts: [contract({ _id: 'd', endDate: day(offset(7)) })] },
    { _id: 's3', companyName: 'No Contracts' }
  ],
  NOW
);
check(
  'due notices: the 30-day reminder and the expiry, nothing for a deleted supplier',
  due.map((item) => `${item.supplierId}/${item.contractId}/${item.notice.stage}`),
  ['s1/a/30', 's1/c/expired']
);
check('notice wording, warning', contractNoticeText(due[0]), {
  title: 'Contract ending in 30 days: Acme Fuels',
  message: 'The supply contract "Diesel (CT-001)" with Acme Fuels ends on 8 Jan 2027. Decide whether to renew it before then.'
});
check('notice wording, expired', contractNoticeText(due[1]).title, 'Contract expired: Acme Fuels');
check(
  'notice wording, last day',
  contractNoticeText({ ...due[0], notice: { kind: 'expiring', stage: 7, daysLeft: 0, endDate: offset(0) } }).title,
  'Contract ending today: Acme Fuels'
);

console.log('\nWhat the supplier sees');
{
  const stored = contract({
    endDate: day(offset(100)),
    notes: 'Negotiated 5% below list; do not share',
    createdBy: { firstName: 'Mac', lastName: 'Donald' },
    file: { name: 'signed.pdf', mimeType: 'application/pdf', size: 1200, uploadedAt: day(offset(-1)) },
    termination: { at: day(offset(-1)), reason: 'Repeated late deliveries', by: { firstName: 'Mac', lastName: 'Donald' } }
  });
  const forSupplier = presentContract(stored, { forSupplier: true, now: NOW });
  const forStaff = presentContract(stored, { now: NOW });
  check('supplier: no internal notes', 'notes' in forSupplier, false);
  check('supplier: no termination reason or staff names', [forSupplier.termination?.reason, forSupplier.createdBy, forSupplier.termination?.by], [undefined, undefined, undefined]);
  check('supplier: the state and that a document exists', [forSupplier.state, forSupplier.hasDocument, forSupplier.document?.name], ['terminated', true, 'signed.pdf']);
  check('staff: notes, reason and names', [forStaff.notes, forStaff.termination?.reason, forStaff.createdBy], [
    'Negotiated 5% below list; do not share',
    'Repeated late deliveries',
    'Mac Donald'
  ]);
  check('no file body in either view', JSON.stringify([forSupplier, forStaff]).includes('"data"'), false);
}

console.log('\nRegister order');
{
  const rows = [
    contract({ _id: 'term', title: 'T', endDate: day(offset(100)), termination: { at: day(offset(-5)), reason: 'x' } }),
    contract({ _id: 'exp-old', title: 'E1', endDate: day(offset(-40)) }),
    contract({ _id: 'exp-new', title: 'E2', endDate: day(offset(-2)) }),
    contract({ _id: 'open', title: 'O', endDate: undefined }),
    contract({ _id: 'act', title: 'A', endDate: day(offset(300)) }),
    contract({ _id: 'up', title: 'U', startDate: day(offset(10)), endDate: day(offset(500)) }),
    contract({ _id: 'soon', title: 'S2', endDate: day(offset(5)) }),
    contract({ _id: 'sooner', title: 'S1', endDate: day(offset(2)) })
  ].map((row) => presentContract(row, { now: NOW }));
  check(
    'expiring soonest first, then active (open-ended last), upcoming, expired newest first, terminated',
    rows.sort(compareContracts).map((row) => row._id),
    ['sooner', 'soon', 'act', 'open', 'up', 'exp-new', 'exp-old', 'term']
  );
}

console.log('\nContract form');
const valid = { title: 'Fuel supply', type: 'supply', startDate: '2026-01-01', endDate: '2026-12-31', noticeDays: '60' };
check('a complete contract passes', validateContract(valid), {});
check('only title, type and start date are needed', validateContract({ title: 'Cleaning', type: 'service', startDate: '2026-12-09' }), {});
check('title, type and start date required', Object.keys(validateContract({})).sort(), ['startDate', 'title', 'type']);
check('unknown type refused', validateContract({ ...valid, type: 'loan' }).type, 'Choose a contract type from the list');
check('end before start refused', validateContract({ ...valid, endDate: '2025-12-31' }).endDate, 'End date cannot be before the start date');
check('a value needs its currency', validateContract({ ...valid, value: '12000' }).currency, 'Choose the currency');
check('a value and currency pass', validateContract({ ...valid, value: '12000.50', currency: 'usd' }), {});
check('an unknown currency is refused', validateContract({ ...valid, currency: 'EUR' }).currency, 'Choose a currency from the list');
check('a negative value is refused', !!validateContract({ ...valid, value: '-5', currency: 'USD' }).value, true);
check('warning period over a year refused', validateContract({ ...valid, noticeDays: '400' }).noticeDays, 'Warning period must be 365 or less');
check('warning period in whole days', validateContract({ ...valid, noticeDays: '2.5' }).noticeDays, 'Warning period must be a whole number');
check('a file name without the file refused', validateContract({ ...valid, fileName: 'x.pdf' }).fileData, 'Choose the signed document to upload');
check('a chosen file over 5 MB refused on screen', validateContract({ ...valid, fileName: 'big.pdf', fileSize: 6 * 1024 * 1024 }).fileData, 'Choose a file of 5 MB or less');
check(
  'a file over 5 MB refused by the API',
  validateContractDocument({ fileName: 'big.pdf', fileData: `data:application/pdf;base64,${'A'.repeat(7_100_000)}` }).fileData,
  'Choose a file of 5 MB or less'
);
check('a small file passes', validateContractDocument({ fileName: 'ok.pdf', fileData: 'data:application/pdf;base64,JVBERi0=' }), {});
check('replacing needs a file', validateContractDocument({}).fileData, 'Choose the signed document to upload');

console.log('\nTermination form');
check('today with a reason passes', validateContractTermination({ date: '2026-12-09', reason: 'Supplier closed down' }, { now: NOW }), {});
check('a future date refused', validateContractTermination({ date: '2026-12-10', reason: 'Supplier closed down' }, { now: NOW }).date, 'Termination date cannot be in the future');
check('a reason is required', validateContractTermination({ date: '2026-12-01' }, { now: NOW }).reason, 'Give the reason for terminating this contract');

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
