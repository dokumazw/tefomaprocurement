// Development only. Supplier documents for the ACME demo unit: three active suppliers get
// their KYS documents uploaded (by themselves) and verified (by Procurement), and a new
// supplier registers, uploads its documents and is submitted for activation, so the Head
// of Procurement has an activation to approve. Sample PDFs only, marked as such.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const API = 'http://localhost:3001/api';
const PDFS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'kys-pdfs');
const EXPIRING = new Set(['tax_clearance', 'nssa_compliance', 'insurance']);
const TYPES = ['company_registration_cr14', 'registered_address_cr6', 'tax_clearance', 'nssa_compliance', 'company_profile',
  'client_referral', 'audited_financials', 'bank_reference', 'safety_records', 'environmental_policy', 'insurance', 'disaster_preparedness'];
const FILE_NAMES = {
  company_registration_cr14: 'CR14 directors.pdf', registered_address_cr6: 'CR6 registered office.pdf', tax_clearance: 'ITF263 tax clearance 2026.pdf',
  nssa_compliance: 'NSSA compliance 2026.pdf', company_profile: 'Company profile.pdf', client_referral: 'Client references.pdf',
  audited_financials: 'Audited financials 2023-2025.pdf', bank_reference: 'Bank reference.pdf', safety_records: 'Safety record.pdf',
  environmental_policy: 'Environmental policy.pdf', insurance: 'Insurance certificate.pdf', disaster_preparedness: 'Business continuity plan.pdf'
};

async function call(method, p, token, body) {
  const headers = { Accept: 'application/json', 'X-Sbu-Code': 'ACME' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(API + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { status: res.status, ok: res.ok, data };
}
async function login(email) {
  const a = await call('POST', '/auth/login', null, { email, password: 'Test@1234' });
  const b = await call('POST', '/auth/verify-otp', null, { email, otp: String(a.data?.debugOtp) });
  if (!b.data?.token) throw new Error(`sign-in failed for ${email}: ${a.data?.message || b.data?.message}`);
  return b.data.token;
}
const expiry = (months) => new Date(Date.now() + months * 30 * 86400000).toISOString().slice(0, 10);

async function uploadAll(token, slug) {
  let n = 0;
  for (const t of TYPES) {
    const data = fs.readFileSync(path.join(PDFS, `${slug}__${t}.pdf`)).toString('base64');
    const r = await call('POST', '/supplier/kys/documents', token, {
      documentType: t, fileName: FILE_NAMES[t], fileData: `data:application/pdf;base64,${data}`, mimeType: 'application/pdf',
      ...(EXPIRING.has(t) ? { expiryDate: expiry(t === 'insurance' ? 11 : 7) } : {})
    });
    if (r.ok) n += 1; else console.log(`    ! ${slug} ${t}: ${r.data?.message}`);
  }
  return n;
}

const buyer = await login('brian.mutasa@acme.test');
const suppliers = (await call('GET', '/procurement/suppliers?limit=50', buyer)).data?.data || [];

for (const [slug, match] of [['techzone', 'TechZone'], ['deltabyte', 'Delta Byte'], ['matopos', 'Matopos']]) {
  const sup = suppliers.find((s) => (s.companyName || '').includes(match));
  const token = await login(`${slug}@acme.test`);
  const n = await uploadAll(token, slug);
  const detail = (await call('GET', `/procurement/suppliers/${sup._id}`, buyer)).data?.data;
  const docs = detail?.complianceDocuments || detail?.supplier?.complianceDocuments || [];
  let v = 0;
  for (const d of docs) {
    if (d.verified) continue;
    const r = await call('PUT', `/procurement/suppliers/${sup._id}/documents/${d._id}/verify`, buyer, { verified: true, notes: 'Checked against the original.' });
    if (r.ok) v += 1; else console.log(`    ! verify ${d.documentType}: ${r.data?.message}`);
  }
  console.log(`  + ${match}: ${n} documents uploaded, ${v} verified`);
}

// A new supplier registers itself and is submitted for activation.
const email = 'kariba@acme.test';
let token;
const reg = await call('POST', '/auth/register', null, {
  email, password: 'Test@1234', firstName: 'Nyasha', lastName: 'Gumbo', phone: '+263772555014', role: 'supplier',
  supplierProfile: {
    companyName: 'Kariba Cleaning Services', tradingName: 'Kariba Cleaning', registrationNumber: 'ACME-DEMO-009',
    categories: ['OFF-CLEAN'], address: { street: '7 Sample Avenue, Msasa', city: 'Harare', province: 'Harare' },
    bankDetails: { bankName: 'Example Bank', accountName: 'Kariba Cleaning Services', accountNumber: '4410023391', branchCode: '1021', accountType: 'current' }
  }
});
if (reg.ok) { token = reg.data?.token; console.log('  + Kariba Cleaning Services registered'); }
else { console.log(`  = registration: ${reg.data?.message}`); token = await login(email); }
const n = await uploadAll(token, 'kariba');
console.log(`  + Kariba: ${n} documents uploaded`);

const pending = ((await call('GET', '/procurement/suppliers?status=pending&limit=50', buyer)).data?.data || []).find((s) => /Kariba/.test(s.companyName));
if (pending) {
  const detail = (await call('GET', `/procurement/suppliers/${pending._id}`, buyer)).data?.data;
  for (const d of detail?.complianceDocuments || []) {
    if (!d.verified) await call('PUT', `/procurement/suppliers/${pending._id}/documents/${d._id}/verify`, buyer, { verified: true, notes: 'Checked against the original.' });
  }
  const sub = await call('PUT', `/procurement/suppliers/${pending._id}/kys/verify`, buyer, {
    approveForActivation: true, reason: 'All required documents received and checked against the originals.'
  });
  console.log(`  ${sub.ok ? '+' : '!'} Kariba submitted for activation — ${sub.data?.message}`);
} else {
  console.log('  = Kariba is not pending (already submitted or active)');
}
