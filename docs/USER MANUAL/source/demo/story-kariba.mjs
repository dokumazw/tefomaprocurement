// Development only. Procurement ticks Kariba's remaining checklist items, then submits it
// for activation, leaving it for the Head of Procurement to approve.
const API = 'http://localhost:3001/api';
async function call(method, p, token, body) {
  const headers = { Accept: 'application/json', 'X-Sbu-Code': 'ACME', 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(API + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { ok: res.ok, data: await res.json().catch(() => ({})) };
}
async function login(email) {
  const a = await call('POST', '/auth/login', null, { email, password: 'Test@1234' });
  return (await call('POST', '/auth/verify-otp', null, { email, otp: String(a.data?.debugOtp) })).data.token;
}
const buyer = await login('brian.mutasa@acme.test');
const sup = ((await call('GET', '/procurement/suppliers?status=pending&limit=50', buyer)).data?.data || []).find((s) => /Kariba/.test(s.companyName));
if (!sup) { console.log('Kariba not pending'); process.exit(0); }
const tick = await call('PUT', `/procurement/suppliers/${sup._id}/kys`, buyer, {
  checklist: { paymentTerms: true, liquidityRatios: true, warranties: true, afterSalesSupport: true },
  notes: 'Terms, financial ratios, warranties and support confirmed at the supplier interview.'
});
console.log(`  ${tick.ok ? '+' : '!'} checklist — ${tick.data?.message}`);
const sub = await call('PUT', `/procurement/suppliers/${sup._id}/kys/verify`, buyer, {
  approveForActivation: true, reason: 'All required documents received and checked against the originals.'
});
console.log(`  ${sub.ok ? '+' : '!'} submitted for activation — ${sub.data?.message}`);
