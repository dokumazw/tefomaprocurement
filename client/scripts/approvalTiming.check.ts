/**
 * Fixture checks for src/lib/approvalTiming.ts. Run from the client folder:
 *
 *   npx tsx scripts/approvalTiming.check.ts
 *
 * Prints each case and exits non-zero on the first wrong answer.
 */
import {
  formatDuration,
  purchaseOrderTiming,
  purchaseOrderWaiting,
  requisitionTiming,
  requisitionWaiting,
  waitingFrom,
  type RecordTiming
} from '../src/lib/approvalTiming';

const NOW = new Date('2026-12-09T10:00:00Z');
const H = 3_600_000;
const D = 24 * H;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? '  ok ' : 'FAIL '} ${name}${ok ? '' : `\n       expected ${JSON.stringify(expected)}\n       got      ${JSON.stringify(actual)}`}`);
}

function show(title: string, timing: RecordTiming) {
  console.log(`\n${title}`);
  timing.headlines.forEach((h) => console.log(`  * ${h.label}: ${formatDuration(h.ms)}`));
  timing.steps.forEach((s) =>
    console.log(
      `  ${s.current ? '>' : '-'} ${s.label.padEnd(52)} ${s.ms === null ? '—' : formatDuration(s.ms)}${s.current ? ` so far [${s.level}]` : ''}${s.slowest ? '  (slowest)' : ''}`
    )
  );
}

const labels = (t: RecordTiming) => t.steps.map((s) => s.label);
const entry = (action: string, at: string, extra: Record<string, unknown> = {}) => ({ action, timestamp: at, ...extra });

console.log('Durations');
check('30 seconds', formatDuration(30_000), 'under a minute');
check('40 minutes', formatDuration(40 * 60_000), '40 min');
check('3 hours', formatDuration(3 * H + 20 * 60_000), '3 h');
check('2 days 4 hours', formatDuration(2 * D + 4 * H), '2 days 4 h');
check('1 day', formatDuration(D + 10 * 60_000), '1 day');
check('16 days', formatDuration(16 * D + 5 * H), '16 days');
check('coarse drops hours', formatDuration(2 * D + 4 * H, { coarse: true }), '2 days');
check('negative is zero', formatDuration(-5000), 'under a minute');

// A requisition that went the whole way to an order, with its RFQ's dates.
const full = {
  status: 'ordered',
  createdAt: ago(20 * D),
  hodApprovedAt: ago(17 * D),
  statusHistory: [
    entry('submitted', ago(19 * D)),
    entry('hod_approved', ago(17 * D)),
    entry('item_removed', ago(16.5 * D)),
    entry('forwarded_to_procurement', ago(16 * D)),
    entry('accepted', ago(15 * D)),
    entry('po_created', ago(3 * D), { comments: 'Purchase order PO-1 created' })
  ],
  rfq: {
    sourcing: {
      timing: {
        createdAt: ago(14 * D),
        publishedAt: ago(14 * D - 30_000),
        closedAt: null,
        submissionDeadline: ago(8 * D),
        selectedAt: ago(7 * D),
        deptHodStatus: 'approved',
        deptHodDecidedAt: ago(5 * D),
        authorizedAt: ago(4 * D)
      }
    }
  },
  purchaseOrder: {
    _id: 'po1',
    poNumber: 'PO-1',
    status: 'pending_finance',
    createdAt: ago(3 * D - 60_000),
    procHodApprovedAt: ago(2 * D)
  }
};
const fullTiming = requisitionTiming(full, { now: NOW });
show('Full requisition to order', fullTiming);
check('steps in order', labels(fullTiming), [
  'Submitted',
  'Approved by department head',
  'Forwarded to procurement',
  'Accepted by procurement',
  'RFQ created',
  'Quotation deadline',
  'Quotation selected',
  'Quotation approved by department head',
  'Authorised by Head of Procurement',
  'Purchase order created',
  'Order approved by Head of Procurement',
  'Waiting for Finance approval'
]);
check('headline raised to order', fullTiming.headlines.map((h) => [h.label, formatDuration(h.ms)]), [
  ['Request raised to order created', '17 days']
]);
// Suppliers' six days of quoting are the longest step, but they are not an
// approval delay; the first two-day approval is.
check('slowest step leaves out supplier time', fullTiming.steps.find((s) => s.slowest)?.label, 'Approved by department head');
check('item edits are not steps', labels(fullTiming).includes('Item removed'), false);
check('current step waits 2 days, normal', [formatDuration(fullTiming.current?.ms), fullTiming.current?.level], ['2 days', 'normal']);

console.log('\nWaiting at the department head');
const pending = (days: number) => ({
  status: 'pending_hod',
  createdAt: ago(days * D + 2 * H),
  statusHistory: [entry('submitted', ago(days * D))]
});
check('1 day: normal', requisitionWaiting(pending(1), { now: NOW })?.level, 'normal');
check('4 days: amber', requisitionWaiting(pending(4), { now: NOW })?.level, 'amber');
check('12 days: red', requisitionWaiting(pending(12), { now: NOW })?.level, 'red');
check('11 days: still amber', requisitionWaiting(pending(11), { now: NOW })?.level, 'amber');
check('unit with 30-day cancel: 12 days amber', requisitionWaiting(pending(12), { now: NOW, policy: { autoCancelDays: 30 } })?.level, 'amber');
check('cancellation off: red at 7', requisitionWaiting(pending(7), { now: NOW, policy: { autoCancelDays: 0 } })?.level, 'red');
const pendingTiming = requisitionTiming(pending(4), { now: NOW });
show('Pending department head, 4 days', pendingTiming);
check('current label', pendingTiming.current?.label, 'Waiting for department head approval');
check('headline raised, no order', pendingTiming.headlines.map((h) => [h.label, h.to]), [['Request raised, no order yet', null]]);
check('list waitingSince wins', requisitionWaiting({ status: 'pending_hod', waitingSince: ago(5 * D), createdAt: ago(9 * D) }, { now: NOW })?.ms, 5 * D);
check('approved row is not waiting', requisitionWaiting({ status: 'accepted', createdAt: ago(9 * D) }, { now: NOW }), null);

console.log('\nOld record without history');
const noHistory = { status: 'stores_review', createdAt: ago(10 * D), hodApprovedAt: ago(8 * D) };
const noHistoryTiming = requisitionTiming(noHistory, { now: NOW });
show('Stores review, stamps only', noHistoryTiming);
check('steps from stamps', labels(noHistoryTiming), ['Approved by department head', 'Waiting for stores review']);
check('first step has no earlier milestone to blame', noHistoryTiming.steps[0].counts, false);
check('stores queue waits from HOD approval', formatDuration(requisitionWaiting(noHistory, { now: NOW })?.ms), '8 days');
check('8 days at stores is red (queue)', requisitionWaiting(noHistory, { now: NOW })?.level, 'red');
check('no dates at all: nothing', requisitionTiming({ status: 'pending_hod' }, { now: NOW }).steps.length, 0);

console.log('\nRejected and cancelled');
const rejected = requisitionTiming(
  {
    status: 'rejected',
    createdAt: ago(6 * D),
    statusHistory: [entry('submitted', ago(5 * D)), entry('rejected', ago(2 * D), { role: 'department_head' })]
  },
  { now: NOW }
);
show('Rejected by the department head', rejected);
check('rejection is the last step, no waiting', [labels(rejected).pop(), rejected.current, rejected.closed], ['Rejected by department head', null, true]);
check('rejection headline', rejected.headlines.map((h) => [h.label, formatDuration(h.ms)]), [['Request raised to rejection', '4 days']]);
const autoCancelled = requisitionTiming(
  {
    status: 'cancelled',
    createdAt: ago(16 * D),
    statusHistory: [entry('submitted', ago(15 * D)), entry('cancelled', ago(D), { role: 'system' })]
  },
  { now: NOW }
);
check('automatic cancellation', [labels(autoCancelled), autoCancelled.headlines[0]?.label], [
  ['Submitted', 'Cancelled automatically'],
  'Request raised to cancellation'
]);

console.log('\nFrom stock');
const fromStock = requisitionTiming(
  {
    status: 'fulfilled',
    createdAt: ago(4 * D),
    statusHistory: [
      entry('submitted', ago(4 * D - H)),
      entry('hod_approved', ago(3 * D)),
      entry('fulfilled_from_stock', ago(2 * D), { comments: 'Issued from stock — no external purchase required' })
    ]
  },
  { now: NOW }
);
show('Issued from stock', fromStock);
check('stock headline', fromStock.headlines.map((h) => [h.label, formatDuration(h.ms)]), [['Request raised to issued from stock', '2 days']]);
const partial = requisitionTiming(
  {
    status: 'pending_acceptance',
    createdAt: ago(4 * D),
    statusHistory: [
      entry('submitted', ago(4 * D)),
      entry('hod_approved', ago(3 * D)),
      entry('fulfilled_from_stock', ago(2 * D), { comments: 'Partial issue from stock: 2 ea Gloves' }),
      entry('forwarded_to_procurement', ago(2 * D - 1000))
    ]
  },
  { now: NOW }
);
check('partial issue is a step, not the end', [labels(partial), partial.headlines[0]?.label], [
  ['Submitted', 'Approved by department head', 'Part issued from stock', 'Forwarded to procurement', 'Waiting for procurement to accept it'],
  'Request raised, no order yet'
]);

console.log('\nSeveral orders');
const reordered = requisitionTiming(
  {
    status: 'ordered',
    createdAt: ago(30 * D),
    statusHistory: [
      entry('submitted', ago(29 * D)),
      entry('hod_approved', ago(28 * D)),
      entry('forwarded_to_procurement', ago(27 * D)),
      entry('accepted', ago(26 * D)),
      entry('po_created', ago(20 * D), { comments: 'Purchase order PO-1 created' }),
      entry('returned', ago(15 * D), { comments: 'Reverted to quoted — all linked purchase orders were cancelled' }),
      entry('po_created', ago(10 * D), { comments: 'Purchase order PO-2 created' })
    ],
    purchaseOrder: { _id: 'po2', poNumber: 'PO-2', status: 'issued', createdAt: ago(10 * D), procHodApprovedAt: ago(9 * D), financeApprovedAt: ago(8 * D), issuedAt: ago(6 * D) }
  },
  { now: NOW }
);
show('Order cancelled and raised again', reordered);
check('headline runs to the order that stands', reordered.headlines.map((h) => formatDuration(h.ms)), ['20 days']);
check('waiting for delivery is not coloured', [reordered.current?.label, reordered.current?.level, reordered.current?.counts], ['Waiting for delivery', 'normal', false]);
const split = requisitionTiming(
  {
    status: 'ordered',
    createdAt: ago(10 * D),
    statusHistory: [entry('submitted', ago(10 * D)), entry('accepted', ago(8 * D)), entry('po_created', ago(2 * D), { comments: '2 PO(s) created from split award on RFQ RFQ-9' })],
    purchaseOrders: [
      { _id: 'a', poNumber: 'PO-A', status: 'pending_proc_hod', createdAt: ago(2 * D) },
      { _id: 'b', poNumber: 'PO-B', status: 'pending_proc_hod', createdAt: ago(2 * D - 1000) }
    ]
  },
  { now: NOW }
);
check('split award: one order step, not three', labels(split).filter((l) => /created/.test(l)), ['Purchase orders created (split award)']);
check('goods-received entry is not an order', labels(requisitionTiming({
  status: 'completed',
  createdAt: ago(10 * D),
  statusHistory: [entry('po_created', ago(5 * D), { comments: 'Purchase order PO-1 created' }), entry('po_created', ago(D), { comments: 'Purchase order PO-1 completed - all goods received and accepted' })]
}, { now: NOW })), ['Purchase order created', 'All goods received']);

console.log('\nResubmission and the head\'s own request');
const resubmitted = { status: 'pending_hod', createdAt: ago(12 * D), statusHistory: [entry('submitted', ago(11 * D)), entry('submitted', ago(2 * D))] };
check('waits from the last submission', formatDuration(requisitionWaiting(resubmitted, { now: NOW })?.ms), '2 days');
check('both submissions are steps', labels(requisitionTiming(resubmitted, { now: NOW })), ['Submitted', 'Submitted', 'Waiting for department head approval']);
const headsOwn = requisitionTiming(
  { status: 'stores_review', createdAt: ago(2 * D), statusHistory: [entry('submitted', ago(D)), entry('hod_approved', ago(D - 500))] },
  { now: NOW }
);
check('head approves own request at once', formatDuration(headsOwn.steps[1].ms), 'under a minute');

console.log('\nPetty cash');
const petty = requisitionTiming(
  {
    status: 'completed',
    purchaseRoute: 'petty_cash',
    createdAt: ago(6 * D),
    statusHistory: [entry('submitted', ago(6 * D)), entry('accepted', ago(4 * D)), entry('petty_cash_marked', ago(4 * D - H)), entry('petty_cash_recorded', ago(D))]
  },
  { now: NOW }
);
check('petty cash headline', petty.headlines.map((h) => [h.label, formatDuration(h.ms)]), [['Request raised to petty cash purchase', '5 days']]);

console.log('\nPurchase orders');
const po = {
  status: 'issued',
  createdAt: ago(10 * D),
  purchaseRequisition: { requisitionNumber: 'REQ-1', createdAt: ago(25 * D) },
  approvalHistory: [
    entry('created', ago(10 * D)),
    entry('submitted', ago(9 * D)),
    entry('proc_hod_approved', ago(8 * D)),
    entry('finance_approved', ago(5 * D)),
    entry('acknowledged', ago(2 * D)),
    entry('issued', ago(2 * D - 2000))
  ],
  procHodApprovedAt: ago(8 * D),
  financeApprovedAt: ago(5 * D),
  issuedAt: ago(2 * D - 2000)
};
const poTiming = purchaseOrderTiming(po, { now: NOW });
show('Issued order', poTiming);
check('order steps', labels(poTiming), [
  'Submitted for approval',
  'Approved by Head of Procurement',
  'Approved by Finance',
  'Acknowledged by supplier and issued',
  'Waiting for delivery'
]);
check('order headlines', poTiming.headlines.map((h) => [h.label, formatDuration(h.ms)]), [
  ['Request raised to order created', '15 days'],
  ['Order created to issued', '8 days']
]);
check('slowest order step', poTiming.steps.find((s) => s.slowest)?.label, 'Approved by Finance');
const rejectedPo = purchaseOrderTiming(
  { status: 'rejected', createdAt: ago(5 * D), approvalHistory: [entry('submitted', ago(5 * D)), entry('proc_hod_approved', ago(4 * D)), entry('finance_rejected', ago(D))] },
  { now: NOW }
);
check('rejected order', [labels(rejectedPo).pop(), rejectedPo.current, rejectedPo.headlines.map((h) => h.label)], [
  'Rejected by Finance',
  null,
  ['Order created to rejection']
]);
const stampsOnly = purchaseOrderTiming({ status: 'pending_coo', createdAt: ago(6 * D), procHodApprovedAt: ago(5 * D), financeApprovedAt: ago(4 * D) }, { now: NOW });
check('order from stamps only', labels(stampsOnly), ['Approved by Head of Procurement', 'Approved by Finance', 'Waiting for COO approval']);
check('order waits from finance approval, amber at 4 days', [formatDuration(stampsOnly.current?.ms), stampsOnly.current?.level], ['4 days', 'amber']);
check('Head of Procurement queue waits from submission', formatDuration(purchaseOrderWaiting({ status: 'pending_proc_hod', createdAt: ago(9 * D), approvalHistory: [entry('submitted', ago(2 * D))] }, { now: NOW })?.ms), '2 days');
check('finance queue waits from HoP approval', formatDuration(purchaseOrderWaiting({ status: 'pending_finance', createdAt: ago(9 * D), procHodApprovedAt: ago(H * 5) }, { now: NOW })?.ms), '5 h');
check('approved order is not in an approval queue', purchaseOrderWaiting({ status: 'approved', createdAt: ago(D) }, { now: NOW }), null);
check('authorization queue from a date', [waitingFrom(ago(8 * D), { now: NOW })?.level, waitingFrom(null, { now: NOW })], ['red', null]);

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
if (failures) process.exit(1);
