/**
 * Goods returned to the supplier, and notices for partial deliveries — a
 * check against a running API, in the style of e2e-localhost.mjs.
 *
 * Drives a fresh requisition (two lines, unique names) through to an issued
 * purchase order, then:
 *   - receives part of the order with some of it rejected, and checks the
 *     partial-delivery notices reached procurement and the requester;
 *   - records a return for part of the rejected goods, checks an over-return
 *     and a future date are refused, records the rest;
 *   - fetches the Goods Return Note as a PDF and reads GET /api/goods-returns;
 *   - checks the supplier sees the return and another supplier does not.
 *
 * Creates only its own records. It never runs the overdue alert job.
 *
 * Run (API already started):
 *      node src/scripts/check-goods-returns.mjs http://localhost:3118 --sbu DOKUMA
 */
const args = process.argv.slice(2);
const sbuIndex = args.indexOf('--sbu');
const SBU = sbuIndex === -1 ? null : args[sbuIndex + 1];
const baseArg = args.find((a) => a.startsWith('http'));
const BASE = (baseArg || 'http://localhost:3001').replace(/\/$/, '');
const API = `${BASE}/api`;
const PASSWORD = 'Admin@123';
// Department heads approving during the run give a reason in case the unit's budget is used up.
const BUDGET_OVERRIDE = 'Goods returns check on the dev unit';

const log = { pass: 0, fail: 0, steps: [] };

function step(name, ok, detail = '') {
  log.steps.push({ name, ok, detail });
  if (ok) log.pass++;
  else log.fail++;
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
  return ok;
}

async function api(method, path, token, body, { raw = false } = {}) {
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
    return { status: res.status, ok: res.ok, contentType: res.headers.get('content-type') || '', buffer };
  }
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
  if (l.status !== 200 || !l.data?.requiresOtp) {
    throw new Error(`${email} login failed: ${l.data?.message || l.status}`);
  }
  const otp = l.data.debugOtp;
  if (!otp) throw new Error('OTP_EXPOSE_IN_RESPONSE must be true in api/.env');
  const v = await api('POST', '/auth/verify-otp', null, { email, otp: String(otp) });
  if (v.status !== 200 || !v.data?.token) {
    throw new Error(`${email} OTP failed: ${v.data?.message || v.status}`);
  }
  tokens.set(email, v.data.token);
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

/** YYYY-MM-DD in Zimbabwe time (UTC+2), `days` from today. */
function zimDay(days = 0) {
  return new Date(Date.now() + 2 * 3600000 + days * 86400000).toISOString().slice(0, 10);
}

async function notificationsOf(token, type) {
  const res = await api('GET', '/notifications?limit=100', token);
  return (res.data?.data || []).filter((n) => n.type === type);
}

async function stop(message) {
  step(message, false);
  summary();
}

function summary() {
  console.log('\n=== Goods returns check ===');
  console.log(`PASS: ${log.pass}  FAIL: ${log.fail}`);
  if (log.fail > 0) {
    console.log('\nFailed steps:');
    log.steps.filter((s) => !s.ok).forEach((s) => console.log(`  - ${s.name}: ${s.detail}`));
    process.exit(1);
  }
  process.exit(0);
}

async function main() {
  console.log(`\n=== Goods returns and partial deliveries — ${BASE}${SBU ? ` (${SBU})` : ''} ===\n`);
  if (!(await waitForApi())) {
    console.error('API not reachable.');
    process.exit(1);
  }

  const runId = Date.now();
  const itemA = `GR-check cable drum ${runId}`;
  const itemB = `GR-check junction box ${runId}`;

  // ─── An issued order, from a fresh requisition ───
  console.log('--- Requisition to issued order ---');
  const endUser = await login('james@fossilzim.com');
  const hod = await login('mac@fossilzim.com');
  const stores = await login('alfred@fossilzim.com');
  const proc = await login('macdonald@fossilzim.com');
  const procHead = await login('jb@fossilzim.com');
  const finance = await login('paul@fossilzim.com');

  const pr = await api('POST', '/department/requisitions', endUser, {
    title: `Goods returns check ${runId}`,
    workOrder: 'WO-GR-CHECK',
    justification: 'Check of goods returns and partial delivery notices',
    items: [
      { description: itemA, category: 'ICT-HW', quantity: 10, unit: 'Each', estimatedUnitPrice: 20 },
      { description: itemB, category: 'ICT-HW', quantity: 4, unit: 'Each', estimatedUnitPrice: 15 }
    ]
  });
  if (!step('Requester creates requisition', pr.status === 201, pr.data?.message)) return stop('Cannot continue');
  const prId = pr.data.data._id;
  const requisitionNumber = pr.data.data.requisitionNumber;

  step('Requester submits', (await api('PUT', `/department/requisitions/${prId}/submit`, endUser)).status === 200);
  const hodApprove = await api('PUT', `/department/requisitions/${prId}/approve`, hod, {
    comments: 'Approved for the goods returns check',
    budgetOverrideReason: BUDGET_OVERRIDE
  });
  step('Department head approves', hodApprove.status === 200, hodApprove.data?.message);
  const forward = await api('PUT', `/stores/purchase-requisitions/${prId}/forward`, stores, { notes: 'No stock' });
  step('Stores forwards to procurement', forward.status === 200, forward.data?.message);
  const acceptPr = await api('PUT', `/procurement/requisitions/${prId}/accept`, proc, { comments: 'Accepted' });
  step('Procurement accepts', acceptPr.status === 200, acceptPr.data?.message);

  const supplierEmails = ['ict.hw@techzone.co.zw', 'ict.sw@codebridge.co.zw', 'ict.maint@profix.co.zw'];
  const active = await api('GET', '/procurement/suppliers?status=active&limit=100', proc);
  const supplierIds = supplierEmails
    .map((email) => (active.data?.data || []).find((s) => s.user?.email === email)?._id)
    .filter(Boolean);
  if (!step('Three active suppliers found', supplierIds.length >= 3, `count=${supplierIds.length}`)) return stop('Cannot continue');

  const rfq = await api('POST', '/procurement/rfqs', proc, {
    title: `Goods returns check RFQ ${runId}`,
    purchaseRequisitionId: prId,
    supplierIds,
    submissionDeadline: new Date(Date.now() + 7 * 86400000).toISOString(),
    status: 'open',
    items: [
      { description: itemA, quantity: 10, unit: 'Each', categoryName: 'ICT Hardware' },
      { description: itemB, quantity: 4, unit: 'Each', categoryName: 'ICT Hardware' }
    ]
  });
  if (!step('Procurement publishes RFQ', rfq.status === 201, rfq.data?.message)) return stop('Cannot continue');
  const rfqId = rfq.data.data._id;

  const quotes = [];
  for (const email of supplierEmails) {
    const token = await login(email);
    const priceA = email.includes('hw') ? 18 : email.includes('sw') ? 19 : 21;
    const q = await api('POST', '/supplier/quotations', token, {
      rfqId,
      validityPeriod: 30,
      deliveryPeriod: 7,
      paymentTerms: 'Net 30',
      currency: 'USD',
      items: [
        { description: itemA, quantity: 10, unit: 'Each', unitPrice: priceA, totalPrice: priceA * 10, vatIncluded: false },
        { description: itemB, quantity: 4, unit: 'Each', unitPrice: 14, totalPrice: 56, vatIncluded: false }
      ]
    });
    step(`${email.split('@')[0]} quotes`, q.status === 201, q.data?.message);
    if (q.data?.data?._id) quotes.push({ id: q.data.data._id, email });
  }
  const winner = quotes[0];
  if (!winner) return stop('No quotation to select');

  step('Procurement closes RFQ', (await api('PUT', `/procurement/rfqs/${rfqId}/close`, proc)).status === 200);
  const select = await api('PUT', `/procurement/rfqs/${rfqId}/select-quotation`, proc, {
    quotationId: winner.id,
    justification: 'Lowest price for the goods returns check'
  });
  step('Procurement selects quotation', select.status === 200, select.data?.message);

  // Another change on this branch adds the department head's approval of the
  // selected quotation before the Head of Procurement authorizes. Try to
  // authorize; when that is refused for the head's approval, give it and retry.
  let auth = await api('PUT', `/procurement/rfqs/${rfqId}/authorize-quotation`, procHead, {
    quotationId: winner.id,
    comments: 'Authorized for the goods returns check'
  });
  if (auth.status !== 200) {
    console.log(`  (authorization refused: ${auth.data?.message || auth.status}; trying the department head's approval)`);
    const decision = await api('PUT', `/quotation-approvals/rfqs/${rfqId}/decision`, hod, {
      decision: 'approve',
      quotationId: winner.id,
      comments: 'Approved for the goods returns check'
    });
    step("Department head approves the selected quotation", decision.status === 200, decision.data?.message);
    auth = await api('PUT', `/procurement/rfqs/${rfqId}/authorize-quotation`, procHead, {
      quotationId: winner.id,
      comments: 'Authorized for the goods returns check'
    });
  }
  step('Head of Procurement authorizes quotation', auth.status === 200, auth.data?.message);

  const acceptQ = await api('PUT', `/procurement/quotations/${winner.id}/accept`, proc, { comments: 'Accepted' });
  step('Procurement accepts quotation', acceptQ.status === 200, acceptQ.data?.message);

  const po = await api('POST', '/procurement/purchase-orders', proc, {
    quotationId: winner.id,
    expectedDeliveryDate: new Date(Date.now() + 7 * 86400000).toISOString(),
    notes: 'Goods returns check'
  });
  if (!step('Procurement creates PO', po.status === 201, po.data?.message)) return stop('Cannot continue');
  const poId = po.data.data._id;
  const poNumber = po.data.data.poNumber;

  step('Procurement submits PO', (await api('PUT', `/procurement/purchase-orders/${poId}/submit`, proc)).status === 200);
  // The approval chain differs by unit and amount: each step is tried, and
  // the order being issued below is what counts.
  for (const [label, path, token] of [
    ['Department head approves PO', `/department/purchase-orders/${poId}/approve`, hod],
    ['Procurement head approves PO', `/department/purchase-orders/${poId}/proc-approve`, procHead],
    ['Finance approves PO', `/finance/purchase-orders/${poId}/approve`, finance]
  ]) {
    const r = await api('PUT', path, token, { comments: 'Goods returns check' });
    console.log(`  ${r.status === 200 ? '·' : '-'} ${label}: HTTP ${r.status}${r.status === 200 ? '' : ` ${r.data?.message || ''}`}`);
  }
  const winnerToken = await login(winner.email);
  const ack = await api('PUT', `/supplier/purchase-orders/${poId}/acknowledge`, winnerToken, {
    deliveryNoteNumber: `DN-GR-${runId}`,
    expectedDeliveryDate: new Date(Date.now() + 3 * 86400000).toISOString()
  });
  step('Supplier acknowledges PO', ack.status === 200, ack.data?.message);
  const poDetail = await api('GET', `/procurement/purchase-orders/${poId}`, proc);
  if (!step('Order is issued', poDetail.data?.data?.status === 'issued', `status=${poDetail.data?.data?.status}`)) {
    return stop('Could not get an order issued');
  }
  const poItems = poDetail.data.data.items || [];
  const poLineA = poItems.find((i) => i.description === itemA) || poItems[0];

  // ─── Part 2: a partial delivery, with some of it rejected ───
  console.log('\n--- Partial delivery ---');
  const receive = await api('POST', '/stores/deliveries', stores, {
    purchaseOrderId: poId,
    deliveryNoteNumber: `DN-GR-${runId}`,
    deliveryDate: new Date().toISOString(),
    deliveredBy: { name: 'Check Driver', idNumber: '63-000000-X-00', vehicleRegistration: 'GR 0001' },
    items: [
      {
        poItem: poLineA._id,
        description: poLineA.description,
        quantityOrdered: poLineA.quantity,
        quantityReceived: 6,
        quantityRejected: 2,
        rejectionReason: 'Drums crushed in transit',
        condition: 'good'
      }
    ]
  });
  if (!step('Stores receives 6 of 10 on line A, 2 rejected; line B not delivered', receive.status === 201, receive.data?.message)) {
    return stop('Cannot continue');
  }
  const delivery = receive.data.data;
  const deliveryId = delivery._id;
  const lineA = (delivery.items || [])[0];
  step('Voucher is partly accepted with a return deadline', delivery.status === 'partially_accepted' && !!delivery.returnDeadline, `status=${delivery.status}`);

  const procPartial = (await notificationsOf(proc, 'goods_partially_received')).find((n) => n.metadata?.poNumber === poNumber);
  step(
    'Procurement told the delivery was partial, line by line',
    !!procPartial && /Still outstanding/.test(procPartial.message) && procPartial.message.includes(itemB),
    procPartial?.message
  );
  const requesterPartial = (await notificationsOf(endUser, 'goods_partially_received')).find((n) => n.metadata?.poNumber === poNumber);
  step('Requester told part of the order arrived', !!requesterPartial && requesterPartial.entity === 'PurchaseRequisition', requesterPartial?.message);
  const genericToProc = (await notificationsOf(proc, 'goods_received')).find((n) => n.metadata?.poNumber === poNumber);
  step('No plain "Goods Received" to procurement for the partial voucher', !genericToProc);

  // ─── Part 1: returns ───
  console.log('\n--- Returns ---');
  const base = `/goods-returns/deliveries/${deliveryId}/returns`;
  const good = {
    returnedAt: zimDay(0),
    method: 'supplier_collected',
    takenBy: { name: 'Check Collector', idNumber: '63-111111-Y-11', vehicleRegistration: 'GR 0002' },
    notes: `First collection ${runId}`,
    items: [{ deliveryItem: lineA._id, quantity: 1 }]
  };

  const byProcurement = await api('POST', base, proc, good);
  step('Procurement cannot record a return (stores only)', byProcurement.status === 403, `HTTP ${byProcurement.status}`);

  const first = await api('POST', base, stores, good);
  const firstNumber = first.data?.data?.returnNumber || '';
  step('Stores records a return of 1 of 2 rejected', first.status === 201 && first.data?.data?.delivery?.outstanding === 1, first.data?.message);
  step('Return numbered on its own RTS sequence', /-RTS-\d{4}-\d{5}$/.test(firstNumber), firstNumber);
  const firstReturnId = first.data?.data?.returnId;

  const over = await api('POST', base, stores, { ...good, items: [{ deliveryItem: lineA._id, quantity: 2 }] });
  step('Returning more than is left is refused', over.status === 400 && !!over.data?.errors?.['items.0.quantity'], over.data?.message);

  const future = await api('POST', base, stores, { ...good, returnedAt: zimDay(1) });
  step('A future return date is refused', future.status === 400 && !!future.data?.errors?.returnedAt, future.data?.message);

  const notRejected = await api('POST', base, stores, { ...good, items: [{ deliveryItem: poLineA._id, quantity: 1 }] });
  step('A line that was not rejected is refused', notRejected.status === 400, notRejected.data?.message);

  const rest = await api('POST', base, stores, {
    ...good,
    method: 'delivered_to_supplier',
    takenBy: { name: 'Supplier Receiving Clerk' },
    notes: `Delivered the last drum back ${runId}`
  });
  step('Stores records the rest', rest.status === 201 && rest.data?.data?.delivery?.outstanding === 0, rest.data?.message);

  const again = await api('POST', base, stores, good);
  step('Nothing more can go back once all is returned', again.status === 400, again.data?.message);

  const pdf = await api('GET', `${base}/${firstReturnId}/note`, stores, undefined, { raw: true });
  step(
    'Goods Return Note prints as a PDF',
    pdf.status === 200 && pdf.contentType.includes('application/pdf') && pdf.buffer.subarray(0, 4).toString() === '%PDF',
    `HTTP ${pdf.status}, ${pdf.buffer.length} bytes`
  );

  // ─── The register ───
  const supplierId = String(delivery.supplier?._id || delivery.supplier);
  const register = await api('GET', `/goods-returns?supplierId=${supplierId}&from=${zimDay(0)}&to=${zimDay(0)}`, proc);
  const row = (register.data?.data?.deliveries || []).find((d) => String(d._id) === String(deliveryId));
  step(
    'GET /api/goods-returns gives rejected, returned and outstanding per delivery',
    register.status === 200 && row?.rejected === 2 && row?.returned === 2 && row?.outstanding === 0 && row?.returns?.length === 2,
    row ? `rejected=${row.rejected} returned=${row.returned} outstanding=${row.outstanding}` : `HTTP ${register.status}`
  );
  const perSupplier = (register.data?.data?.suppliers || []).find((s) => String(s.supplier?._id) === supplierId);
  step('…and per supplier', !!perSupplier && perSupplier.returned >= 2, perSupplier ? JSON.stringify(perSupplier) : '');
  const outstandingOnly = await api('GET', `/goods-returns?state=outstanding&supplierId=${supplierId}`, proc);
  step(
    'State filter leaves a fully returned voucher out of "outstanding"',
    outstandingOnly.status === 200 && !(outstandingOnly.data?.data?.deliveries || []).some((d) => String(d._id) === String(deliveryId))
  );
  const badState = await api('GET', '/goods-returns?state=lost', proc);
  step('An unknown state is refused', badState.status === 400, badState.data?.message);

  // ─── Notices and the supplier's view ───
  const supplierNotice = (await notificationsOf(winnerToken, 'goods_returned')).find((n) => n.metadata?.returnNumber === firstNumber);
  step('Supplier told the goods were returned', !!supplierNotice, supplierNotice?.message);
  const procNotice = (await notificationsOf(proc, 'goods_returned')).find((n) => n.metadata?.returnNumber === firstNumber);
  step('Procurement told the goods were returned', !!procNotice, procNotice?.message);

  const mine = await api('GET', '/goods-returns', winnerToken);
  step(
    'Supplier sees the return in their own register',
    mine.status === 200 && (mine.data?.data?.deliveries || []).some((d) => String(d._id) === String(deliveryId))
  );
  const supplierPdf = await api('GET', `${base}/${firstReturnId}/note`, winnerToken, undefined, { raw: true });
  step('Supplier can print their return note', supplierPdf.status === 200, `HTTP ${supplierPdf.status}`);

  const other = quotes.find((q) => q.email !== winner.email);
  const otherToken = await login(other.email);
  const theirs = await api('GET', '/goods-returns', otherToken);
  step(
    'Another supplier does not see it',
    theirs.status === 200 && !(theirs.data?.data?.deliveries || []).some((d) => String(d._id) === String(deliveryId))
  );
  const otherPdf = await api('GET', `${base}/${firstReturnId}/note`, otherToken, undefined, { raw: true });
  step("Another supplier cannot print the note", otherPdf.status === 404, `HTTP ${otherPdf.status}`);
  const otherSupplierFilter = await api('GET', `/goods-returns?supplierId=${supplierId}`, otherToken);
  step(
    "Another supplier cannot read it by naming the supplier",
    otherSupplierFilter.status === 200 &&
      !(otherSupplierFilter.data?.data?.deliveries || []).some((d) => String(d._id) === String(deliveryId))
  );

  const endUserList = await api('GET', '/goods-returns', endUser);
  step('A requester cannot read the register', endUserList.status === 403, `HTTP ${endUserList.status}`);

  console.log(`\nRecords made: requisition ${requisitionNumber}, PO ${poNumber}, GRV ${delivery.grvNumber}, returns ${firstNumber} and ${rest.data?.data?.returnNumber || '?'}`);
  summary();
}

main().catch((err) => {
  console.error('\nCheck crashed:', err.message);
  process.exit(1);
});
