// Development only. Completes the KYS checklist for the three active computer suppliers
// (recalculated when their documents arrived) and accepts the projector quotation that
// the award check refused, so story.mjs can resume it from the order.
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
const all = (await call('GET', '/procurement/suppliers?limit=50', buyer)).data?.data || [];
for (const match of ['TechZone', 'Delta Byte', 'Matopos']) {
  const s = all.find((x) => (x.companyName || '').includes(match));
  const r = await call('PUT', `/procurement/suppliers/${s._id}/kys`, buyer, {
    checklist: { paymentTerms: true, liquidityRatios: true, warranties: true, afterSalesSupport: true },
    notes: 'Terms, financial ratios, warranties and support confirmed.'
  });
  const after = (await call('GET', `/procurement/suppliers/${s._id}`, buyer)).data?.data;
  console.log(`  ${r.ok ? '+' : '!'} ${match}: ${r.data?.message}; kysComplete=${after?.kysComplete} status=${after?.status}`);
}
const rfqs = (await call('GET', '/procurement/rfqs?limit=100', buyer)).data?.data || [];
const rfq = rfqs.find((r) => r.title === 'Boardroom projector and screen');
if (rfq) {
  // Only on a run where the projector award was refused before the checklist was complete.
  const quotes = ((await call('GET', '/procurement/quotations?limit=200', buyer)).data?.data || []).filter((q) => String(q.rfq?._id || q.rfq) === String(rfq._id));
  const selectedId = rfq.hodSelection?.quotation?._id || rfq.hodSelection?.quotation;
  const chosen = quotes.find((q) => String(q._id) === String(selectedId));
  if (chosen && chosen.status !== 'accepted') {
    const acc = await call('PUT', `/procurement/quotations/${chosen._id}/accept`, buyer, { comments: 'Accepted.' });
    console.log(`  ${acc.ok ? '+' : '!'} projector quote from ${chosen.supplier?.companyName}: ${acc.data?.message}`);
  }
}
