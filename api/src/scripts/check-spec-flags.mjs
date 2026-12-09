/**
 * Checks the "needs specification" flags against a running API, end to end.
 * Prerequisites: the API running, the unit seeded (`npm run seed:all -w api -- --sbu DOKUMA`)
 * and OTP_EXPOSE_IN_RESPONSE=true in api/.env, as for e2e-localhost.mjs.
 *
 * Run: node src/scripts/check-spec-flags.mjs http://localhost:3115 --sbu DOKUMA
 *
 * It raises its own requisition (with a unique title), and at the end cancels
 * it, which also cancels the draft RFQ it raised. When no head of a third
 * department exists it adds a throwaway one, and removes them at the end.
 * Nothing it did not create is changed.
 */
const args = process.argv.slice(2);
const sbuIndex = args.indexOf('--sbu');
const SBU = sbuIndex === -1 ? null : args[sbuIndex + 1];
const baseArg = args.find((a) => a.startsWith('http'));
const BASE = (baseArg || 'http://localhost:3001').replace(/\/$/, '');
const API = `${BASE}/api`;
const PASSWORD = 'Admin@123';
const BUDGET_OVERRIDE = 'Specification flag check on the dev unit';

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

async function login(email, password = PASSWORD) {
  const l = await api('POST', '/auth/login', null, { email, password });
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

async function waitForApi(maxMs = 60000) {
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

const flagsOf = async (token, prId) => (await api('GET', `/spec-flags/requisitions/${prId}`, token)).data?.data;
const idOf = (value) => String(value?._id ?? value ?? '');

/** A 1×1 PNG, small enough for any limit. */
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

async function notificationsAbout(token, prId, type) {
  const r = await api('GET', '/notifications?limit=100', token);
  return (r.data?.data || []).filter((n) => idOf(n.entityId) === prId && n.type === type);
}

async function main() {
  console.log(`\n=== Specification flags check ===`);
  console.log(`Target: ${BASE}${SBU ? ` (${SBU})` : ''}\n`);
  if (!(await waitForApi())) {
    console.error('API not reachable.');
    process.exit(1);
  }

  const runId = Date.now();
  const tokens = {
    requester: await login('james@fossilzim.com'),
    head: await login('mac@fossilzim.com'),
    stores: await login('alfred@fossilzim.com'),
    procurement: await login('macdonald@fossilzim.com'),
    procHead: await login('jb@fossilzim.com'),
    finance: await login('paul@fossilzim.com'),
    admin: await login('admin@fossilzim.com'),
    supplier: await login('ict.hw@techzone.co.zw')
  };

  // A department head outside ICT and Procurement, for the refusals.
  let otherHead = null;
  let createdHeadId = null;
  {
    const heads = await api('GET', '/admin/users?role=department_head&limit=100', tokens.admin);
    const found = (heads.data?.data || []).find((u) => {
      const code = String(u.department?.code || '').toUpperCase();
      return u.status === 'active' && u.department && !['ICT', 'PROC'].includes(code) && !/procurement/i.test(u.department?.name || '');
    });
    if (found) {
      try {
        otherHead = await login(found.email);
      } catch {
        otherHead = null;
      }
    }
    if (!otherHead) {
      const departments = await api('GET', '/admin/departments', tokens.admin);
      const finance = (departments.data?.data || []).find((d) => d.code === 'FIN');
      const email = `spec.check.head.${runId}@smoke.test`;
      const created = await api('POST', '/admin/users', tokens.admin, {
        email,
        password: PASSWORD,
        firstName: 'Spec',
        lastName: `Check ${runId}`,
        role: 'department_head',
        department: finance?._id
      });
      createdHeadId = created.data?.data?._id || created.data?.data?.id || null;
      if (created.status === 201) otherHead = await login(email);
    }
    step('Head of another department available', !!otherHead, createdHeadId ? 'created a throwaway one' : 'seeded');
  }

  // ─── The check on submission ───
  console.log('\n--- Submission check ---');
  const bareName = `Spec check bare item ${runId}`;
  const detailedName = `Spec check detailed item ${runId}`;
  const create = await api('POST', '/department/requisitions', tokens.requester, {
    title: `Spec flag check ${runId}`,
    justification: 'Checking the needs-specification flags',
    items: [
      { description: bareName, category: 'ICT-HW', quantity: 1, unit: 'Each', estimatedUnitPrice: 10 },
      {
        description: detailedName,
        category: 'ICT-HW',
        quantity: 2,
        unit: 'Each',
        estimatedUnitPrice: 5,
        specification: '16GB DDR4 3200MHz SODIMM'
      }
    ]
  });
  step('Requester creates a draft with one bare and one detailed line', create.status === 201, create.data?.message);
  const prId = idOf(create.data?.data?._id);
  const lines = create.data?.data?.items || [];
  const bareLine = idOf(lines.find((l) => l.description === bareName)?._id);
  const detailedLine = idOf(lines.find((l) => l.description === detailedName)?._id);
  if (!prId || !bareLine || !detailedLine) {
    console.log('\nCannot go on without the requisition.');
    process.exit(1);
  }

  const draftFlags = await flagsOf(tokens.requester, prId);
  step('A draft carries no flags', draftFlags?.flags?.length === 0, `flags=${draftFlags?.flags?.length}`);

  const submit = await api('PUT', `/department/requisitions/${prId}/submit`, tokens.requester);
  step('Requester submits it', submit.status === 200, submit.data?.message);

  let view = await flagsOf(tokens.requester, prId);
  const systemFlags = (view?.flags || []).filter((f) => f.source === 'system');
  step(
    'Exactly one system flag, on the bare line',
    systemFlags.length === 1 && systemFlags[0].lineId === bareLine && systemFlags[0].open,
    `system flags=${systemFlags.length}`
  );
  step('Its reason names the line', String(systemFlags[0]?.reason || '').includes(bareName), systemFlags[0]?.reason);
  step('The requester may supply detail', systemFlags[0]?.canSupply === true);
  const systemFlagId = systemFlags[0]?._id;

  const detail = await api('GET', `/department/requisitions/${prId}`, tokens.requester);
  step('The requisition is marked as needing specification', detail.data?.data?.specIncomplete === true);
  const history = detail.data?.data?.statusHistory || [];
  step('History records the check', history.some((h) => h.action === 'spec_flagged' && h.role === 'system'));

  const listed = await api('GET', '/department/requisitions?spec=incomplete&limit=100', tokens.requester);
  const row = (listed.data?.data || []).find((r) => idOf(r._id) === prId);
  step('Requester list filter "Needs specification" includes it', !!row && row.specIncomplete === true);
  const teamListed = await api('GET', '/department/requisitions?spec=incomplete&view=team&limit=100', tokens.head);
  step('Department head team list filter includes it', (teamListed.data?.data || []).some((r) => idOf(r._id) === prId));
  const raised = await notificationsAbout(tokens.requester, prId, 'spec_flag_raised');
  step('Requester was told (spec_flag_raised)', raised.length >= 1, `count=${raised.length}`);

  // ─── The requester supplies the detail ───
  console.log('\n--- Supplying detail ---');
  const notRequester = await api('PUT', `/spec-flags/requisitions/${prId}/${systemFlagId}/detail`, tokens.head, {
    specification: 'Not mine to add'
  });
  step('Someone other than the requester cannot supply detail', notRequester.status === 403, notRequester.data?.message);

  const empty = await api('PUT', `/spec-flags/requisitions/${prId}/${systemFlagId}/detail`, tokens.requester, {});
  step('Supplying nothing is refused with a field message', empty.status === 400 && !!empty.data?.errors?.specification, empty.data?.message);

  const supply = await api('PUT', `/spec-flags/requisitions/${prId}/${systemFlagId}/detail`, tokens.requester, {
    specification: 'Part no. ABC-123, 2 m length'
  });
  step('Requester supplies a specification', supply.status === 200, supply.data?.message);
  view = await flagsOf(tokens.requester, prId);
  const closedSystem = (view?.flags || []).find((f) => f._id === systemFlagId);
  step('The system flag is closed, with who and when', closedSystem && !closedSystem.open && !!closedSystem.resolvedAt && closedSystem.resolvedBy?.name, closedSystem?.resolution);
  const afterSupply = await api('GET', `/department/requisitions/${prId}`, tokens.requester);
  const bareAfter = (afterSupply.data?.data?.items || []).find((l) => idOf(l._id) === bareLine);
  step('The specification was added to the line', String(bareAfter?.specification || '').includes('ABC-123'));
  step('No longer marked as needing specification', afterSupply.data?.data?.specIncomplete === false);

  const again = await api('PUT', `/spec-flags/requisitions/${prId}/${systemFlagId}/detail`, tokens.requester, {
    specification: 'More'
  });
  step('A closed flag takes no more detail', again.status === 400, again.data?.message);

  // ─── People ask for more ───
  console.log('\n--- Asking for more detail ---');
  const headFlag = await api('POST', `/spec-flags/requisitions/${prId}`, tokens.head, {
    reason: 'Which office is it for? Say the delivery site.'
  });
  step('Department head asks about the whole request', headFlag.status === 201, headFlag.data?.message);
  const headFlagId = headFlag.data?.data?.flagId;

  const otherRefused = await api('POST', `/spec-flags/requisitions/${prId}`, otherHead, {
    reason: 'I should not be able to ask this'
  });
  step('Head of another department is refused', [403, 404].includes(otherRefused.status), `${otherRefused.status} ${otherRefused.data?.message}`);
  const otherRead = await api('GET', `/spec-flags/requisitions/${prId}`, otherHead);
  step('Head of another department cannot read its flags', [403, 404].includes(otherRead.status), String(otherRead.status));

  const supplierRefused = await api('POST', `/spec-flags/requisitions/${prId}`, tokens.supplier, {
    reason: 'A supplier should not be able to ask here'
  });
  step('A supplier is refused', supplierRefused.status === 403, supplierRefused.data?.message);
  const supplierList = await api('GET', '/spec-flags', tokens.supplier);
  step('A supplier cannot list flags', supplierList.status === 403, String(supplierList.status));
  const financeRaise = await api('POST', `/spec-flags/requisitions/${prId}`, tokens.finance, { reason: 'Finance asking' });
  step('Finance (read only here) cannot ask', financeRaise.status === 403, financeRaise.data?.message);
  const badLine = await api('POST', `/spec-flags/requisitions/${prId}`, tokens.head, {
    reason: 'Wrong line',
    lineId: '0123456789abcdef01234567'
  });
  step('A line not on the requisition is refused', badLine.status === 400 && !!badLine.data?.errors?.lineId, badLine.data?.message);
  const noReason = await api('POST', `/spec-flags/requisitions/${prId}`, tokens.head, { reason: ' ' });
  step('A flag needs a reason', noReason.status === 400 && !!noReason.data?.errors?.reason, noReason.data?.message);

  const approve = await api('PUT', `/department/requisitions/${prId}/approve`, tokens.head, {
    comments: 'Approved while a question is open',
    budgetOverrideReason: BUDGET_OVERRIDE
  });
  step('Department head can still approve while it is flagged', approve.status === 200, approve.data?.message);

  const storesQueue = await api('GET', '/stores/purchase-requisitions/pending?limit=100', tokens.stores);
  const queued = (storesQueue.data?.data || []).find((r) => idOf(r._id) === prId);
  step('Stores queue row carries the badge flag', queued?.specIncomplete === true, queued ? '' : 'not in queue');

  const storesFlag = await api('POST', `/spec-flags/requisitions/${prId}`, tokens.stores, {
    reason: 'What capacity? We hold 8GB and 16GB.',
    lineId: detailedLine
  });
  step('Stores asks about a line', storesFlag.status === 201, storesFlag.data?.message);
  const storesFlagId = storesFlag.data?.data?.flagId;

  const procFlag = await api('POST', `/spec-flags/requisitions/${prId}`, tokens.procurement, {
    reason: 'Any brand preference? A photo of the old one would help.',
    lineId: bareLine
  });
  step('Procurement asks about a line', procFlag.status === 201, procFlag.data?.message);
  const procFlagId = procFlag.data?.data?.flagId;

  const headTold = await notificationsAbout(tokens.head, prId, 'spec_flag_raised');
  step('Department head was told when stores or procurement asked', headTold.some((n) => /Stores|Procurement/.test(n.message)), `count=${headTold.length}`);

  // ─── The list of flags ───
  console.log('\n--- GET /api/spec-flags ---');
  const mine = (r) => (r.data?.data || []).filter((f) => idOf(f.requisition?._id) === prId);
  const openForProc = await api('GET', '/spec-flags?status=open&limit=100', tokens.procurement);
  step('Procurement sees the 3 open flags', mine(openForProc).length === 3, `count=${mine(openForProc).length}`);
  const openForRequester = await api('GET', '/spec-flags?status=open&limit=100', tokens.requester);
  step('Requester sees them on their own requisition', mine(openForRequester).length === 3);
  const openForOther = await api('GET', '/spec-flags?status=open&limit=100', otherHead);
  step('Head of another department sees none of them', openForOther.status === 200 && mine(openForOther).length === 0);
  const resolvedList = await api('GET', '/spec-flags?status=resolved&limit=100', tokens.head);
  step('Resolved filter shows the closed system flag', mine(resolvedList).some((f) => f._id === systemFlagId && !f.open));
  const ictId = idOf(detail.data?.data?.department?._id || detail.data?.data?.department);
  const today = new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 10);
  const byDept = await api('GET', `/spec-flags?status=all&department=${ictId}&from=${today}&to=${today}&limit=100`, tokens.finance);
  step('Department and date filters (Zimbabwe day) find all 4', mine(byDept).length === 4, `count=${mine(byDept).length}`);
  const otherDept = await api('GET', `/spec-flags?status=all&department=0123456789abcdef01234567&limit=100`, tokens.finance);
  step('Another department finds none', otherDept.status === 200 && mine(otherDept).length === 0);
  const badFilter = await api('GET', '/spec-flags?status=nonsense&to=2026-01-01&from=2026-02-01', tokens.finance);
  step('Bad filters are refused with field messages', badFilter.status === 400 && !!badFilter.data?.errors?.status && !!badFilter.data?.errors?.to);

  // ─── Closing ───
  console.log('\n--- Closing ---');
  const requesterClose = await api('PUT', `/spec-flags/requisitions/${prId}/${procFlagId}/close`, tokens.requester, { note: 'Not needed' });
  step('Requester cannot close a flag procurement raised', requesterClose.status === 403, requesterClose.data?.message);
  const headClose = await api('PUT', `/spec-flags/requisitions/${prId}/${storesFlagId}/close`, tokens.head, { note: 'Not needed' });
  step('Department head cannot close one stores raised', headClose.status === 403, headClose.data?.message);
  const noNote = await api('PUT', `/spec-flags/requisitions/${prId}/${storesFlagId}/close`, tokens.stores, { note: '' });
  step('Closing needs a note', noNote.status === 400 && !!noNote.data?.errors?.note, noNote.data?.message);
  const storesClose = await api('PUT', `/spec-flags/requisitions/${prId}/${storesFlagId}/close`, tokens.stores, {
    note: 'Found the 16GB in the line text after all'
  });
  step('Stores closes its own flag with a note', storesClose.status === 200, storesClose.data?.message);
  const procClose = await api('PUT', `/spec-flags/requisitions/${prId}/${headFlagId}/close`, tokens.procurement, {
    note: 'The site is on the work order'
  });
  step("Procurement closes the department head's flag", procClose.status === 200, procClose.data?.message);
  const requesterToldClosed = await notificationsAbout(tokens.requester, prId, 'spec_flag_resolved');
  step('Requester was told a flag was closed without detail', requesterToldClosed.length >= 1, `count=${requesterToldClosed.length}`);

  // ─── Through to procurement, with an RFQ out ───
  console.log('\n--- With an RFQ raised ---');
  const forward = await api('PUT', `/stores/purchase-requisitions/${prId}/forward`, tokens.stores, {
    notes: 'No stock — forward to procurement'
  });
  step('Stores forwards it while a flag is open', forward.status === 200, forward.data?.message);
  const procList = await api('GET', '/procurement/requisitions?spec=incomplete&limit=100', tokens.procurement);
  step('Procurement list filter includes it', (procList.data?.data || []).some((r) => idOf(r._id) === prId && r.specIncomplete));
  const accept = await api('PUT', `/procurement/requisitions/${prId}/accept`, tokens.procurement, { comments: 'Accepted while flagged' });
  step('Procurement can accept it while flagged', accept.status === 200, accept.data?.message);

  const supplierEmails = ['ict.hw@techzone.co.zw', 'ict.sw@codebridge.co.zw', 'ict.maint@profix.co.zw'];
  const active = await api('GET', '/procurement/suppliers?status=active&limit=50', tokens.procurement);
  const supplierIds = supplierEmails
    .map((email) => (active.data?.data || []).find((s) => s.user?.email === email)?._id)
    .filter(Boolean);
  // Left as a draft, so no supplier is invited or told anything.
  const rfq = await api('POST', '/procurement/rfqs', tokens.procurement, {
    title: `Spec flag check RFQ ${runId}`,
    purchaseRequisitionId: prId,
    supplierIds,
    submissionDeadline: new Date(Date.now() + 7 * 86400_000).toISOString(),
    status: 'draft',
    items: [
      { description: bareName, quantity: 1, unit: 'Each', categoryName: 'ICT Hardware' },
      { description: detailedName, quantity: 2, unit: 'Each', categoryName: 'ICT Hardware' }
    ]
  });
  step('Procurement raises a draft RFQ', rfq.status === 201, rfq.data?.message);
  const rfqNumber = rfq.data?.data?.rfqNumber;

  const tooMany = await api('PUT', `/spec-flags/requisitions/${prId}/${procFlagId}/detail`, tokens.requester, {
    attachments: Array.from({ length: 5 }, (_, i) => ({ kind: 'item_photo', fileName: `old-${i}.png`, fileData: TINY_PNG, mimeType: 'image/png' }))
  });
  step('More photos than a line can carry are refused', tooMany.status === 400 && !!tooMany.data?.errors?.attachments, tooMany.data?.message);
  const withPhoto = await api('PUT', `/spec-flags/requisitions/${prId}/${procFlagId}/detail`, tokens.requester, {
    equipment: { make: 'Kingston' },
    attachments: [{ kind: 'item_photo', fileName: 'old-part.png', fileData: TINY_PNG, mimeType: 'image/png', caption: 'The old one' }],
    note: 'Same as the one that failed'
  });
  step(
    'Requester answers with equipment details and a photo; told procurement knows of the RFQ',
    withPhoto.status === 200 && !!withPhoto.data?.data?.rfq && String(withPhoto.data?.message || '').includes(rfqNumber || '§'),
    withPhoto.data?.message
  );
  const procTold = await notificationsAbout(tokens.procurement, prId, 'spec_flag_resolved');
  step('Procurement was told the detail came after the RFQ', procTold.some((n) => String(n.message).includes(rfqNumber || '§')), `count=${procTold.length}`);
  const rfqAfter = await api('GET', `/procurement/rfqs/${idOf(rfq.data?.data?._id)}`, tokens.procurement);
  const rfqLine = (rfqAfter.data?.data?.items || []).find((l) => l.description === bareName);
  step('The RFQ itself was not rewritten', !!rfqLine && !rfqLine.specification?.includes?.('Kingston'));

  const finalView = await flagsOf(tokens.requester, prId);
  step('Every flag is now closed', finalView?.openCount === 0, `open=${finalView?.openCount}`);
  const pr = await api('GET', `/procurement/requisitions/${prId}`, tokens.procurement);
  const bareFinal = (pr.data?.data?.items || []).find((l) => idOf(l._id) === bareLine);
  step('The line kept its earlier detail and gained the new', bareFinal?.equipment?.make === 'Kingston' && (bareFinal?.attachments || []).length === 1 && String(bareFinal?.specification).includes('ABC-123'));

  // ─── Tidy up ───
  console.log('\n--- Tidy up ---');
  const lastFlag = await api('POST', `/spec-flags/requisitions/${prId}`, tokens.procHead, { reason: 'One left open to see it drop off the open list' });
  step('Head of Procurement asks as procurement', lastFlag.status === 201 && (await flagsOf(tokens.procHead, prId))?.flagSource === 'procurement');
  const cancel = await api('PUT', `/procurement/requisitions/${prId}/cancel`, tokens.procurement, {
    reasonCode: 'no_longer_required',
    comments: 'Specification flag check finished'
  });
  step('Check requisition cancelled (and its draft RFQ with it)', cancel.status === 200, cancel.data?.message);
  const openAfterCancel = await api('GET', '/spec-flags?status=open&limit=100', tokens.procurement);
  step('A cancelled requisition drops off the open list', mine(openAfterCancel).length === 0);
  const raiseAfterCancel = await api('POST', `/spec-flags/requisitions/${prId}`, tokens.procurement, { reason: 'Too late to ask' });
  step('A cancelled requisition cannot be flagged', raiseAfterCancel.status === 400, raiseAfterCancel.data?.message);

  if (createdHeadId) {
    const removed = await api('DELETE', `/admin/users/${createdHeadId}`, tokens.admin);
    step('Throwaway department head removed', removed.status === 200, removed.data?.message);
  }

  console.log(`\n=== PASS: ${log.pass}  FAIL: ${log.fail} ===`);
  process.exit(log.fail ? 1 : 0);
}

main().catch((error) => {
  console.error('Check failed to run:', error.message);
  process.exit(1);
});
