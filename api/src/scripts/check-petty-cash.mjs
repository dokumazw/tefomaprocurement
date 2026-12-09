/**
 * Checks the petty cash route end to end against a running API.
 *
 * Raises a fresh requisition, takes it to procurement, sends it to petty cash,
 * confirms it cannot be sourced, returns it and sends it again, records the
 * purchase with a small receipt, then reads the register, the receipt and the
 * budget, and confirms who is refused at each step. Every record it touches is
 * one it created.
 *
 * Run: node src/scripts/check-petty-cash.mjs http://localhost:3113 --sbu DOKUMA
 *
 * Needs OTP_EXPOSE_IN_RESPONSE=true (the dev env), like the E2E script.
 */
const args = process.argv.slice(2);
const sbuIndex = args.indexOf('--sbu');
const SBU = sbuIndex === -1 ? null : args[sbuIndex + 1];
const BASE = (args.find((a) => a.startsWith('http')) || 'http://localhost:3001').replace(/\/$/, '');
const API = `${BASE}/api`;
const PASSWORD = 'Admin@123';
const BUDGET_OVERRIDE = 'Petty cash check on the dev unit';

// A 1x1 PNG.
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const log = { pass: 0, fail: 0 };
function step(name, ok, detail = '') {
  if (ok) log.pass++;
  else log.fail++;
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

async function call(method, path, token, body, { raw = false } = {}) {
  const headers = { Accept: raw ? '*/*' : 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (SBU) headers['X-Sbu-Code'] = SBU;
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  if (raw) {
    const buffer = Buffer.from(await res.arrayBuffer());
    return { status: res.status, buffer, type: res.headers.get('content-type') || '' };
  }
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, text };
}

async function login(email) {
  const l = await call('POST', '/auth/login', null, { email, password: PASSWORD });
  if (l.status !== 200 || !l.data?.debugOtp) throw new Error(`${email} login failed (${l.status})`);
  const v = await call('POST', '/auth/verify-otp', null, { email, otp: String(l.data.debugOtp) });
  if (v.status !== 200 || !v.data?.token) throw new Error(`${email} OTP failed (${v.status})`);
  return v.data.token;
}

async function waitForApi(maxMs = 90000) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return true;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

/** Today in Zimbabwe (UTC+2), as YYYY-MM-DD. */
const todayZw = () => new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 10);
const tomorrowZw = () => new Date(Date.now() + 26 * 3_600_000).toISOString().slice(0, 10);

/** Raises a requisition and takes it to pending_acceptance. */
async function raiseToProcurement(tokens, runId, label, unitPrice) {
  const created = await call('POST', '/department/requisitions', tokens.endUser, {
    title: `Petty cash check ${label} ${runId}`,
    justification: 'Petty cash route check',
    items: [
      {
        description: `Petty cash check item ${label} ${runId}`,
        category: 'ICT-HW',
        quantity: 2,
        unit: 'Each',
        estimatedUnitPrice: unitPrice
      }
    ]
  });
  const id = created.data?.data?._id;
  if (created.status !== 201 || !id) throw new Error(`create failed: ${created.data?.message}`);
  const submit = await call('PUT', `/department/requisitions/${id}/submit`, tokens.endUser);
  if (submit.status !== 200) throw new Error(`submit failed: ${submit.data?.message}`);
  const approve = await call('PUT', `/department/requisitions/${id}/approve`, tokens.hod, {
    comments: 'Approved for petty cash check',
    budgetOverrideReason: BUDGET_OVERRIDE
  });
  if (approve.status !== 200) throw new Error(`HOD approve failed: ${approve.data?.message}`);
  const forward = await call('PUT', `/stores/purchase-requisitions/${id}/forward`, tokens.stores, {
    notes: 'Not in stock'
  });
  if (forward.status !== 200) throw new Error(`stores forward failed: ${forward.data?.message}`);
  return { id, number: created.data.data.requisitionNumber };
}

async function main() {
  console.log(`\n=== Petty cash route check — ${BASE}${SBU ? ` (${SBU})` : ''} ===\n`);
  if (!(await waitForApi())) {
    console.error('API not reachable');
    process.exit(1);
  }

  const tokens = {
    endUser: await login('james@fossilzim.com'),
    hod: await login('mac@fossilzim.com'),
    stores: await login('alfred@fossilzim.com'),
    proc: await login('macdonald@fossilzim.com'),
    finance: await login('paul@fossilzim.com'),
    coo: await login('tino@fossilzim.com'),
    admin: await login('admin@fossilzim.com')
  };
  step('Signed in as requester, HOD, stores, procurement, finance, COO and admin', true);

  const runId = Date.now();

  // ── Setting up ──
  const pr = await raiseToProcurement(tokens, runId, 'A', 12.5);
  const pending = await call('GET', `/procurement/requisitions/${pr.id}`, tokens.proc);
  step('Requisition raised and pending acceptance', pending.data?.data?.status === 'pending_acceptance', pr.number);
  const departmentId = String(pending.data?.data?.department?._id || pending.data?.data?.department || '');

  const settings = await call('GET', '/petty-cash/settings', tokens.proc);
  const baseCurrency = settings.data?.data?.baseCurrency || 'USD';
  const limitUsd = settings.data?.data?.limitUsd;
  step('Settings read', settings.status === 200, `base ${baseCurrency}, limit ${limitUsd === null ? 'none' : `USD ${limitUsd}`}`);

  const details = await call('GET', `/petty-cash/requisitions/${pr.id}`, tokens.proc);
  step(
    'Details before marking: procurement route, estimate known',
    details.status === 200 && details.data?.data?.purchaseRoute === 'procurement' && details.data?.data?.estimate === 25,
    `estimate ${details.data?.data?.estimate}, within limit ${details.data?.data?.withinLimit}`
  );

  // ── Who may mark ──
  for (const [who, token] of [['finance', tokens.finance], ['COO', tokens.coo], ['admin', tokens.admin], ['requester', tokens.endUser], ['stores', tokens.stores]]) {
    const r = await call('PUT', `/petty-cash/requisitions/${pr.id}/mark`, token, { reason: 'Should be refused' });
    step(`${who} cannot mark for petty cash`, r.status === 403, `status ${r.status}`);
  }

  const noReason = await call('PUT', `/petty-cash/requisitions/${pr.id}/mark`, tokens.proc, { reason: '' });
  step('Marking without a reason is refused', noReason.status === 400 && !!noReason.data?.errors?.reason, noReason.data?.message);

  // ── Mark from pending acceptance ──
  const mark = await call('PUT', `/petty-cash/requisitions/${pr.id}/mark`, tokens.proc, { reason: 'Small value, needed today' });
  step(
    'Procurement marks it for petty cash; pending acceptance becomes accepted',
    mark.status === 200 && mark.data?.data?.status === 'accepted' && mark.data?.data?.purchaseRoute === 'petty_cash',
    mark.data?.message
  );
  const again = await call('PUT', `/petty-cash/requisitions/${pr.id}/mark`, tokens.proc, { reason: 'Twice' });
  step('Marking twice is refused', again.status === 400, again.data?.message);

  const afterMark = await call('GET', `/procurement/requisitions/${pr.id}`, tokens.proc);
  const history = afterMark.data?.data?.statusHistory || [];
  step('History has petty_cash_marked', history.some((h) => h.action === 'petty_cash_marked'));

  // ── Cannot be sourced ──
  const rfq = await call('POST', '/procurement/rfqs', tokens.proc, {
    title: `Petty cash check RFQ ${runId}`,
    purchaseRequisitionId: pr.id,
    supplierIds: [],
    submissionDeadline: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    items: [{ description: `Petty cash check item A ${runId}`, quantity: 2, unit: 'Each', categoryName: 'ICT Hardware' }]
  });
  step('RFQ for a petty cash requisition is refused', rfq.status === 400 && /petty cash/i.test(rfq.data?.message || ''), rfq.data?.message);
  const sourcing = await call('PUT', `/procurement/requisitions/${pr.id}/sourcing`, tokens.proc);
  step('Moving it to sourcing is refused', sourcing.status === 400, sourcing.data?.message);

  const rfqSource = await call('GET', '/procurement/requisitions?status=accepted&route=procurement&limit=100', tokens.proc);
  step('Kept out of the RFQ form source list', !(rfqSource.data?.data || []).some((r) => r._id === pr.id));
  const routeList = await call('GET', '/procurement/requisitions?route=petty_cash&limit=100', tokens.proc);
  const routeRow = (routeList.data?.data || []).find((r) => r._id === pr.id);
  step('Procurement list ?route=petty_cash has it, with the route', routeRow?.purchaseRoute === 'petty_cash' && !routeRow?.items);
  const mine = await call('GET', '/department/requisitions?route=petty_cash&limit=100', tokens.endUser);
  step('Requester list ?route=petty_cash has it', (mine.data?.data || []).some((r) => r._id === pr.id && r.purchaseRoute === 'petty_cash'));
  const mineProc = await call('GET', '/department/requisitions?route=procurement&limit=100', tokens.endUser);
  step('Requester list ?route=procurement leaves it out', !(mineProc.data?.data || []).some((r) => r._id === pr.id));

  const counts = await call('GET', '/dashboard/action-counts', tokens.proc);
  step('Procurement sidebar has a petty cash count', typeof counts.data?.data?.['/app/petty-cash'] === 'number', `count ${counts.data?.data?.['/app/petty-cash']}`);

  // ── Undo and redo ──
  const unmark = await call('PUT', `/petty-cash/requisitions/${pr.id}/unmark`, tokens.proc, { reason: 'Will source after all' });
  step('Procurement returns it to the procurement route', unmark.status === 200 && unmark.data?.data?.purchaseRoute === 'procurement', unmark.data?.message);
  const backInSource = await call('GET', '/procurement/requisitions?status=accepted&route=procurement&limit=100', tokens.proc);
  step('Back in the RFQ form source list, accepted', (backInSource.data?.data || []).some((r) => r._id === pr.id && Array.isArray(r.items)));
  const remark = await call('PUT', `/petty-cash/requisitions/${pr.id}/mark`, tokens.proc, { reason: 'Petty cash after all' });
  step('Marked again from accepted', remark.status === 200 && remark.data?.data?.status === 'accepted', remark.data?.message);

  // ── Budget before the purchase is recorded ──
  const budgetBefore = await call('GET', '/finance/budgets', tokens.finance);
  const rowBefore = (budgetBefore.data?.data?.departments || []).find((d) => d.departmentId === departmentId);

  // ── Recording the purchase ──
  const good = {
    vendorName: `Corner Hardware ${runId}`,
    amount: 23.4,
    currency: baseCurrency,
    receiptNumber: `RC-${runId}`,
    purchasedAt: todayZw(),
    purchasedByName: 'Check Runner',
    notes: 'Bought on the way to site',
    receipt: { fileName: 'receipt.png', fileData: `data:image/png;base64,${PNG_BASE64}`, mimeType: 'image/png' }
  };

  const financeRecord = await call('PUT', `/petty-cash/requisitions/${pr.id}/receipt`, tokens.finance, good);
  step('Finance cannot record the purchase', financeRecord.status === 403, `status ${financeRecord.status}`);
  const future = await call('PUT', `/petty-cash/requisitions/${pr.id}/receipt`, tokens.proc, { ...good, purchasedAt: tomorrowZw() });
  step('A purchase dated tomorrow is refused', future.status === 400 && !!future.data?.errors?.purchasedAt, future.data?.message);
  const badFile = await call('PUT', `/petty-cash/requisitions/${pr.id}/receipt`, tokens.proc, {
    ...good,
    receipt: { fileName: 'receipt.exe', fileData: 'data:application/x-msdownload;base64,AAAA', mimeType: 'application/x-msdownload' }
  });
  step('A receipt of the wrong type is refused', badFile.status === 400 && !!badFile.data?.errors?.receipt, badFile.data?.message);
  const missing = await call('PUT', `/petty-cash/requisitions/${pr.id}/receipt`, tokens.proc, { amount: 5 });
  step(
    'Missing vendor, receipt number, date and buyer are refused',
    missing.status === 400 && ['vendorName', 'receiptNumber', 'purchasedAt', 'purchasedByName'].every((f) => missing.data?.errors?.[f]),
    Object.keys(missing.data?.errors || {}).join(', ')
  );

  const record = await call('PUT', `/petty-cash/requisitions/${pr.id}/receipt`, tokens.proc, good);
  step(
    'Procurement records the purchase; the requisition completes',
    record.status === 200 && record.data?.data?.status === 'completed' && record.data?.data?.pettyCash?.hasReceipt === true,
    record.data?.message
  );
  const recordTwice = await call('PUT', `/petty-cash/requisitions/${pr.id}/receipt`, tokens.proc, good);
  step('Recording twice is refused', recordTwice.status === 400, recordTwice.data?.message);
  const lateUnmark = await call('PUT', `/petty-cash/requisitions/${pr.id}/unmark`, tokens.proc, {});
  step('Cannot return it to procurement once recorded', lateUnmark.status === 400, lateUnmark.data?.message);

  // ── Reads ──
  const detail = await call('GET', `/procurement/requisitions/${pr.id}`, tokens.proc);
  step(
    'Requisition read carries the purchase but never the file',
    detail.data?.data?.pettyCash?.vendorName === good.vendorName && !detail.text.includes(PNG_BASE64)
  );
  const reqDetail = await call('GET', `/department/requisitions/${pr.id}`, tokens.endUser);
  step('Requester read never carries the file', reqDetail.status === 200 && !reqDetail.text.includes(PNG_BASE64));
  const recordedHistory = detail.data?.data?.statusHistory || [];
  step(
    'History has marked, unmarked, marked, recorded',
    ['petty_cash_marked', 'petty_cash_unmarked', 'petty_cash_recorded'].every((a) => recordedHistory.some((h) => h.action === a))
  );

  const panel = await call('GET', `/petty-cash/requisitions/${pr.id}`, tokens.endUser);
  step(
    'Requester sees the details with names, not ids',
    panel.status === 200 && panel.data?.data?.pettyCash?.state === 'recorded' && typeof panel.data?.data?.pettyCash?.recordedBy === 'string',
    `recorded by ${panel.data?.data?.pettyCash?.recordedBy}`
  );

  const register = await call('GET', `/petty-cash?state=recorded&search=${encodeURIComponent(good.receiptNumber)}`, tokens.finance);
  const regRow = (register.data?.data || [])[0];
  step(
    'Finance reads the register: the row, state recorded, amount',
    register.status === 200 && regRow?._id === pr.id && regRow?.state === 'recorded' && regRow?.pettyCash?.amount === good.amount,
    `totals ${JSON.stringify(register.data?.totals?.recorded)}`
  );
  step('Register never carries the file', !register.text.includes(PNG_BASE64));
  step('Register tells finance it cannot record', register.data?.canRecord === false);

  const today = todayZw();
  const ranged = await call('GET', `/petty-cash?from=${today}&to=${today}&department=${departmentId}&limit=100`, tokens.coo);
  step('COO reads it with date range and department filters', (ranged.data?.data || []).some((r) => r._id === pr.id));
  const yesterday = new Date(Date.now() - 22 * 3_600_000).toISOString().slice(0, 10);
  const outOfRange = await call('GET', `/petty-cash?to=${yesterday}&search=${encodeURIComponent(good.receiptNumber)}`, tokens.coo);
  step('A range ending yesterday leaves it out', outOfRange.status === 200 && (outOfRange.data?.data || []).length === 0);
  const awaiting = await call('GET', `/petty-cash?state=awaiting_receipt&limit=100`, tokens.admin);
  step('Admin reads the register; recorded purchase not under awaiting', awaiting.status === 200 && !(awaiting.data?.data || []).some((r) => r._id === pr.id));
  const exported = await call('GET', `/petty-cash?export=1&search=${encodeURIComponent(good.receiptNumber)}`, tokens.proc);
  step('Export returns every matching row', exported.status === 200 && (exported.data?.data || []).length === 1);

  for (const [who, token] of [['requester', tokens.endUser], ['stores', tokens.stores], ['HOD', tokens.hod]]) {
    const r = await call('GET', '/petty-cash', token);
    step(`${who} cannot read the register`, r.status === 403, `status ${r.status}`);
  }

  // ── The receipt file ──
  const file = await call('GET', `/petty-cash/requisitions/${pr.id}/receipt-file`, tokens.finance, undefined, { raw: true });
  step(
    'Finance opens the receipt from its own endpoint',
    file.status === 200 && file.type.startsWith('image/png') && file.buffer.equals(Buffer.from(PNG_BASE64, 'base64')),
    `${file.status} ${file.type} ${file.buffer.length} bytes`
  );
  const requesterFile = await call('GET', `/petty-cash/requisitions/${pr.id}/receipt-file`, tokens.endUser, undefined, { raw: true });
  step('The requester can open it too', requesterFile.status === 200);
  const storesFile = await call('GET', `/petty-cash/requisitions/${pr.id}/receipt-file`, tokens.stores, undefined, { raw: true });
  step('A stores officer outside the department cannot', storesFile.status === 404 || storesFile.status === 403, `status ${storesFile.status}`);

  // ── Budget ──
  const budgetAfter = await call('GET', '/finance/budgets', tokens.finance);
  const rowAfter = (budgetAfter.data?.data?.departments || []).find((d) => d.departmentId === departmentId);
  if (rowBefore && rowAfter) {
    const delta = Math.round((rowAfter.utilised - rowBefore.utilised) * 100) / 100;
    step(
      'Budget: the purchase counts as utilised for the department',
      Math.abs(delta - good.amount) < 0.01,
      `utilised ${rowBefore.utilised} → ${rowAfter.utilised} (Δ ${delta}); committed ${rowBefore.committed} → ${rowAfter.committed}`
    );
  } else {
    step('Budget: department row found', false, `department ${departmentId}`);
  }

  // ── A requisition left on the procurement route is untouched ──
  const normal = await raiseToProcurement(tokens, runId, 'B', 30);
  const accept = await call('PUT', `/procurement/requisitions/${normal.id}/accept`, tokens.proc, { comments: 'Normal route' });
  step('A normal requisition is accepted as before', accept.status === 200);
  const normalSource = await call('GET', '/procurement/requisitions?status=accepted&route=procurement&limit=100', tokens.proc);
  const normalRow = (normalSource.data?.data || []).find((r) => r._id === normal.id);
  step('It is in the RFQ source list with its lines, and has no route mark', !!normalRow && Array.isArray(normalRow.items) && !normalRow.purchaseRoute);
  const unmarkNormal = await call('PUT', `/petty-cash/requisitions/${normal.id}/unmark`, tokens.proc, {});
  step('Returning a requisition that is not on petty cash is refused', unmarkNormal.status === 400, unmarkNormal.data?.message);
  const receiptNormal = await call('PUT', `/petty-cash/requisitions/${normal.id}/receipt`, tokens.proc, good);
  step('Recording petty cash on it is refused', receiptNormal.status === 400, receiptNormal.data?.message);
  const cancel = await call('PUT', `/procurement/requisitions/${normal.id}/cancel`, tokens.proc, {
    reasonCode: 'no_longer_required',
    comments: 'Petty cash check clean-up'
  });
  step('Clean-up: the normal check requisition is cancelled', cancel.status === 200, cancel.data?.message || `status ${cancel.status}`);

  console.log(`\n${log.pass} passed, ${log.fail} failed. Records: ${pr.number}, ${normal.number}\n`);
  process.exit(log.fail ? 1 : 0);
}

main().catch((error) => {
  console.error('Check stopped:', error.message);
  process.exit(1);
});
