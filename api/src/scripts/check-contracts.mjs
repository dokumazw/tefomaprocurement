/**
 * Supplier contracts against a running API: add, list, download, edit, the
 * register's states, terminate, the supplier's read-only view, who is refused,
 * and that no response carries a signed document's body where it should not.
 *
 * Prerequisites: an API with seeded users (`npm run seed:all -w api`) and
 * OTP_EXPOSE_IN_RESPONSE=true.
 *
 * Run: node api/src/scripts/check-contracts.mjs http://localhost:3116 --sbu DOKUMA
 *
 * Works only on records it creates: it registers two fresh suppliers and
 * gives contracts to the first. Seeded suppliers are read, never changed.
 * Before it ends it terminates every contract it added, so the hourly expiry
 * job has nothing of this run's to warn about.
 */
const args = process.argv.slice(2);
const sbuIndex = args.indexOf('--sbu');
const SBU = sbuIndex === -1 ? null : args[sbuIndex + 1];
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
  if (raw && res.ok) {
    return { status: res.status, ok: true, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
  }
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, ok: res.ok, text, headers: res.headers };
}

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

// Unique to this run, so a search by reference finds only this run's contract.
const RUN = Date.now().toString(36);

async function registerSupplier(label) {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const reg = await api('POST', '/auth/register', null, {
    email: `contract.check.${label}.${stamp}@smoke.test`,
    password: 'Test@1234',
    firstName: 'Contract',
    lastName: `Check ${label}`,
    phone: '+263770000998',
    role: 'supplier',
    supplierProfile: {
      companyName: `Contract Check ${label} ${stamp}`,
      tradingName: `Contract Check ${label}`,
      registrationNumber: `CC-${label}-${stamp}`,
      categories: ['ICT-HW'],
      address: { street: '1 Test Rd', city: 'Harare', province: 'Harare' },
      bankDetails: {
        bankName: 'Test Bank',
        accountName: `Contract Check ${label}`,
        accountNumber: '1234567890',
        branchCode: '001',
        accountType: 'current'
      }
    }
  });
  if (reg.status !== 201 || !reg.data?.token) throw new Error(`Supplier ${label} registration failed: ${reg.data?.message || reg.status}`);
  const profile = await api('GET', '/supplier/profile', reg.data.token);
  if (!profile.data?.data?._id) throw new Error(`Supplier ${label} profile not found`);
  return { token: reg.data.token, id: profile.data.data._id, name: profile.data.data.companyName, profile };
}

/** YYYY-MM-DD `n` days from today in Harare. */
function day(n) {
  const harare = new Date(Date.now() + 2 * 3_600_000);
  harare.setUTCDate(harare.getUTCDate() + n);
  return harare.toISOString().slice(0, 10);
}

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n', 'utf8');
const PDF_BASE64 = PDF.toString('base64');
const PDF_DATA_URL = `data:application/pdf;base64,${PDF_BASE64}`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PNG_BASE64 = PNG.toString('base64');
const NOTES = 'Internal: negotiated 5% below list, do not share';

const byTitle = (list, title) => (list || []).find((c) => c.title === title);
const carriesBody = (text) => typeof text === 'string' && (text.includes(PDF_BASE64) || text.includes(PNG_BASE64));

async function main() {
  console.log(`\n=== Supplier contracts check ===`);
  console.log(`Target: ${BASE}${SBU ? ` (${SBU})` : ''}\n`);

  if (!(await waitForApi())) {
    console.error('API not reachable.');
    process.exit(1);
  }
  step('API health check', true);

  const supplierA = await registerSupplier('A');
  const supplierB = await registerSupplier('B');
  step('Two fresh suppliers registered', !!supplierA.id && !!supplierB.id, supplierA.name);
  step("Supplier's own profile carries no contracts", !('contracts' in (supplierA.profile.data?.data || {})));

  const [proc, head, endUser, finance, coo, admin] = await Promise.all([
    login('macdonald@fossilzim.com'),
    login('jb@fossilzim.com'),
    login('james@fossilzim.com'),
    login('paul@fossilzim.com'),
    login('tino@fossilzim.com'),
    login('admin@fossilzim.com')
  ]);
  step('Staff signed in', true);

  const base = `/contracts/supplier/${supplierA.id}`;
  const created = [];

  // ── Add ──
  const bad = await api('POST', base, proc, { title: 'Bad dates', type: 'supply', startDate: day(0), endDate: day(-5) });
  step('End before start refused', bad.status === 400 && !!bad.data?.errors?.endDate, bad.data?.message);
  const noType = await api('POST', base, proc, { title: 'No type', startDate: day(0) });
  step('Missing type refused', noType.status === 400 && !!noType.data?.errors?.type, noType.data?.message);

  const add = await api('POST', base, proc, {
    title: 'Diesel supply',
    reference: `CT-CHECK-1-${RUN}`,
    type: 'supply',
    startDate: '2026-01-01',
    endDate: day(20),
    value: '125000.50',
    currency: 'USD',
    paymentTerms: '30 days from statement',
    noticeDays: 60,
    notes: NOTES,
    fileName: 'diesel-signed.pdf',
    fileData: PDF_DATA_URL,
    mimeType: 'application/pdf'
  });
  const diesel = byTitle(add.data?.data?.contracts, 'Diesel supply');
  step('Contract added with its signed document', add.status === 201 && !!diesel && diesel.hasDocument, add.data?.message);
  step('New contract inside its warning period is expiring', diesel?.state === 'expiring' && diesel?.daysLeft === 20, `${diesel?.state}, ${diesel?.daysLeft} days`);
  step('Add response carries no document body', !carriesBody(add.text));
  step('Staff see the internal notes and who added it', diesel?.notes === NOTES && !!diesel?.createdBy, diesel?.createdBy);
  if (diesel) created.push(diesel._id);

  // ── List ──
  const list = await api('GET', base, proc);
  step('Supplier contracts listed', list.status === 200 && list.data?.data?.contracts?.length === 1);
  step('List carries no document body', !carriesBody(list.text));

  // ── Download ──
  const file = await api('GET', `${base}/${diesel?._id}/document`, proc, undefined, { raw: true });
  step(
    'Signed document downloads intact',
    file.status === 200 && file.headers.get('content-type') === 'application/pdf' && Buffer.compare(file.bytes, PDF) === 0,
    `${file.status} ${file.headers?.get('content-type')}`
  );
  step('Document is not cached', file.headers?.get('cache-control') === 'private, no-store');
  const missingDoc = await api('GET', `${base}/000000000000000000000000/document`, proc);
  step('Unknown contract document is 404', missingDoc.status === 404);

  // ── Edit ──
  const edit = await api('PUT', `${base}/${diesel?._id}`, proc, {
    title: 'Diesel supply',
    reference: `CT-CHECK-1A-${RUN}`,
    type: 'supply',
    startDate: '2026-01-01',
    endDate: day(200),
    value: '',
    currency: '',
    paymentTerms: '45 days from statement',
    noticeDays: 30,
    notes: NOTES
  });
  const edited = byTitle(edit.data?.data?.contracts, 'Diesel supply');
  step('Contract edited', edit.status === 200 && edited?.reference === `CT-CHECK-1A-${RUN}` && edited?.paymentTerms === '45 days from statement', edit.data?.message);
  step('Moved end date makes it active again', edited?.state === 'active' && edited?.daysLeft === 200, `${edited?.state}, ${edited?.daysLeft} days`);
  step('Cleared value is removed', edited?.value === undefined && edited?.currency === undefined);
  step('Editing kept the signed document', edited?.hasDocument === true && edited?.document?.name === 'diesel-signed.pdf');
  step('Edit records who changed it', !!edited?.updatedBy, edited?.updatedBy);

  // ── More contracts, one per state ──
  const others = [
    { title: 'Old cleaning', type: 'service', startDate: '2025-01-01', endDate: '2025-12-31' },
    { title: 'Next year lease', type: 'lease', startDate: day(30), endDate: day(400) },
    { title: 'Generator upkeep', type: 'maintenance', startDate: '2026-02-01', endDate: day(10), noticeDays: 14 },
    { title: 'Framework open', type: 'framework', startDate: '2026-03-01' }
  ];
  for (const body of others) {
    const r = await api('POST', base, proc, body);
    const c = byTitle(r.data?.data?.contracts, body.title);
    if (c) created.push(c._id);
    step(`Added "${body.title}"`, r.status === 201 && !!c, r.data?.message);
  }
  const byHead = await api('POST', base, head, { title: 'Added by the Head', type: 'other', startDate: day(0), endDate: day(90) });
  const headContract = byTitle(byHead.data?.data?.contracts, 'Added by the Head');
  if (headContract) created.push(headContract._id);
  step('Head of Procurement can add a contract', byHead.status === 201 && !!headContract, byHead.data?.message);

  // ── Register ──
  const register = await api('GET', `/contracts?supplierId=${supplierA.id}&limit=100`, proc);
  const rows = register.data?.data?.contracts || [];
  const states = Object.fromEntries(rows.map((r) => [r.title, r.state]));
  step(
    'Register shows the right state for past, current and future dates',
    states['Old cleaning'] === 'expired' &&
      states['Next year lease'] === 'upcoming' &&
      states['Generator upkeep'] === 'expiring' &&
      states['Diesel supply'] === 'active' &&
      states['Framework open'] === 'active',
    JSON.stringify(states)
  );
  step('Register puts the expiring contract first', rows[0]?.title === 'Generator upkeep', rows.map((r) => r.title).join(' > '));
  step('Register names the supplier', rows[0]?.supplier?._id === supplierA.id);
  step('Register carries no document body', !carriesBody(register.text));
  const counts = register.data?.data?.counts || {};
  step('Register counts by state', counts.expiring === 1 && counts.expired === 1 && counts.upcoming === 1 && counts.active === 3, JSON.stringify(counts));

  const onlyExpiring = await api('GET', `/contracts?supplierId=${supplierA.id}&state=expiring`, proc);
  step('State filter', onlyExpiring.data?.data?.contracts?.length === 1 && onlyExpiring.data.data.contracts[0].title === 'Generator upkeep');
  const searched = await api('GET', `/contracts?search=${encodeURIComponent(`CT-CHECK-1A-${RUN}`)}`, proc);
  step('Search by reference', searched.data?.data?.contracts?.length === 1 && searched.data.data.contracts[0].title === 'Diesel supply');
  const all = await api('GET', `/contracts?supplierId=${supplierA.id}&all=1`, proc);
  step('All rows for the CSV', all.data?.data?.contracts?.length === 6, String(all.data?.data?.contracts?.length));

  for (const [label, token] of [['finance', finance], ['COO', coo], ['administrator', admin]]) {
    const r = await api('GET', `/contracts?supplierId=${supplierA.id}`, token);
    step(`${label} can read the register`, r.status === 200);
  }
  const financePage = await api('GET', base, finance);
  step('Finance can read a supplier\'s contracts', financePage.status === 200);

  // ── Terminate ──
  const future = await api('PUT', `${base}/${edited?._id}/terminate`, proc, { date: day(5), reason: 'Supplier closing down' });
  step('Termination in the future refused', future.status === 400 && !!future.data?.errors?.date, future.data?.message);
  const noReason = await api('PUT', `${base}/${edited?._id}/terminate`, proc, { date: day(0) });
  step('Termination without a reason refused', noReason.status === 400 && !!noReason.data?.errors?.reason);
  const term = await api('PUT', `${base}/${edited?._id}/terminate`, proc, { date: day(0), reason: 'Repeated late deliveries' });
  const terminated = byTitle(term.data?.data?.contracts, 'Diesel supply');
  step('Contract terminated', term.status === 200 && terminated?.state === 'terminated' && terminated?.termination?.reason === 'Repeated late deliveries', term.data?.message);
  const again = await api('PUT', `${base}/${edited?._id}/terminate`, proc, { date: day(0), reason: 'Again' });
  step('Terminating twice refused', again.status === 409, again.data?.message);
  const editTerminated = await api('PUT', `${base}/${edited?._id}`, proc, { title: 'Changed', type: 'supply', startDate: '2026-01-01' });
  step('A terminated contract cannot be edited', editTerminated.status === 409, editTerminated.data?.message);

  // ── Replace document ──
  const oldCleaning = rows.find((r) => r.title === 'Old cleaning');
  const attach = await api('PUT', `${base}/${oldCleaning?._id}/document`, proc, { fileName: 'cleaning.png', fileData: PNG_BASE64, mimeType: 'image/png' });
  step('Document attached to a contract that had none', attach.status === 200 && byTitle(attach.data?.data?.contracts, 'Old cleaning')?.hasDocument === true, attach.data?.message);
  const replace = await api('PUT', `${base}/${edited?._id}/document`, proc, { fileName: 'diesel-v2.png', fileData: `data:image/png;base64,${PNG_BASE64}`, mimeType: 'image/png' });
  step('Document replaced on a terminated contract', replace.status === 200 && byTitle(replace.data?.data?.contracts, 'Diesel supply')?.document?.name === 'diesel-v2.png');
  const replaced = await api('GET', `${base}/${edited?._id}/document`, proc, undefined, { raw: true });
  step('Replaced document is the new file', replaced.status === 200 && Buffer.compare(replaced.bytes, PNG) === 0 && replaced.headers.get('content-type') === 'image/png');
  const noFile = await api('PUT', `${base}/${oldCleaning?._id}/document`, proc, {});
  step('Replacing without a file refused', noFile.status === 400);
  const tooBig = await api('PUT', `${base}/${oldCleaning?._id}/document`, proc, {
    fileName: 'big.pdf',
    fileData: `data:application/pdf;base64,${'A'.repeat(7_100_000)}`
  });
  step('A file over 5 MB refused', tooBig.status === 400 && tooBig.data?.message === 'Choose a file of 5 MB or less', tooBig.data?.message || String(tooBig.status));

  // ── The supplier's own view ──
  const mine = await api('GET', '/contracts/mine', supplierA.token);
  const mineList = mine.data?.data?.contracts || [];
  step('Supplier sees their contracts', mine.status === 200 && mineList.length === 6, String(mineList.length));
  step('Supplier does not see internal notes', !mine.text?.includes('negotiated') && mineList.every((c) => !('notes' in c)));
  const mineTerminated = byTitle(mineList, 'Diesel supply');
  step('Supplier sees the termination but not its reason or who', mineTerminated?.state === 'terminated' && !mineTerminated?.termination?.reason && !mineTerminated?.termination?.by && !mineTerminated?.createdBy);
  step('Supplier view carries no document body', !carriesBody(mine.text));
  const myDoc = await api('GET', `/contracts/mine/${edited?._id}/document`, supplierA.token, undefined, { raw: true });
  step('Supplier downloads their own signed document', myDoc.status === 200 && Buffer.compare(myDoc.bytes, PNG) === 0);
  const supplierWrite = await api('POST', base, supplierA.token, { title: 'Self-made', type: 'supply', startDate: day(0) });
  step('Supplier cannot add a contract', supplierWrite.status === 403);

  // ── Refusals ──
  const otherDoc = await api('GET', `/contracts/mine/${edited?._id}/document`, supplierB.token);
  step("Another supplier cannot download it", otherDoc.status === 404, String(otherDoc.status));
  const otherMine = await api('GET', '/contracts/mine', supplierB.token);
  step("Another supplier sees none of them", otherMine.status === 200 && (otherMine.data?.data?.contracts || []).length === 0);
  const otherStaffRoute = await api('GET', base, supplierB.token);
  step("Another supplier cannot open the staff list", otherStaffRoute.status === 403, String(otherStaffRoute.status));
  const otherRegister = await api('GET', '/contracts', supplierB.token);
  step('A supplier cannot open the register', otherRegister.status === 403);
  const endUserList = await api('GET', base, endUser);
  const endUserRegister = await api('GET', '/contracts', endUser);
  const endUserDoc = await api('GET', `${base}/${edited?._id}/document`, endUser);
  const endUserMine = await api('GET', '/contracts/mine', endUser);
  step(
    'An end user is refused everywhere',
    [endUserList, endUserRegister, endUserDoc, endUserMine].every((r) => r.status === 403),
    [endUserList, endUserRegister, endUserDoc, endUserMine].map((r) => r.status).join(',')
  );
  const adminWrite = await api('POST', base, admin, { title: 'By admin', type: 'supply', startDate: day(0) });
  const financeWrite = await api('PUT', `${base}/${oldCleaning?._id}/terminate`, finance, { date: day(0), reason: 'Finance try' });
  const cooWrite = await api('PUT', `${base}/${oldCleaning?._id}/document`, coo, { fileName: 'x.png', fileData: PNG_BASE64 });
  step(
    'Administrator, finance and the COO cannot change contracts',
    [adminWrite, financeWrite, cooWrite].every((r) => r.status === 403),
    [adminWrite, financeWrite, cooWrite].map((r) => r.status).join(',')
  );

  // ── Other supplier reads stay free of contracts ──
  const supplierPage = await api('GET', `/procurement/suppliers/${supplierA.id}`, proc);
  step(
    "Supplier page response carries no contracts or bodies",
    supplierPage.status === 200 && !('contracts' in (supplierPage.data?.data || {})) && !carriesBody(supplierPage.text),
    String(supplierPage.status)
  );
  const supplierList = await api('GET', `/procurement/suppliers?search=${encodeURIComponent(supplierA.name)}`, proc);
  const listRow = (supplierList.data?.data || []).find((s) => s._id === supplierA.id);
  step(
    'Supplier list response carries no contracts or bodies',
    supplierList.status === 200 && !carriesBody(supplierList.text) && !(listRow && 'contracts' in listRow),
    listRow ? 'row found' : 'row not in this page'
  );
  const ownProfile = await api('GET', '/supplier/profile', supplierA.token);
  step("Supplier's own profile still carries no contracts", ownProfile.status === 200 && !('contracts' in (ownProfile.data?.data || {})) && !carriesBody(ownProfile.text));

  // ── Leave nothing for the expiry job ──
  const open = ((await api('GET', base, proc)).data?.data?.contracts || []).filter((c) => c.state !== 'terminated');
  let closed = 0;
  for (const contract of open) {
    const r = await api('PUT', `${base}/${contract._id}/terminate`, proc, { date: day(0), reason: 'Closed at the end of the contracts check' });
    if (r.status === 200) closed++;
  }
  step('Every contract this run added is terminated again', closed === open.length, `${closed} of ${open.length}`);

  console.log(`\n${log.pass} passed, ${log.fail} failed`);
  console.log(`Records left: suppliers "${supplierA.name}" and "${supplierB.name}" (pending), with ${created.length} terminated contracts on the first.\n`);
  process.exit(log.fail === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error('Check stopped:', error.message);
  process.exit(1);
});
