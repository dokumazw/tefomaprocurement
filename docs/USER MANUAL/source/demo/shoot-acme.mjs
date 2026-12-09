// Screenshots of the fictional Acme Industrial demo unit (dev), for the Procureline
// user manual and sales deck. Client at http://acme.localhost:5174, API at :3001 (or ACME_API).
//   node shoot-acme.mjs <outDir> [name,name,...]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const APP = 'http://acme.localhost:5174';
const API = process.env.ACME_API || 'http://localhost:3001/api';
const OUT = process.argv[2];
const ONLY = process.argv[3] ? new Set(process.argv[3].split(',')) : null;
fs.mkdirSync(OUT, { recursive: true });

async function api(p, token, body) {
  const res = await fetch(API + p, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'X-Sbu-Code': 'ACME', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  return res.json().catch(() => ({}));
}
const sessions = new Map();
async function session(slug) {
  if (sessions.has(slug)) return sessions.get(slug);
  const email = `${slug}@acme.test`;
  const a = await api('/auth/login', null, { email, password: 'Test@1234' });
  const b = await api('/auth/verify-otp', null, { email, otp: String(a.debugOtp) });
  if (!b.token) throw new Error(`sign-in failed for ${email}: ${a.message || b.message}`);
  sessions.set(slug, b);
  return b;
}
const arr = (r) => {
  const d = r?.data;
  if (Array.isArray(d)) return d;
  if (d && typeof d === 'object') for (const v of Object.values(d)) if (Array.isArray(v)) return v;
  return [];
};

// ── Ids for the detail pages ──
const brian = (await session('brian.mutasa')).token;
const rudo = (await session('rudo.moyo')).token;
const farai = (await session('farai.mhlanga')).token;
const reqs = arr(await api('/department/requisitions?limit=100', rudo));
const rfqs = arr(await api('/procurement/rfqs?limit=100', brian));
const quotes = arr(await api('/procurement/quotations?limit=200', brian));
const pos = arr(await api('/procurement/purchase-orders?limit=100', brian));
const invoices = arr(await api('/finance/invoices?limit=50', farai));
const suppliers = arr(await api('/procurement/suppliers?limit=50', brian));
const id = {
  paidReq: reqs.find((r) => r.title === 'Laptops for the finance team')?._id,
  rankRfq: rfqs.find((r) => r.title === 'Desktop workstations for the drawing office')?._id,
  openRfq: rfqs.find((r) => r.title === 'Network switches for the yard office')?._id,
  cooPo: pos.find((p) => /00004$/.test(p.poNumber))?._id,
  paidPo: pos.find((p) => /00001$/.test(p.poNumber))?._id,
  invoice: invoices[0]?._id,
  deltabyte: suppliers.find((s) => /Delta Byte/.test(s.companyName))?._id,
  kariba: suppliers.find((s) => /Kariba/.test(s.companyName))?._id,
  docking: rfqs.find((r) => r.title === 'Docking stations for hot desks')?._id
};
id.dockingQuote = quotes.find((q) => String(q.rfq?._id || q.rfq) === String(id.docking) && /Delta Byte/.test(q.supplier?.companyName || ''))?._id;
const filterRole = (value) => async (page) => {
  await page.locator('select').filter({ has: page.locator(`option[value="${value}"]`) }).first().selectOption(value);
  await page.waitForTimeout(1500);
};
id.rankQuote = quotes.find((q) => String(q.rfq?._id || q.rfq) === String(id.rankRfq) && /TechZone/.test(q.supplier?.companyName || ''))?._id;
console.log('ids', JSON.stringify(id));

const clickText = (text) => async (page) => {
  await page.getByRole('button', { name: text }).or(page.getByRole('link', { name: text })).first().click();
  await page.waitForTimeout(1200);
};
const clickRowView = (rowText) => async (page) => {
  await page.locator('tr').filter({ hasText: rowText }).first().getByRole('button', { name: /view/i }).or(
    page.locator('tr').filter({ hasText: rowText }).first().getByRole('link', { name: /view/i })).first().click();
  await page.waitForTimeout(1500);
};
const scrollTo = (text) => async (page) => {
  await page.getByText(text, { exact: false }).first().scrollIntoViewIfNeeded().catch(() => {});
  await page.evaluate(() => window.scrollBy(0, -80));
  await page.waitForTimeout(500);
};

// [file, person (or null), route, action?, options?]
const SHOTS = [
  ['sign-in', null, '/'],
  ['register', null, '/register'],
  ['dashboard-procurement', 'brian.mutasa', '/app'],
  ['dashboard-hop', 'pamela.sibanda', '/app'],
  ['dashboard-stores', 'simba.ndlovu', '/app'],
  ['dashboard-finance', 'farai.mhlanga', '/app'],
  ['dashboard-coo', 'chipo.banda', '/app'],
  ['dashboard-enduser', 'rudo.moyo', '/app'],
  ['requisitions-enduser', 'rudo.moyo', '/app/requisitions'],
  ['new-requisition', 'rudo.moyo', '/app/requisitions/create'],
  ['requisition-detail', 'rudo.moyo', `/app/requisitions/${id.paidReq}`],
  ['team-requisitions', 'olivia.dube', '/app/requisitions?view=team'],
  ['stores-review', 'simba.ndlovu', '/app/stores-pr-review'],
  ['deliveries', 'simba.ndlovu', '/app/deliveries'],
  ['grv-detail', 'simba.ndlovu', '/app/deliveries', clickRowView('ACME-PO-2026-00002')],
  ['inventory', 'simba.ndlovu', '/app/inventory'],
  ['stock-transfers', 'simba.ndlovu', '/app/stock-transfers'],
  ['procurement-requisitions', 'brian.mutasa', '/app/requisitions'],
  ['rfqs', 'brian.mutasa', '/app/rfqs'],
  ['create-rfq', 'brian.mutasa', '/app/rfqs/create'],
  ['rfq-detail', 'brian.mutasa', `/app/rfqs/${id.rankRfq}`],
  ['rfq-award', 'brian.mutasa', `/app/rfqs/${id.rankRfq}/award`],
  ['quotations', 'brian.mutasa', '/app/quotations'],
  ['quotation-detail', 'brian.mutasa', `/app/quotations/${id.rankQuote}`],
  ['purchase-orders', 'brian.mutasa', '/app/purchase-orders'],
  ['po-detail', 'brian.mutasa', `/app/purchase-orders/${id.cooPo}`],
  ['po-detail-paid', 'brian.mutasa', `/app/purchase-orders/${id.paidPo}`],
  ['authorizations', 'pamela.sibanda', '/app/authorizations'],
  ['approvals-hop', 'pamela.sibanda', '/app/approvals'],
  ['approvals-finance', 'farai.mhlanga', '/app/approvals'],
  ['approvals-coo', 'chipo.banda', '/app/approvals'],
  ['invoices', 'farai.mhlanga', '/app/invoices'],
  ['invoice-detail', 'farai.mhlanga', `/app/invoices/${id.invoice}`],
  ['payments', 'farai.mhlanga', '/app/payments'],
  ['budgets', 'farai.mhlanga', '/app/budgets'],
  ['suppliers', 'brian.mutasa', '/app/suppliers'],
  ['supplier-detail', 'brian.mutasa', `/app/suppliers/${id.deltabyte}`],
  ['supplier-kys-review', 'brian.mutasa', `/app/suppliers/${id.deltabyte}/kys`],
  ['evaluations', 'brian.mutasa', '/app/suppliers/evaluations'],
  ['notifications', 'brian.mutasa', '/app/notifications'],
  ['users', 'ruvimbo.marufu', '/app/users', filterRole('department_head')],
  ['supplier-activation', 'pamela.sibanda', `/app/suppliers/${id.kariba}`],
  ['quotation-authorise', 'pamela.sibanda', `/app/quotations/${id.dockingQuote}`],
  ['departments', 'ruvimbo.marufu', '/app/departments'],
  ['sites', 'ruvimbo.marufu', '/app/sites'],
  ['audit-logs', 'ruvimbo.marufu', '/app/audit-logs'],
  ['reports', 'ruvimbo.marufu', '/app/reports'],
  ['report-library', 'pamela.sibanda', '/app/reports?tab=periodic'],
  ['report-expenditure', 'pamela.sibanda', '/app/reports?tab=periodic&report=expenditure&range=custom&from=2026-11-01&to=2026-11-30&showBy=category'],
  ['periodic-reports', 'pamela.sibanda', '/app/reports?tab=periodic&report=pack&period=monthly&date=2026-11-01'],
  ['profile', 'rudo.moyo', '/app/profile'],
  ['supplier-dashboard', 'techzone', '/app'],
  ['supplier-rfqs', 'techzone', '/app/my-rfqs'],
  ['supplier-rfq-detail', 'techzone', `/app/my-rfqs/${id.openRfq}`],
  ['supplier-orders', 'deltabyte', '/app/my-purchase-orders'],
  ['supplier-deliveries', 'deltabyte', '/app/my-deliveries'],
  ['supplier-invoices', 'deltabyte', '/app/my-invoices'],
  ['supplier-kys', 'techzone', '/app/my-kys'],
  ['supplier-profile', 'techzone', '/app/supplier-profile'],
];

const HIDE = `.fixed.bottom-3.left-3 { display: none !important; }`;

const browser = await chromium.launch({ channel: 'msedge', headless: true });
let done = 0;
try {
  for (const [file, person, route, action, opts = {}] of SHOTS) {
    if (ONLY && !ONLY.has(file)) continue;
    const s = person ? await session(person) : null;
    const context = await browser.newContext(opts.phone
      ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }
      : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
    await context.addInitScript(({ token, user }) => {
      try {
        localStorage.setItem('sbuCode', 'ACME');
        if (token) { localStorage.setItem('token', token); localStorage.setItem('user', JSON.stringify(user)); }
        sessionStorage.setItem('splashShown', '1');
      } catch { /* ignore */ }
    }, { token: s?.token || null, user: s?.user || null });
    const page = await context.newPage();
    try {
      await page.goto(APP + route, { waitUntil: 'networkidle', timeout: 45000 });
      await page.addStyleTag({ content: HIDE });
      await page.waitForTimeout(1200);
      await page.locator('tbody .animate-pulse').first().waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
      if (action) await action(page);
      await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(OUT, `${file}.png`) });
      done += 1;
      console.log('  ok  ', file);
    } catch (e) {
      console.log('  FAIL', file, String(e.message).split('\n')[0]);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
console.log(`${done} screenshot(s) in ${OUT}`);
