/**
 * Live check of cash/credit on purchase orders, against a running API.
 *
 * Drives fresh requisitions through sourcing to get orders, then checks:
 *  - the order form's rules: credit needs its days (1 to 365, whole), an
 *    unknown basis is refused, and an order with no basis is still accepted;
 *  - the "Payment basis" action before issue, its audit entry with old and new
 *    values, that approvals already given stand, and that it is refused once
 *    the supplier has acknowledged the order or it is cancelled;
 *  - the basis in the order read, the list filters, the approval queue, the
 *    supplier's own list and the printed order document;
 *  - when payment falls due (goods received, then invoice date, plus the
 *    credit days), the overdue mark, and the finance filter "delivered on
 *    credit and not yet fully paid", which the order leaves once paid.
 *
 * Every record it makes has a fresh, unique name. It changes nothing else.
 *
 * Run: node api/src/scripts/check-payment-basis.mjs http://localhost:3119 --sbu DOKUMA
 */
import zlib from 'node:zlib';

const args = process.argv.slice(2);
const sbuIndex = args.indexOf('--sbu');
const SBU = sbuIndex === -1 ? null : args[sbuIndex + 1];
const baseArg = args.find((a) => a.startsWith('http'));
const BASE = (baseArg || 'http://localhost:3001').replace(/\/$/, '');
const API = `${BASE}/api`;
const PASSWORD = 'Admin@123';
// Sent whenever a department head approves, in case the unit's budget is spent.
const BUDGET_OVERRIDE = 'Payment basis check on the dev unit';

const USERS = {
  procurement: 'macdonald@fossilzim.com',
  endUser: 'james@fossilzim.com',
  hod: 'mac@fossilzim.com',
  stores: 'alfred@fossilzim.com',
  procHead: 'jb@fossilzim.com',
  finance: 'paul@fossilzim.com',
  coo: 'tino@fossilzim.com',
  admin: 'admin@fossilzim.com'
};
const SUPPLIER_EMAILS = ['ict.hw@techzone.co.zw', 'ict.sw@codebridge.co.zw', 'ict.maint@profix.co.zw'];

const log = { pass: 0, fail: 0, steps: [] };

function step(name, ok, detail = '') {
  log.steps.push({ name, ok: Boolean(ok), detail });
  if (ok) log.pass++;
  else log.fail++;
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

function note(text) {
  console.log(`  · ${text}`);
}

async function request(method, path, token, body, { raw = false } = {}) {
  const headers = { Accept: raw ? 'application/pdf' : 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (SBU) headers['X-Sbu-Code'] = SBU;
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  if (raw && res.ok) {
    return { status: res.status, ok: true, buffer: Buffer.from(await res.arrayBuffer()) };
  }
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text.slice(0, 200) };
  }
  return { status: res.status, data, ok: res.ok };
}
const api = (method, path, token, body) => request(method, path, token, body);

async function login(email) {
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
  return v.data.token;
}

const tokens = {};
async function as(email) {
  if (!tokens[email]) tokens[email] = await login(email);
  return tokens[email];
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

/** Today in Zimbabwe time (UTC+2), as YYYY-MM-DD, and days from it. */
function zwToday() {
  return new Date(Date.now() + 2 * 3600000).toISOString().slice(0, 10);
}
function addDays(key, days) {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * The text drawn on a pdfkit document. Its content streams are deflated and
 * the standard fonts write each run as hex in a TJ array, split for kerning.
 */
function pdfText(buffer) {
  const latin = buffer.toString('latin1');
  const out = [];
  const re = /stream\r?\n/g;
  let m;
  while ((m = re.exec(latin))) {
    if (latin.slice(m.index - 3, m.index) === 'end') continue;
    const start = m.index + m[0].length;
    const end = latin.indexOf('endstream', start);
    if (end === -1) break;
    const bytes = buffer.subarray(start, end);
    let content;
    try {
      content = zlib.inflateSync(bytes, { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString('latin1');
    } catch {
      content = bytes.toString('latin1');
    }
    const runs = content.match(/\[[^\]]*\]\s*TJ|<[0-9a-fA-F]*>\s*Tj/g) || [];
    for (const run of runs) {
      const hex = (run.match(/<([0-9a-fA-F]*)>/g) || []).map((h) => h.slice(1, -1)).join('');
      out.push(Buffer.from(hex, 'hex').toString('latin1'));
    }
    re.lastIndex = end;
  }
  return out.join('\n');
}

/**
 * The department head's approval of the selected quotation, if the API asks
 * for it. That step was being built alongside this check, so its endpoints are
 * tried rather than assumed. True when one of them accepted the approval.
 */
async function deptHodApprovesQuotation(rfqId, quotationId) {
  const hod = await as(USERS.hod);
  const body = {
    decision: 'approve',
    quotationId,
    comments: 'Approved for the payment basis check',
    budgetOverrideReason: BUDGET_OVERRIDE
  };
  let approvalId = null;
  for (const listPath of ['/quotation-approvals/pending', '/quotation-approvals']) {
    const list = await api('GET', listPath, hod);
    const rows = Array.isArray(list.data?.data) ? list.data.data : list.data?.data?.items || [];
    const mine = rows.find((r) =>
      [r?.rfq?._id, r?.rfq, r?.rfqId, r?._id, r?.quotation?._id, r?.quotation].map(String).includes(String(rfqId)) ||
      [r?.quotation?._id, r?.quotation, r?.quotationId].map(String).includes(String(quotationId))
    );
    note(`GET ${listPath} → ${list.status}${mine ? ' (found this RFQ)' : ''}`);
    if (mine) {
      approvalId = mine._id;
      break;
    }
  }
  const candidates = [
    ['PUT', `/quotation-approvals/rfqs/${rfqId}/decision`],
    ['PUT', `/quotation-approvals/rfqs/${rfqId}/approve`],
    ['PUT', `/quotation-approvals/${rfqId}/approve`],
    ...(approvalId ? [['PUT', `/quotation-approvals/${approvalId}/approve`]] : []),
    ['PUT', `/quotation-approvals/quotations/${quotationId}/approve`],
    ['POST', `/quotation-approvals/${rfqId}/decision`],
    ['PUT', `/quotation-approvals/${rfqId}`]
  ];
  for (const [method, path] of candidates) {
    const r = await api(method, path, hod, body);
    note(`${method} ${path} → ${r.status} ${r.data?.message || ''}`);
    if (r.status === 200 || r.status === 201) return true;
  }
  return false;
}

/**
 * A fresh requisition taken to an accepted quotation: raised, approved,
 * forwarded, accepted, quoted by three suppliers, selected, authorised and
 * accepted. Null, with the failing step logged, when it cannot get there.
 */
async function sourceAcceptedQuotation(label, quantity, runId) {
  console.log(`\n--- Sourcing: ${label} ---`);
  const description = `Payment basis check ${label} ${runId}`;
  const proc = await as(USERS.procurement);
  const endUser = await as(USERS.endUser);

  const pr = await api('POST', '/department/requisitions', endUser, {
    title: description,
    workOrder: 'WO-PB-CHECK',
    justification: 'Checks cash and credit on purchase orders',
    items: [{ description, category: 'ICT-HW', quantity, unit: 'Each', estimatedUnitPrice: 300 }]
  });
  const prId = pr.data?.data?._id;
  step(`[${label}] End user raises requisition`, pr.status === 201, pr.data?.message);
  if (!prId) return null;

  const submit = await api('PUT', `/department/requisitions/${prId}/submit`, endUser);
  step(`[${label}] End user submits requisition`, submit.status === 200, submit.data?.message);

  const hodApprove = await api('PUT', `/department/requisitions/${prId}/approve`, await as(USERS.hod), {
    comments: 'Approved for the payment basis check',
    budgetOverrideReason: BUDGET_OVERRIDE
  });
  step(`[${label}] Department head approves requisition`, hodApprove.status === 200, hodApprove.data?.message);

  const forward = await api('PUT', `/stores/purchase-requisitions/${prId}/forward`, await as(USERS.stores), {
    notes: 'No stock — forward to procurement'
  });
  step(`[${label}] Stores forwards to procurement`, forward.status === 200, forward.data?.message);

  const accept = await api('PUT', `/procurement/requisitions/${prId}/accept`, proc, { comments: 'Accepted for sourcing' });
  step(`[${label}] Procurement accepts requisition`, accept.status === 200, accept.data?.message);

  const active = await api('GET', '/procurement/suppliers?status=active&limit=50', proc);
  const supplierIds = SUPPLIER_EMAILS.map(
    (email) => (active.data?.data || []).find((s) => s.user?.email === email)?._id
  ).filter(Boolean);
  if (supplierIds.length < 3) {
    step(`[${label}] Three seeded suppliers are active`, false, `found ${supplierIds.length}`);
    return null;
  }

  const rfq = await api('POST', '/procurement/rfqs', proc, {
    title: description,
    purchaseRequisitionId: prId,
    supplierIds,
    submissionDeadline: new Date(Date.now() + 7 * 86400000).toISOString(),
    status: 'open',
    items: [{ description, quantity, unit: 'Each', categoryName: 'ICT Hardware' }]
  });
  const rfqId = rfq.data?.data?._id;
  step(`[${label}] Procurement publishes RFQ`, rfq.status === 201, rfq.data?.message);
  if (!rfqId) return null;

  const quotes = [];
  for (const [i, email] of SUPPLIER_EMAILS.entries()) {
    const unitPrice = 300 + i * 10;
    const q = await api('POST', '/supplier/quotations', await as(email), {
      rfqId,
      validityPeriod: 30,
      deliveryPeriod: 14,
      paymentTerms: 'Net 30',
      currency: 'USD',
      items: [{ description, quantity, unit: 'Each', unitPrice, totalPrice: unitPrice * quantity, vatIncluded: false }]
    });
    if (q.data?.data?._id) quotes.push({ id: q.data.data._id, email });
    else note(`${email} could not quote: ${q.status} ${q.data?.message || ''}`);
  }
  step(`[${label}] Suppliers submit quotations`, quotes.length === 3, `${quotes.length} of 3`);
  if (!quotes.length) return null;

  const close = await api('PUT', `/procurement/rfqs/${rfqId}/close`, proc);
  step(`[${label}] Procurement closes RFQ`, close.status === 200, close.data?.message);

  const winner = quotes[0];
  const select = await api('PUT', `/procurement/rfqs/${rfqId}/select-quotation`, proc, {
    quotationId: winner.id,
    justification: 'Lowest price, for the payment basis check'
  });
  step(`[${label}] Procurement selects quotation`, select.status === 200, select.data?.message);

  const authorize = () =>
    api('PUT', `/procurement/rfqs/${rfqId}/authorize-quotation`, tokens[USERS.procHead], {
      quotationId: winner.id,
      comments: 'Authorised for the payment basis check'
    });
  await as(USERS.procHead);
  let auth = await authorize();
  if (auth.status !== 200 && /department head|head of |\bHOD\b|not approved this selection/i.test(auth.data?.message || '')) {
    note(`Authorisation is waiting on the department head: ${auth.data?.message}`);
    if (await deptHodApprovesQuotation(rfqId, winner.id)) {
      step(`[${label}] Department head approves the selected quotation`, true);
      auth = await authorize();
    } else {
      step(
        `[${label}] Department head approves the selected quotation`,
        false,
        'no quotation-approval endpoint accepted the approval (that step may still be unfinished)'
      );
    }
  }
  step(`[${label}] Head of Procurement authorises quotation`, auth.status === 200, auth.data?.message);
  if (auth.status !== 200) return null;

  const acceptQ = await api('PUT', `/procurement/quotations/${winner.id}/accept`, proc, { comments: 'Accepted winner' });
  step(`[${label}] Procurement accepts quotation`, acceptQ.status === 200, acceptQ.data?.message);
  if (acceptQ.status !== 200) return null;

  return { quotationId: winner.id, supplierEmail: winner.email };
}

/** Whether a list response holds the order. */
const listed = (res, id) => (res.data?.data || []).some((o) => String(o._id) === String(id));

/** The payment basis changes recorded against an order, newest first. */
async function basisAuditEntries(poNumber) {
  const admin = await as(USERS.admin);
  const res = await api('GET', `/admin/audit-logs?entity=PurchaseOrder&search=${encodeURIComponent(poNumber)}&limit=50`, admin);
  return (res.data?.data || []).filter((e) => /payment basis/i.test(e.description || ''));
}

async function main() {
  console.log('\n=== Payment basis on purchase orders — live check ===');
  console.log(`Target: ${BASE}${SBU ? `  unit: ${SBU}` : ''}\n`);

  if (!(await waitForApi())) {
    console.error('API not reachable.');
    process.exit(1);
  }
  step('API health check', true);

  const runId = Date.now();
  const today = zwToday();
  const proc = await as(USERS.procurement);
  const finance = await as(USERS.finance);

  const credit = await sourceAcceptedQuotation('credit order', 2, runId);
  if (!credit) {
    console.log('\nNo purchase order could be created: sourcing did not reach an accepted quotation.');
    return summary();
  }

  // ─── The order form's rules ───
  console.log('\n--- Order form: cash or credit ---');
  const base = {
    quotationId: credit.quotationId,
    expectedDeliveryDate: addDays(today, 14),
    notes: 'Payment basis check'
  };
  const refusals = [
    ['credit without days', { paymentBasis: 'credit' }, 'creditDays'],
    ['credit for 0 days', { paymentBasis: 'credit', creditDays: 0 }, 'creditDays'],
    ['credit for 366 days', { paymentBasis: 'credit', creditDays: 366 }, 'creditDays'],
    ['credit for 30.5 days', { paymentBasis: 'credit', creditDays: 30.5 }, 'creditDays'],
    ['an unknown basis', { paymentBasis: 'barter' }, 'paymentBasis']
  ];
  for (const [what, extra, field] of refusals) {
    const r = await api('POST', '/procurement/purchase-orders', proc, { ...base, ...extra });
    step(`Order with ${what} is refused`, r.status === 400 && r.data?.errors?.[field], `${r.status} ${r.data?.errors?.[field] || r.data?.message || ''}`);
  }

  const created = await api('POST', '/procurement/purchase-orders', proc, { ...base, paymentBasis: 'credit', creditDays: 30 });
  const po = created.data?.data;
  step(
    'Order created on credit for 30 days',
    created.status === 201 && po?.paymentBasis === 'credit' && po?.creditDays === 30,
    `${created.status} ${po?.poNumber || created.data?.message || ''}`
  );
  if (!po?._id) return summary();
  const poId = po._id;
  const poNumber = po.poNumber;

  const read1 = await api('GET', `/procurement/purchase-orders/${poId}`, proc);
  step(
    'Order read shows credit, 30 days and nothing due yet',
    read1.data?.data?.paymentBasis === 'credit' && read1.data?.data?.creditDays === 30 && read1.data?.data?.creditPaymentDue === null,
    JSON.stringify({ basis: read1.data?.data?.paymentBasis, days: read1.data?.data?.creditDays, due: read1.data?.data?.creditPaymentDue })
  );

  const q = `search=${encodeURIComponent(poNumber)}`;
  const onCredit = await api('GET', `/procurement/purchase-orders?payment=credit&${q}`, proc);
  const row = (onCredit.data?.data || []).find((o) => String(o._id) === String(poId));
  step('Procurement list filter "on credit" finds it, with the basis on the row', row?.paymentBasis === 'credit' && row?.creditDays === 30);
  const asCash = await api('GET', `/procurement/purchase-orders?payment=cash&${q}`, proc);
  step('Procurement list filter "cash" leaves it out', asCash.status === 200 && !listed(asCash, poId));
  const unpaid0 = await api('GET', `/finance/purchase-orders?payment=credit_unpaid&${q}`, finance);
  step('Finance filter "delivered on credit, not fully paid" leaves it out before delivery', unpaid0.status === 200 && !listed(unpaid0, poId));

  // ─── Approval, and changing the basis once approval has started ───
  console.log('\n--- Approval and the payment basis action ---');
  const submit = await api('PUT', `/procurement/purchase-orders/${poId}/submit`, proc);
  step('Procurement submits the order', submit.status === 200, submit.data?.message);
  const hop = await api('PUT', `/department/purchase-orders/${poId}/proc-approve`, await as(USERS.procHead), {
    comments: 'Approved for the payment basis check'
  });
  step('Head of Procurement approves the order', hop.status === 200, hop.data?.message);

  const queue = await api('GET', '/finance/pending-approvals?limit=100', finance);
  const queued = (queue.data?.data || []).find((o) => String(o._id) === String(poId));
  step('Finance approval queue carries the basis for the review screen', queued?.paymentBasis === 'credit' && queued?.creditDays === 30);

  const badChange = await api('PUT', `/procurement/purchase-orders/${poId}/payment-basis`, proc, { paymentBasis: 'credit' });
  step('Changing to credit without days is refused', badChange.status === 400 && badChange.data?.errors?.creditDays, `${badChange.status} ${badChange.data?.message || ''}`);

  const toCash = await api('PUT', `/procurement/purchase-orders/${poId}/payment-basis`, proc, { paymentBasis: 'cash', creditDays: 30 });
  step(
    'Procurement changes the basis to cash mid-approval (days dropped)',
    toCash.status === 200 && toCash.data?.data?.paymentBasis === 'cash' && toCash.data?.data?.creditDays === null,
    `${toCash.status} ${toCash.data?.message || ''}`
  );
  const afterCash = await api('GET', `/procurement/purchase-orders/${poId}`, proc);
  step(
    'Approvals already given stand',
    afterCash.data?.data?.procHodApproved === true && afterCash.data?.data?.status === 'pending_finance',
    `status=${afterCash.data?.data?.status} procHodApproved=${afterCash.data?.data?.procHodApproved}`
  );
  let audit = await basisAuditEntries(poNumber);
  const cashEntry = audit.find((e) => e.newData?.paymentBasis === 'cash');
  step(
    'Audit entry records old and new values, and that approval had started',
    cashEntry?.previousData?.paymentBasis === 'credit' &&
      cashEntry?.previousData?.creditDays === 30 &&
      cashEntry?.newData?.creditDays === null &&
      /after approval had started/.test(cashEntry?.description || ''),
    cashEntry?.description || 'no entry found'
  );

  const backToCredit = await api('PUT', `/procurement/purchase-orders/${poId}/payment-basis`, proc, { paymentBasis: 'credit', creditDays: 30 });
  step('Procurement changes it back to credit, 30 days', backToCredit.status === 200 && backToCredit.data?.data?.creditDays === 30, backToCredit.data?.message);
  audit = await basisAuditEntries(poNumber);
  step('Second audit entry recorded', audit.some((e) => e.previousData?.paymentBasis === 'cash' && e.newData?.paymentBasis === 'credit'), `${audit.length} entries`);

  const finApprove = await api('PUT', `/finance/purchase-orders/${poId}/approve`, finance, { comments: 'Approved for the payment basis check' });
  step('Finance approves the order', finApprove.status === 200, finApprove.data?.message);
  const afterFinance = await api('GET', `/procurement/purchase-orders/${poId}`, proc);
  if (afterFinance.data?.data?.status === 'pending_coo') {
    const coo = await api('PUT', `/coo/purchase-orders/${poId}/approve`, await as(USERS.coo), { comments: 'Approved for the payment basis check' });
    step('COO approves the order', coo.status === 200, coo.data?.message);
  }

  // ─── The order document and the supplier's view ───
  console.log('\n--- Order document and supplier view ---');
  const print = await request('GET', `/procurement/purchase-orders/${poId}/print`, proc, undefined, { raw: true });
  const printed = print.buffer ? pdfText(print.buffer) : '';
  step('Printed order says "Payment: credit, 30 days"', printed.includes('Payment: credit, 30 days'), `${print.status}, ${printed.length} characters of text`);

  const supplierToken = await as(credit.supplierEmail);
  const mine = await api('GET', '/supplier/purchase-orders?limit=50', supplierToken);
  const supplierRow = (mine.data?.data || []).find((o) => String(o._id) === String(poId));
  step("Supplier's own list shows credit, 30 days", supplierRow?.paymentBasis === 'credit' && supplierRow?.creditDays === 30);
  const supplierPrint = await request('GET', `/supplier/purchase-orders/${poId}/print`, supplierToken, undefined, { raw: true });
  step("Supplier's copy of the document carries the line", supplierPrint.buffer ? pdfText(supplierPrint.buffer).includes('Payment: credit, 30 days') : false, String(supplierPrint.status));

  const ack = await api('PUT', `/supplier/purchase-orders/${poId}/acknowledge`, supplierToken, {
    deliveryNoteNumber: `PB-DN-${runId}`,
    expectedDeliveryDate: addDays(today, 7)
  });
  step('Supplier acknowledges the order', ack.status === 200, ack.data?.message);
  const lateChange = await api('PUT', `/procurement/purchase-orders/${poId}/payment-basis`, proc, { paymentBasis: 'cash' });
  step('Changing the basis after acknowledgement is refused', lateChange.status === 400, `${lateChange.status} ${lateChange.data?.message || ''}`);

  // ─── Receipt, invoice, payment ───
  console.log('\n--- Receipt, due date and payment ---');
  const stores = await as(USERS.stores);
  const items = (await api('GET', `/procurement/purchase-orders/${poId}`, proc)).data?.data?.items || [];
  const receive = async (n, quantity, deliveryDate) => {
    const r = await api('POST', '/stores/deliveries', stores, {
      purchaseOrderId: poId,
      deliveryNoteNumber: `PB-GRV-${runId}-${n}`,
      deliveryDate,
      items: items.map((item) => ({ poItem: item._id, quantityReceived: quantity, quantityRejected: 0, condition: 'good' }))
    });
    if (r.status === 201 && r.data?.data?.status !== 'accepted' && r.data?.data?._id) {
      await api('PUT', `/stores/deliveries/${r.data.data._id}/accept`, stores, { status: 'accepted', notes: 'Accepted — payment basis check' });
    }
    return r;
  };

  // Backdated deliveries and invoice, so the due dates are already past.
  const firstDelivery = addDays(today, -45);
  const lastDelivery = addDays(today, -40);
  const invoiceDate = addDays(today, -35);

  const r1 = await receive(1, 1, firstDelivery);
  step('Stores receives part of the order', r1.status === 201, r1.data?.message);
  const part = await api('GET', `/finance/purchase-orders/${poId}`, finance);
  step(
    'Part-received with nothing invoiced: no due date yet',
    part.data?.data?.status === 'partially_received' && part.data?.data?.creditPaymentDue === null,
    `status=${part.data?.data?.status}`
  );
  const unpaid1 = await api('GET', `/finance/purchase-orders?payment=credit_unpaid&${q}`, finance);
  step('Finance filter "delivered on credit, not fully paid" finds it once goods arrive', listed(unpaid1, poId));

  const r2 = await receive(2, 1, lastDelivery);
  step('Stores receives the rest', r2.status === 201, r2.data?.message);
  const full = await api('GET', `/finance/purchase-orders/${poId}`, finance);
  const dueGoods = full.data?.data?.creditPaymentDue;
  step(
    'Fully received, not invoiced: due 30 days after the last delivery, and overdue',
    full.data?.data?.status === 'completed' &&
      dueGoods?.countedFrom === 'goods_received' &&
      dueGoods?.fromDate === lastDelivery &&
      dueGoods?.dueDate === addDays(lastDelivery, 30) &&
      dueGoods?.overdue === true &&
      dueGoods?.daysOverdue === 10,
    JSON.stringify(dueGoods)
  );

  const vat = full.data?.data?.vatAmount || 0;
  const invoice = await api('POST', '/supplier/invoices', supplierToken, {
    purchaseOrderId: poId,
    vendorInvoiceNumber: `PB-CHECK-${runId}`,
    invoiceDate,
    items: items.map((item, idx) => ({
      description: item.description,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      totalPrice: item.totalPrice,
      poItemIndex: idx
    })),
    vatAmount: vat
  });
  const invoiceId = invoice.data?.data?._id;
  step('Supplier invoices the order (dated 35 days ago)', invoice.status === 201, invoice.data?.message);

  const invoiced = await api('GET', `/finance/purchase-orders/${poId}`, finance);
  const dueInvoice = invoiced.data?.data?.creditPaymentDue;
  step(
    'Invoiced: due 30 days after the invoice date, overdue by 5 days',
    dueInvoice?.countedFrom === 'invoice' &&
      dueInvoice?.fromDate === invoiceDate &&
      dueInvoice?.dueDate === addDays(invoiceDate, 30) &&
      dueInvoice?.daysOverdue === 5 &&
      dueInvoice?.invoiceNumber === invoice.data?.data?.invoiceNumber,
    JSON.stringify(dueInvoice)
  );
  const financeRow = (await api('GET', `/finance/purchase-orders?payment=credit&${q}`, finance)).data?.data?.find(
    (o) => String(o._id) === String(poId)
  );
  step('Finance order list row carries the due date', financeRow?.creditPaymentDue?.dueDate === addDays(invoiceDate, 30));

  const invList = await api('GET', `/finance/invoices?purchaseOrderId=${poId}`, finance);
  const invRow = (invList.data?.data || []).find((i) => String(i._id) === String(invoiceId));
  step(
    'Invoice list carries the order terms and invoice date for the due date',
    invRow?.purchaseOrder?.paymentBasis === 'credit' && invRow?.purchaseOrder?.creditDays === 30 && Boolean(invRow?.invoiceDate)
  );
  const invDetail = await api('GET', `/finance/invoices/${invoiceId}`, finance);
  step('Invoice page carries the order terms', invDetail.data?.data?.invoice?.purchaseOrder?.paymentBasis === 'credit');

  const approveInv = await api('PUT', `/finance/invoices/${invoiceId}/approve`, finance, {
    comments: 'Approved for the payment basis check',
    ...(invoice.data?.data?.status === 'variance' ? { forceApprove: 'Payment basis check: variance accepted' } : {})
  });
  step('Finance approves the invoice', approveInv.status === 200, approveInv.data?.message);
  const unpaid2 = await api('GET', `/finance/purchase-orders?payment=credit_unpaid&${q}`, finance);
  step('Still "delivered on credit, not fully paid" before payment', listed(unpaid2, poId));

  const payment = await api('POST', '/finance/payments', finance, {
    invoiceIds: [invoiceId],
    paymentDate: new Date().toISOString(),
    paymentMethod: 'bank_transfer',
    reference: `PB-PAY-${runId}`,
    complete: true
  });
  step('Finance pays the invoice', payment.status === 201, payment.data?.message);
  const payments = await api('GET', '/finance/payments?limit=50', finance);
  const payRow = (payments.data?.data || []).find((p) => String(p._id) === String(payment.data?.data?._id));
  step(
    'Payments list carries the invoice date and order terms',
    payRow?.invoices?.[0]?.purchaseOrder?.paymentBasis === 'credit' && Boolean(payRow?.invoices?.[0]?.invoiceDate)
  );

  const unpaid3 = await api('GET', `/finance/purchase-orders?payment=credit_unpaid&${q}`, finance);
  step('Paid: it leaves the "delivered on credit, not fully paid" filter', unpaid3.status === 200 && !listed(unpaid3, poId));
  const paid = await api('GET', `/finance/purchase-orders/${poId}`, finance);
  step('Paid: nothing is due', paid.data?.data?.creditPaymentDue === null, `totalPaid=${paid.data?.data?.totalPaid} total=${paid.data?.data?.totalAmount}`);
  const stillCredit = await api('GET', `/finance/purchase-orders?payment=credit&${q}`, finance);
  step('It is still listed as on credit', listed(stillCredit, poId));

  // ─── An order with no basis ───
  const plain = await sourceAcceptedQuotation('no basis', 1, runId);
  if (plain) {
    console.log('\n--- Order with no basis ---');
    const plainPo = await api('POST', '/procurement/purchase-orders', proc, {
      quotationId: plain.quotationId,
      expectedDeliveryDate: addDays(today, 14),
      notes: 'Payment basis check: no basis',
      paymentBasis: '',
      creditDays: ''
    });
    const plainId = plainPo.data?.data?._id;
    const plainNumber = plainPo.data?.data?.poNumber;
    step(
      'Order with no basis is accepted and stored without one',
      plainPo.status === 201 && plainPo.data?.data?.paymentBasis === undefined && plainPo.data?.data?.creditDays === undefined,
      `${plainPo.status} ${plainNumber || plainPo.data?.message || ''}`
    );
    if (plainId) {
      const pq = `search=${encodeURIComponent(plainNumber)}`;
      const notStated = await api('GET', `/procurement/purchase-orders?payment=not_stated&${pq}`, proc);
      step('Filter "not stated" finds it', listed(notStated, plainId));
      const notCredit = await api('GET', `/procurement/purchase-orders?payment=credit&${pq}`, proc);
      step('Filter "on credit" leaves it out', notCredit.status === 200 && !listed(notCredit, plainId));
      const setCash = await api('PUT', `/procurement/purchase-orders/${plainId}/payment-basis`, proc, { paymentBasis: 'cash' });
      step('A draft can be given a basis afterwards (cash)', setCash.status === 200 && setCash.data?.data?.paymentBasis === 'cash', setCash.data?.message);
      const draftAudit = (await basisAuditEntries(plainNumber)).find((e) => e.newData?.paymentBasis === 'cash');
      step(
        'Its audit entry records "Not stated" to cash',
        draftAudit?.previousData?.paymentBasis === null && !/after approval had started/.test(draftAudit?.description || ''),
        draftAudit?.description || 'no entry'
      );
      const clear = await api('PUT', `/procurement/purchase-orders/${plainId}/payment-basis`, proc, { paymentBasis: '' });
      const cleared = await api('GET', `/procurement/purchase-orders/${plainId}`, proc);
      step('The basis can be cleared back to not stated', clear.status === 200 && cleared.data?.data?.paymentBasis === undefined, clear.data?.message);

      // Tidy up: the test order is not wanted.
      const cancel = await api('PUT', `/procurement/purchase-orders/${plainId}/cancel`, proc, {
        reasonCode: 'no_longer_required',
        comments: 'Payment basis check: test order not needed'
      });
      note(`Cancelled the no-basis test order ${plainNumber}: ${cancel.status} ${cancel.data?.message || ''}`);
      if (cancel.status === 200) {
        const onCancelled = await api('PUT', `/procurement/purchase-orders/${plainId}/payment-basis`, proc, { paymentBasis: 'cash' });
        step('Changing the basis on a cancelled order is refused', onCancelled.status === 400, onCancelled.data?.message);
      }
    }
  }

  summary(poNumber);
}

function summary(poNumber) {
  console.log('\n=== Payment basis check — summary ===');
  if (poNumber) console.log(`Credit order: ${poNumber}`);
  console.log(`PASS: ${log.pass}  FAIL: ${log.fail}`);
  if (log.fail > 0) {
    console.log('\nFailed steps:');
    log.steps.filter((s) => !s.ok).forEach((s) => console.log(`  - ${s.name}: ${s.detail}`));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('\nCheck crashed:', err.message);
  process.exit(1);
});
