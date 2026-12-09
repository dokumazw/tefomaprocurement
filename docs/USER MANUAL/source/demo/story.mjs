// Development only. Drives the real API as Acme Industrial's (fictional) people, so the
// demo unit has work at every stage of the cycle for the manual and deck screenshots.
// Adapted from api/src/scripts/seed-demo-workflow.mjs and e2e-localhost.mjs.
//
//   node story.mjs            (API at http://localhost:3001)
const SBU = 'ACME';
const API = 'http://localhost:3001/api';
const PASSWORD = 'Test@1234';
const YEAR = new Date().getFullYear();

const PEOPLE = {
  admin: 'ruvimbo.marufu', buyer: 'brian.mutasa', prochead: 'pamela.sibanda',
  icthead: 'ian.ngwenya', opshead: 'olivia.dube', mnthead: 'kuda.mapfumo',
  finance: 'farai.mhlanga', coo: 'chipo.banda', stores: 'simba.ndlovu',
  ict: 'rudo.moyo', ops: 'tendai.chikore'
};
const who = (key) => `${PEOPLE[key] || key}@acme.test`;

// Three computer suppliers with different prices and lead times, so the ranking has a
// trade-off to show: Delta Byte is cheapest but slowest, Matopos dearest but fastest.
const BIDDERS = [
  { slug: 'techzone', match: 'TechZone', factor: 1.0, deliveryPeriod: 14, terms: 'Net 30' },
  { slug: 'deltabyte', match: 'Delta Byte', factor: 0.97, deliveryPeriod: 21, terms: 'Net 30' },
  { slug: 'matopos', match: 'Matopos', factor: 1.06, deliveryPeriod: 7, terms: '50% deposit, balance on delivery' }
];

const BUDGETS = { ICT: 85000, Operations: 120000, Maintenance: 64000, SHEQ: 30000, Procurement: 18000, Finance: 22000, Stores: 26000 };

let made = 0;
const note = (what, ok, detail = '') => {
  if (ok) made += 1;
  console.log(`  ${ok ? '+' : '!'} ${what}${detail ? ' — ' + detail : ''}`);
};

async function call(method, path, token, body) {
  const headers = { Accept: 'application/json', 'X-Sbu-Code': SBU };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { status: res.status, data, ok: res.ok };
}

const tokens = new Map();
async function login(key) {
  if (tokens.has(key)) return tokens.get(key);
  const email = who(key);
  const l = await call('POST', '/auth/login', null, { email, password: PASSWORD });
  const otp = l.data?.debugOtp;
  if (!otp) throw new Error(`${email}: no verification code returned (${l.data?.message || l.status})`);
  const v = await call('POST', '/auth/verify-otp', null, { email, otp: String(otp) });
  const t = v.data?.token;
  if (!t) throw new Error(`${email}: sign-in failed (${v.data?.message || v.status})`);
  tokens.set(key, t);
  return t;
}

async function setBudgets() {
  const admin = await login('admin');
  const finance = await login('finance');
  const depts = (await call('GET', '/admin/departments?limit=50', admin)).data;
  const list = depts?.data?.departments || depts?.data || [];
  for (const d of list) {
    const amount = BUDGETS[d.name];
    if (!amount) continue;
    const r = await call('PUT', '/finance/budgets', finance, { departmentId: d._id, fiscalYear: YEAR, allocatedAmount: amount, notes: `${YEAR} operating budget` });
    note(`Budget ${d.name} USD ${amount.toLocaleString()}`, r.ok, r.ok ? '' : r.data?.message);
  }
}

let woSeq = 140;
async function requisition(sc) {
  const { title, qty, price, unit = 'Each', cat = 'ICT-HW', requester = 'ict', head = 'icthead', why, stopAt } = sc;
  const end = await login(requester);
  const created = await call('POST', '/department/requisitions', end, {
    title,
    workOrder: `WO-${YEAR}-${String(woSeq++).padStart(4, '0')}`,
    justification: why,
    priority: sc.priority || 'medium',
    items: [{ description: sc.item || title, category: cat, quantity: qty, unit, estimatedUnitPrice: price, specifications: sc.spec }]
  });
  const id = created.data?.data?._id;
  if (!id) { note(title, false, created.data?.message || `HTTP ${created.status}`); return null; }
  if (stopAt === 'draft') { note(`${title} — draft`, true); return id; }

  await call('PUT', `/department/requisitions/${id}/submit`, end);
  if (stopAt === 'awaiting-hod') { note(`${title} — awaiting ${head}`, true); return id; }

  const hod = await login(head);
  const ap = await call('PUT', `/department/requisitions/${id}/approve`, hod, { comments: 'Approved. Within this year\'s budget.' });
  if (!ap.ok) note(`${title} — head approval`, false, ap.data?.message);
  if (stopAt === 'awaiting-stores') { note(`${title} — awaiting stores`, true); return id; }

  const stores = await login('stores');
  await call('PUT', `/stores/purchase-requisitions/${id}/forward`, stores, { notes: 'Not held in stock. Forwarded to Procurement.' });
  if (stopAt === 'awaiting-procurement') { note(`${title} — awaiting procurement`, true); return id; }

  const buyer = await login('buyer');
  const acc = await call('PUT', `/procurement/requisitions/${id}/accept`, buyer, { comments: 'Accepted for sourcing.' });
  if (!acc.ok) note(`${title} — accept`, false, acc.data?.message);
  return id;
}

let evaluated = false;
async function sourcing(prId, sc) {
  const { title, qty, price, unit = 'Each', stopAt } = sc;
  const buyer = await login('buyer');
  const all = (await call('GET', '/procurement/suppliers?status=active&limit=50', buyer)).data?.data || [];
  const chosen = BIDDERS.map((b) => ({ ...b, rec: all.find((x) => (x.companyName || '').includes(b.match)) })).filter((b) => b.rec);
  if (chosen.length < 3) { note(`${title} — RFQ`, false, `only ${chosen.length} bidders found`); return; }

  const rfq = await call('POST', '/procurement/rfqs', buyer, {
    title, purchaseRequisitionId: prId, supplierIds: chosen.map((b) => b.rec._id),
    description: sc.rfqText || `Supply and delivery of ${qty} x ${sc.item || title} to Acme Industrial, Main Yard & Stores, Harare.`,
    submissionDeadline: new Date(Date.now() + 10 * 86400000).toISOString(), status: 'open',
    items: [{ description: sc.item || title, quantity: qty, unit, categoryName: 'ICT Hardware', specifications: sc.spec }]
  });
  const rfqId = rfq.data?.data?._id;
  if (!rfqId) { note(`${title} — RFQ`, false, rfq.data?.message || `HTTP ${rfq.status}`); return; }
  if (stopAt === 'rfq-open') { note(`${title} — RFQ open`, true); return; }

  const quotes = [];
  for (const b of chosen) {
    const st = await login(b.slug);
    const unitPrice = Math.round(price * b.factor * 100) / 100;
    const q = await call('POST', '/supplier/quotations', st, {
      rfqId, validityPeriod: 30, deliveryPeriod: b.deliveryPeriod, paymentTerms: b.terms, currency: 'USD',
      notes: b.deliveryPeriod <= 7 ? 'Stock available in Harare for immediate delivery.' : 'Price includes delivery to site and a one-year warranty.',
      items: [{ description: sc.item || title, quantity: qty, unit, unitPrice, totalPrice: Math.round(unitPrice * qty * 100) / 100, vatIncluded: false }]
    });
    if (q.data?.data?._id) quotes.push({ id: q.data.data._id, price: unitPrice, slug: b.slug, supplierId: b.rec._id, company: b.rec.companyName });
    else note(`${title} — quote from ${b.slug}`, false, q.data?.message || `HTTP ${q.status}`);
  }
  await call('PUT', `/procurement/rfqs/${rfqId}/close`, buyer, { comments: 'Deadline reached; three quotations received.' });
  if (stopAt === 'awaiting-award') { note(`${title} — ${quotes.length} quotes, awaiting award`, true); return; }

  const winner = [...quotes].sort((a, b) => a.price - b.price)[0];
  const sel = await call('PUT', `/procurement/rfqs/${rfqId}/select-quotation`, buyer, {
    quotationId: winner.id,
    justification: 'Lowest compliant price, a one-year warranty and delivery within three weeks, which meets the date needed.'
  });
  if (!sel.ok) { note(`${title} — select`, false, sel.data?.message); return; }
  if (stopAt === 'awaiting-authorisation') { note(`${title} — selected, awaiting Head of Procurement`, true); return; }
  const prochead = await login('prochead');
  const auth = await call('PUT', `/procurement/rfqs/${rfqId}/authorize-quotation`, prochead, { quotationId: winner.id, comments: 'Authorised.' });
  if (!auth.ok) { note(`${title} — authorise`, false, auth.data?.message); return; }
  const acc = await call('PUT', `/procurement/quotations/${winner.id}/accept`, buyer, { comments: 'Accepted.' });
  if (!acc.ok) { note(`${title} — accept quote`, false, acc.data?.message); return; }
  await fromOrder(winner, sc);
}

/** From an accepted quotation onwards: order, approvals, delivery, invoice, payment. */
async function fromOrder(winner, sc) {
  const { title, stopAt } = sc;
  const buyer = await login('buyer');
  const prochead = await login('prochead');
  const po = await call('POST', '/procurement/purchase-orders', buyer, {
    quotationId: winner.id,
    expectedDeliveryDate: new Date(Date.now() + 21 * 86400000).toISOString(),
    deliveryAddress: { street: '14 Example Road, Southerton', city: 'Harare', province: 'Harare', postalCode: '0000' },
    notes: 'Deliver to the Main Yard stores between 08:00 and 16:00, Monday to Friday. Quote the PO number on the delivery note and invoice.'
  });
  const poId = po.data?.data?._id;
  const poNo = po.data?.data?.poNumber;
  if (!poId) { note(`${title} — PO`, false, po.data?.message); return; }
  await call('PUT', `/procurement/purchase-orders/${poId}/submit`, buyer, { comments: 'Submitted for approval.' });
  if (stopAt === 'awaiting-hop-po') { note(`${title} — ${poNo} awaiting Head of Procurement`, true); return; }
  await call('PUT', `/department/purchase-orders/${poId}/proc-approve`, prochead, { comments: 'Approved.' });
  if (stopAt === 'awaiting-finance') { note(`${title} — ${poNo} awaiting Finance`, true); return; }

  const finance = await login('finance');
  await call('PUT', `/finance/purchase-orders/${poId}/approve`, finance, { comments: 'Funds available. Approved.' });
  if (stopAt === 'awaiting-coo') { note(`${title} — ${poNo} awaiting COO`, true); return; }
  const coo = await login('coo');
  await call('PUT', `/coo/purchase-orders/${poId}/approve`, coo, { comments: 'Approved.' }); // refused when not needed

  const sup = await login(winner.slug);
  const dn = `DN-${String(4100 + made).padStart(5, '0')}`;
  await call('PUT', `/supplier/purchase-orders/${poId}/acknowledge`, sup, {
    deliveryNoteNumber: dn, expectedDeliveryDate: new Date(Date.now() + 5 * 86400000).toISOString()
  });
  if (stopAt === 'with-supplier') { note(`${title} — ${poNo} with ${winner.company}`, true); return; }

  const stores = await login('stores');
  const detail = (await call('GET', `/procurement/purchase-orders/${poId}`, buyer)).data?.data;
  const items = detail?.items || [];
  const rec = await call('POST', '/stores/deliveries', stores, {
    purchaseOrderId: poId, deliveryNoteNumber: dn, deliveryDate: new Date().toISOString(),
    deliveredBy: { name: 'Tapiwa Gumbo', idNumber: '63-1234567-F-42', vehicleRegistration: 'AEZ 4521', contactNumber: '+263 77 123 4567' },
    items: items.map((it) => ({ poItem: it._id, quantityReceived: it.quantity, quantityRejected: 0, condition: 'good' }))
  });
  const delId = rec.data?.data?._id;
  if (!delId) { note(`${title} — GRV`, false, rec.data?.message); return; }
  if (rec.data?.data?.status !== 'accepted') {
    await call('PUT', `/stores/deliveries/${delId}/accept`, stores, { status: 'accepted', notes: 'All items checked against the delivery note. Good condition.' });
  }
  if (stopAt === 'received') { note(`${title} — ${poNo} received`, true); return; }

  const inv = await call('POST', '/supplier/invoices', sup, {
    purchaseOrderId: poId, vendorInvoiceNumber: `INV-${winner.slug.slice(0, 3).toUpperCase()}-${String(2210 + made)}`,
    invoiceDate: new Date().toISOString(),
    items: items.map((it, i) => ({ description: it.description, quantity: it.quantity, unitPrice: it.unitPrice, totalPrice: it.totalPrice, poItemIndex: i })),
    vatAmount: detail?.vatAmount || 0
  });
  const invId = inv.data?.data?._id;
  if (!invId) { note(`${title} — invoice`, false, inv.data?.message); return; }
  if (stopAt === 'invoiced') { note(`${title} — ${poNo} invoiced, awaiting Finance`, true); return; }

  const ai = await call('PUT', `/finance/invoices/${invId}/approve`, finance, { comments: 'Matches the order and the GRV. Approved for payment.', forceApprove: inv.data?.data?.status === 'variance' });
  if (!ai.ok) { note(`${title} — invoice approval`, false, ai.data?.message); return; }
  const pay = await call('POST', '/finance/payments', finance, {
    invoiceIds: [invId], paymentDate: new Date().toISOString(), paymentMethod: 'bank_transfer', reference: `EFT-${YEAR}-${String(8800 + made)}`, complete: true
  });
  if (!pay.ok) { note(`${title} — payment`, false, pay.data?.message); return; }
  note(`${title} — ${poNo} paid`, true);

  if (!evaluated) {
    const ev = await call('POST', `/procurement/suppliers/${winner.supplierId}/evaluations`, buyer, {
      evaluationType: 'initial', recommendation: 'approve',
      scores: { creditTerms: 4, contractualAgreements: 5, marketReputation: 4, pricing: 5, deliveryEfficiency: 3, easeInDealings: 4, consistentQuality: 4,
        otherNotes: 'Good prices and quality. Delivery took the full three weeks quoted.' }
    });
    note(`Evaluation of ${winner.company}`, ev.ok, ev.ok ? `score ${ev.data?.data?.overallScore}` : ev.data?.message);
    evaluated = true;
  }
}

const SCENARIOS = [
  // Carried through the whole cycle first, so the newest work sits at the top of each list.
  { title: 'Laptops for the finance team', item: 'Business laptop, 14 inch, 16GB RAM, 512GB SSD', qty: 4, price: 960,
    why: 'Replace four finance laptops that are over five years old and can no longer run the accounting system.', source: 'paid' },
  { title: 'Barcode scanners for the main stores', item: 'Handheld barcode scanner, wireless', qty: 6, price: 210,
    why: 'Speed up receiving and stock counts at the Main Yard stores.', source: 'invoiced' },
  { title: 'UPS units for the server room', item: 'UPS, 3kVA, rack mount', qty: 4, price: 380,
    why: 'Protect the servers from the daily power cuts.', source: 'with-supplier', priority: 'high' },
  { title: 'Server and storage upgrade', item: 'Rack server, 2 x 16-core, 128GB RAM', qty: 6, price: 1450,
    why: 'The current servers are at capacity and out of warranty.', source: 'awaiting-coo' },
  { title: 'Rugged tablets for stock counts', item: 'Rugged tablet, 10 inch, IP65', qty: 8, price: 420,
    why: 'Stock counts are done on paper and keyed in later.', source: 'awaiting-finance' },
  { title: 'Desktop workstations for the drawing office', item: 'CAD workstation, 32GB RAM, 8GB graphics', qty: 8, price: 650,
    why: 'The drawing office needs machines that can run the design software.', source: 'awaiting-award' },
  { title: 'Network switches for the yard office', item: 'Network switch, 24 port, managed', qty: 3, price: 310,
    why: 'Connect the new yard office to the network.', source: 'rfq-open' },
  { title: 'Printer toner for Head Office', item: 'Toner cartridge, black, high yield', qty: 12, price: 95,
    why: 'Three months of toner for the Head Office printers.', stopAt: 'awaiting-procurement' },
  { title: 'Safety boots for the Norton factory floor', item: 'Safety boots, steel toe', qty: 20, price: 46, unit: 'Pair', cat: 'SEC-PROTECT',
    requester: 'ops', head: 'opshead', why: 'Issue to the new production shift starting next month.', stopAt: 'awaiting-stores' },
  { title: 'Monitors for the Operations control room', item: 'Monitor, 27 inch', qty: 6, price: 185,
    requester: 'ops', head: 'opshead', why: 'Second screens for the control room operators.', stopAt: 'awaiting-hod' },
  { title: 'Laptops for the new ICT technicians', item: 'Business laptop, 14 inch, 16GB RAM', qty: 2, price: 980,
    why: 'Two technicians join in January.', stopAt: 'draft' },
  // Work waiting on the Head of Procurement.
  { title: 'Docking stations for hot desks', item: 'USB-C docking station, dual monitor', qty: 10, price: 145,
    why: 'Shared desks at Head Office need one cable to connect a laptop.', source: 'awaiting-authorisation' },
  { title: 'Boardroom projector and screen', item: 'Projector, 4000 lumens, with 100 inch screen', qty: 1, price: 890,
    why: 'The boardroom projector failed and cannot be repaired.', source: 'awaiting-hop-po' }
];

console.log(`\nFilling ${SBU} with work at every stage, via ${API}\n`);
const buyerToken = await login('buyer');
const existingReqs = (await call('GET', '/procurement/requisitions?limit=200', buyerToken)).data?.data;
const reqTitles = new Set((existingReqs?.requisitions || existingReqs || []).map((r) => r.title));
const ownReqs = (await call('GET', '/department/requisitions?limit=200', await login('ict'))).data?.data;
for (const r of ownReqs?.requisitions || ownReqs || []) reqTitles.add(r.title);
const opsReqs = (await call('GET', '/department/requisitions?limit=200', await login('ops'))).data?.data;
for (const r of opsReqs?.requisitions || opsReqs || []) reqTitles.add(r.title);
if (reqTitles.size === 0) await setBudgets();

for (const sc of SCENARIOS) {
  if (reqTitles.has(sc.title)) {
    // Already created on an earlier run. Resume one that stopped at an accepted quote.
    const rfqs = (await call('GET', '/procurement/rfqs?limit=100', buyerToken)).data?.data;
    const rfq = (rfqs?.rfqs || rfqs || []).find((r) => r.title === sc.title);
    const pos = (await call('GET', '/procurement/purchase-orders?limit=100', buyerToken)).data?.data;
    const hasPo = (pos?.purchaseOrders || pos || []).some((p) => String(p.rfq?._id || p.rfq) === String(rfq?._id));
    if (rfq && sc.source && !hasPo) {
      const qs = (await call('GET', '/procurement/quotations?limit=200', buyerToken)).data?.data;
      const acceptedQ = (qs?.quotations || qs || []).find((q) => String(q.rfq?._id || q.rfq) === String(rfq._id) && q.status === 'accepted');
      if (acceptedQ) {
        const company = acceptedQ.supplier?.companyName || '';
        const bidder = BIDDERS.find((b) => company.includes(b.match));
        console.log(`  > resuming ${sc.title} from the order (${company})`);
        await fromOrder({ id: acceptedQ._id, slug: bidder.slug, supplierId: acceptedQ.supplier?._id, company }, { ...sc, stopAt: sc.source });
        continue;
      }
    }
    console.log(`  = ${sc.title} already exists`);
    continue;
  }
  const prId = await requisition({ ...sc, stopAt: sc.source ? 'accepted' : sc.stopAt });
  if (sc.source && prId) await sourcing(prId, { ...sc, stopAt: sc.source });
}
console.log(`\n${made} item(s) created.`);
