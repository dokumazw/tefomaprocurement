/**
 * Checks the requesting department head's approval of a selected quotation,
 * on records this script creates itself.
 *
 * Drives a requisition to a closed RFQ with three quotes, then checks the
 * refusals and the happy path:
 *   - the Head of Procurement cannot authorize before the department head decides
 *   - a head of another department can neither see nor decide it
 *   - a rejection needs a reason, blocks authorization, and cannot be reversed
 *   - procurement selects again, which asks the head afresh; a stale decision is refused
 *   - the badge mirrors the queue; the detail carries no supplier bank details
 *   - once approved and authorized, acceptance goes through and nothing changes after
 *
 * Prerequisites as for e2e-localhost.mjs (seeded unit, OTP exposed in responses).
 *
 *   node api/src/scripts/check-quotation-hod-approval.mjs http://localhost:3001 --sbu DOKUMA --budget-override
 */
const args = process.argv.slice(2);
const sbuIndex = args.indexOf('--sbu');
const SBU = sbuIndex === -1 ? null : args[sbuIndex + 1];
const BUDGET_OVERRIDE = args.includes('--budget-override') ? 'Quotation approval check on the dev unit' : undefined;
const baseArg = args.find((a) => a.startsWith('http'));
const BASE = (baseArg || 'http://localhost:3001').replace(/\/$/, '');
const API = `${BASE}/api`;
const PASSWORD = 'Admin@123';

const log = { pass: 0, fail: 0 };

function step(name, ok, detail = '') {
  if (ok) log.pass++;
  else log.fail++;
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

async function api(method, path, token, body) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (SBU) headers['X-Sbu-Code'] = SBU;
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, ok: res.ok };
}

const tokens = new Map();
async function login(email) {
  if (tokens.has(email)) return tokens.get(email);
  const l = await api('POST', '/auth/login', null, { email, password: PASSWORD });
  if (l.status !== 200 || !l.data?.requiresOtp) throw new Error(`${email} login failed: ${l.data?.message || l.status}`);
  const otp = l.data.debugOtp;
  if (!otp) throw new Error('OTP_EXPOSE_IN_RESPONSE must be true in api/.env');
  const v = await api('POST', '/auth/verify-otp', null, { email, otp: String(otp) });
  if (v.status !== 200 || !v.data?.token) throw new Error(`${email} OTP failed: ${v.data?.message || v.status}`);
  tokens.set(email, v.data.token);
  return v.data.token;
}

const msg = (r) => `HTTP ${r.status} ${r.data?.message || ''}`.trim();

async function main() {
  console.log(`\n=== Department head approval of selected quotations ===`);
  console.log(`Target: ${BASE}${SBU ? ` (SBU ${SBU})` : ''}\n`);

  const health = await fetch(`${BASE}/health`).catch(() => null);
  if (!health?.ok) {
    console.error('API not reachable.');
    process.exit(1);
  }

  const runId = Date.now();
  const item = `HOD-quote check item ${runId}`;
  const officer = await login('macdonald@fossilzim.com');
  const procHead = await login('jb@fossilzim.com'); // also the head of another department (Procurement)
  const ictHead = await login('mac@fossilzim.com');
  const requester = await login('james@fossilzim.com');
  const stores = await login('alfred@fossilzim.com');

  // ─── Set up: requisition → closed RFQ with three quotes ───
  const pr = await api('POST', '/department/requisitions', requester, {
    title: `HOD quote approval check ${runId}`,
    workOrder: 'WO-HODQ-001',
    justification: 'Check that the department head approves the selected quotation',
    items: [{ description: item, category: 'ICT-HW', quantity: 2, unit: 'Each', estimatedUnitPrice: 300 }]
  });
  const prId = pr.data?.data?._id;
  await api('PUT', `/department/requisitions/${prId}/submit`, requester);
  await api('PUT', `/department/requisitions/${prId}/approve`, ictHead, {
    comments: 'Approved for the check',
    ...(BUDGET_OVERRIDE ? { budgetOverrideReason: BUDGET_OVERRIDE } : {})
  });
  await api('PUT', `/stores/purchase-requisitions/${prId}/forward`, stores, { notes: 'No stock' });
  const accepted = await api('PUT', `/procurement/requisitions/${prId}/accept`, officer, { comments: 'Accepted' });
  step('Set up: ICT requisition accepted by procurement', Boolean(prId) && accepted.status === 200, msg(accepted));

  const supplierEmails = ['ict.hw@techzone.co.zw', 'ict.sw@codebridge.co.zw', 'ict.maint@profix.co.zw'];
  const active = await api('GET', '/procurement/suppliers?status=active&limit=50', officer);
  const supplierIds = supplierEmails
    .map((email) => (active.data?.data || []).find((s) => s.user?.email === email)?._id)
    .filter(Boolean);
  const rfq = await api('POST', '/procurement/rfqs', officer, {
    title: `HOD quote approval check ${runId}`,
    purchaseRequisitionId: prId,
    supplierIds,
    submissionDeadline: new Date(Date.now() + 7 * 86400000).toISOString(),
    status: 'open',
    items: [{ description: item, quantity: 2, unit: 'Each', categoryName: 'ICT Hardware' }]
  });
  const rfqId = rfq.data?.data?._id;
  const quotes = [];
  for (const [i, email] of supplierEmails.entries()) {
    const st = await login(email);
    const unitPrice = 300 + i * 15;
    const q = await api('POST', '/supplier/quotations', st, {
      rfqId,
      validityPeriod: 30,
      deliveryPeriod: 10 + i,
      paymentTerms: 'Net 30',
      currency: 'USD',
      items: [{ description: item, quantity: 2, unit: 'Each', unitPrice, totalPrice: unitPrice * 2, vatIncluded: false }]
    });
    if (q.data?.data?._id) quotes.push(q.data.data._id);
  }
  const closed = await api('PUT', `/procurement/rfqs/${rfqId}/close`, officer);
  step('Set up: RFQ closed with three quotations', Boolean(rfqId) && quotes.length === 3 && closed.status === 200, `quotes=${quotes.length}`);
  if (!rfqId || quotes.length < 2) {
    console.log(`\nPASS: ${log.pass}  FAIL: ${log.fail}`);
    process.exit(1);
  }
  const [quoteA, quoteB] = quotes;

  // ─── Selection opens the department head's step ───
  const selA = await api('PUT', `/procurement/rfqs/${rfqId}/select-quotation`, officer, {
    quotationId: quoteA,
    justification: 'Lowest price, check run'
  });
  const recordA = selA.data?.data?.deptHodApproval;
  step(
    'Selection records a pending department head decision',
    selA.status === 200 && recordA?.status === 'pending' && String(recordA?.quotation) === String(quoteA),
    msg(selA)
  );

  const notices = await api('GET', '/notifications?limit=50', ictHead);
  step(
    'ICT head is notified that their approval is needed',
    (notices.data?.data || []).some((n) => n.type === 'quotation_hod_approval_required' && String(n.entityId) === String(rfqId))
  );

  const earlyAuth = await api('PUT', `/procurement/rfqs/${rfqId}/authorize-quotation`, procHead, { quotationId: quoteA });
  step('Head of Procurement cannot authorize before the department head decides', earlyAuth.status === 409, msg(earlyAuth));

  const earlyAccept = await api('PUT', `/procurement/quotations/${quoteA}/accept`, officer, { comments: 'too early' });
  step('Quotation cannot be accepted before the department head decides', earlyAccept.status === 400, msg(earlyAccept));

  const hopQueue = await api('GET', '/procurement/authorizations/pending', procHead);
  const hopRow = (hopQueue.data?.data || []).find((i) => i.rfqId === rfqId && i.kind === 'quotation');
  step(
    "Head of Procurement's queue shows it waiting on the department head, not actionable",
    hopQueue.status === 200 && hopRow && hopRow.actionable === false && hopRow.deptHod?.state === 'pending',
    hopRow ? `state=${hopRow.deptHod?.state} actionable=${hopRow.actionable}` : msg(hopQueue)
  );

  // ─── Who may see and decide ───
  const queue = await api('GET', '/quotation-approvals/pending', ictHead);
  const inQueue = (queue.data?.data || []).some((i) => i.rfqId === rfqId && i.kind === 'quotation' && i.quotationId === quoteA);
  step('ICT head sees the selection in their queue', queue.status === 200 && inQueue, msg(queue));

  const counts = await api('GET', '/dashboard/action-counts', ictHead);
  const poQueue = await api('GET', '/department/pending-po-approvals?limit=1', ictHead);
  const poTotal = poQueue.data?.pagination?.total ?? 0;
  const badge = counts.data?.data?.['/app/approvals'];
  step(
    'Approvals badge equals pending purchase orders plus the quotation queue',
    badge === poTotal + (queue.data?.data || []).length,
    `badge=${badge} pos=${poTotal} quotations=${(queue.data?.data || []).length}`
  );

  const detail = await api('GET', `/quotation-approvals/rfqs/${rfqId}`, ictHead);
  const detailText = JSON.stringify(detail.data || {});
  step(
    'ICT head sees the competing bids, without bank details',
    detail.status === 200 && (detail.data?.data?.bids || []).length === 3 &&
      !/bankDetails|accountNumber|branchCode|kysDocuments|complianceDocuments/i.test(detailText),
    msg(detail)
  );

  const otherQueue = await api('GET', '/quotation-approvals/pending', procHead);
  step(
    "Head of another department does not see it in their queue",
    otherQueue.status === 200 && !(otherQueue.data?.data || []).some((i) => i.rfqId === rfqId)
  );
  const otherDetail = await api('GET', `/quotation-approvals/rfqs/${rfqId}`, procHead);
  step('Head of another department cannot open it', otherDetail.status === 403, msg(otherDetail));
  const otherDecide = await api('PUT', `/quotation-approvals/rfqs/${rfqId}/decision`, procHead, {
    decision: 'approve',
    quotationId: quoteA
  });
  step('Head of another department cannot decide it', otherDecide.status === 403, msg(otherDecide));

  const officerDecide = await api('PUT', `/quotation-approvals/rfqs/${rfqId}/decision`, officer, {
    decision: 'approve',
    quotationId: quoteA
  });
  step('A procurement officer cannot decide it', officerDecide.status === 403, msg(officerDecide));

  // ─── Rejection, then selecting again ───
  const bareReject = await api('PUT', `/quotation-approvals/rfqs/${rfqId}/decision`, ictHead, {
    decision: 'reject',
    quotationId: quoteA
  });
  step('Rejecting without a reason is refused', bareReject.status === 400 && Boolean(bareReject.data?.errors?.comments), msg(bareReject));

  const reject = await api('PUT', `/quotation-approvals/rfqs/${rfqId}/decision`, ictHead, {
    decision: 'reject',
    quotationId: quoteA,
    comments: 'Lead time too long for this project'
  });
  step('ICT head rejects the selection with a reason', reject.status === 200 && reject.data?.data?.status === 'rejected', msg(reject));

  const officerNotices = await api('GET', '/notifications?limit=50', officer);
  step(
    'The selecting officer is told of the rejection',
    (officerNotices.data?.data || []).some((n) => n.type === 'quotation_hod_rejected' && String(n.entityId) === String(quoteA))
  );

  const authAfterReject = await api('PUT', `/procurement/rfqs/${rfqId}/authorize-quotation`, procHead, { quotationId: quoteA });
  step('Head of Procurement cannot authorize a rejected selection', authAfterReject.status === 409, msg(authAfterReject));

  const reverse = await api('PUT', `/quotation-approvals/rfqs/${rfqId}/decision`, ictHead, {
    decision: 'approve',
    quotationId: quoteA
  });
  step('A rejection cannot be turned into an approval without a new selection', reverse.status === 409, msg(reverse));

  const selB = await api('PUT', `/procurement/rfqs/${rfqId}/select-quotation`, officer, {
    quotationId: quoteB,
    justification: 'Shorter lead time, as the department head asked'
  });
  const recordB = selB.data?.data?.deptHodApproval;
  step(
    'Selecting again puts the decision back to pending, for the new quotation',
    selB.status === 200 && recordB?.status === 'pending' && String(recordB?.quotation) === String(quoteB),
    msg(selB)
  );

  const stale = await api('PUT', `/quotation-approvals/rfqs/${rfqId}/decision`, ictHead, {
    decision: 'approve',
    quotationId: quoteA
  });
  step('A decision on the old quotation is refused as stale', stale.status === 409, msg(stale));

  const approve = await api('PUT', `/quotation-approvals/rfqs/${rfqId}/decision`, ictHead, {
    decision: 'approve',
    quotationId: quoteB,
    comments: 'Agreed'
  });
  step('ICT head approves the new selection', approve.status === 200 && approve.data?.data?.status === 'approved', msg(approve));

  const queueAfter = await api('GET', '/quotation-approvals/pending', ictHead);
  step('It leaves the ICT head\'s queue', !(queueAfter.data?.data || []).some((i) => i.rfqId === rfqId));

  const status = await api('GET', `/quotation-approvals/rfqs/${rfqId}/status`, officer);
  step(
    'Procurement sees who approved it',
    status.status === 200 && status.data?.data?.quotation?.state === 'approved' && Boolean(status.data?.data?.quotation?.decidedBy),
    status.data?.data?.quotation ? `decided by ${status.data.data.quotation.decidedBy}` : msg(status)
  );

  // ─── Authorization, acceptance, and nothing changes afterwards ───
  const auth = await api('PUT', `/procurement/rfqs/${rfqId}/authorize-quotation`, procHead, { quotationId: quoteB, comments: 'Authorized' });
  step('Head of Procurement authorizes once the department head approved', auth.status === 200, msg(auth));

  const late = await api('PUT', `/quotation-approvals/rfqs/${rfqId}/decision`, ictHead, {
    decision: 'reject',
    quotationId: quoteB,
    comments: 'Changed my mind'
  });
  step('The department head\'s decision cannot change after authorization', late.status === 409, msg(late));

  const acceptB = await api('PUT', `/procurement/quotations/${quoteB}/accept`, officer, { comments: 'Accepted' });
  step('The approved and authorized quotation is accepted', acceptB.status === 200, msg(acceptB));

  console.log(`\nPASS: ${log.pass}  FAIL: ${log.fail}`);
  process.exit(log.fail ? 1 : 0);
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exit(1);
});
