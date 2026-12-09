/**
 * Check, against a running API, what people see of the approval deadline and
 * that a person's cancellation of a requisition now leaves its notices and its
 * audit entry.
 *
 * Prerequisites: the unit seeded (npm run seed:all -w api -- --sbu DOKUMA) and
 * the API running with OTP_EXPOSE_IN_RESPONSE=true.
 *
 * Run: node src/scripts/check-approval-deadline-api.mjs http://localhost:3001 --sbu DOKUMA
 *
 * It raises its own requisitions (titles start "Approval deadline check") and
 * touches nothing else. It leaves one waiting on the department head and prints
 * its id, for check-approval-deadline-db.ts to take through the reminder, the
 * warning and the system's cancellation. Afterwards, pass that id back:
 *
 *      node src/scripts/check-approval-deadline-api.mjs <url> --sbu DOKUMA --system-cancelled <id>
 *
 * to check how the API shows a requisition the system cancelled.
 */
const args = process.argv.slice(2);
const argValue = (name) => {
  const index = args.indexOf(name);
  return index === -1 ? null : args[index + 1] || null;
};
const SBU = argValue('--sbu');
const SYSTEM_CANCELLED = argValue('--system-cancelled');
const baseArg = args.find((a) => a.startsWith('http'));
const BASE = (baseArg || 'http://localhost:3001').replace(/\/$/, '');
const API = `${BASE}/api`;
const PASSWORD = 'Admin@123';
const DAY_MS = 24 * 60 * 60 * 1000;
const MARKER = 'Approval deadline check';

// The seeded people the E2E run uses: an ICT end user, their department head,
// a procurement officer and the administrator.
const END_USER = 'james@fossilzim.com';
const HOD = 'mac@fossilzim.com';
const PROCUREMENT = 'macdonald@fossilzim.com';
const ADMIN = 'admin@fossilzim.com';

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

async function raiseAndSubmit(token, label) {
  const created = await api('POST', '/department/requisitions', token, {
    title: `${MARKER} ${label} ${Date.now()}`,
    justification: 'Raised by the approval deadline check; safe to ignore',
    items: [{ description: `Approval deadline check item ${Date.now()}`, category: 'ICT-HW', quantity: 1, unit: 'Each', estimatedUnitPrice: 10 }]
  });
  const id = created.data?.data?._id;
  const submitted = id ? await api('PUT', `/department/requisitions/${id}/submit`, token) : null;
  return { id, number: created.data?.data?.requisitionNumber, created, submitted };
}

const listOf = (response) => {
  const data = response?.data?.data;
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.notifications)) return data.notifications;
  if (Array.isArray(data?.logs)) return data.logs;
  return [];
};

async function checkSystemCancelled(id) {
  console.log(`\n--- A requisition the system cancelled (${id}) ---`);
  const endUser = await login(END_USER);
  const detail = await api('GET', `/department/requisitions/${id}`, endUser);
  const pr = detail.data?.data;
  step('requester can open it', detail.status === 200, detail.data?.message);
  step('its status is cancelled', pr?.status === 'cancelled', pr?.status);
  step('no person is named as cancelling it', !pr?.cancelledBy);
  const last = pr?.statusHistory?.[pr.statusHistory.length - 1];
  step('its last history entry is the system\'s', last?.action === 'cancelled' && last?.role === 'system' && !last?.by, JSON.stringify(last));
  step('the reason says why', /^Not approved within \d+ days?: cancelled automatically$/.test(pr?.cancellationReason || ''), pr?.cancellationReason);
  step('no deadline is shown any more', pr?.approvalDeadlineInfo === null, JSON.stringify(pr?.approvalDeadlineInfo));

  const notices = listOf(await api('GET', '/notifications?limit=200', endUser));
  step('requester was told it was cancelled automatically', notices.some((n) => n.type === 'requisition_auto_cancelled' && String(n.entityId) === String(id)));
  const hod = await login(HOD);
  const hodNotices = listOf(await api('GET', '/notifications?limit=200', hod));
  step('department head was told too', hodNotices.some((n) => n.type === 'requisition_auto_cancelled' && String(n.entityId) === String(id)));
}

async function main() {
  console.log(`\n=== Approval deadline — API check ===`);
  console.log(`Target: ${BASE}${SBU ? `  unit ${SBU}` : ''}\n`);

  if (!(await waitForApi())) {
    console.error('API not reachable.');
    process.exit(1);
  }
  step('API health check', true);

  if (SYSTEM_CANCELLED) {
    await checkSystemCancelled(SYSTEM_CANCELLED);
    console.log(`\n${log.pass} passed, ${log.fail} failed\n`);
    process.exit(log.fail === 0 ? 0 : 1);
  }

  const endUser = await login(END_USER);
  const hod = await login(HOD);
  const procurement = await login(PROCUREMENT);
  const admin = await login(ADMIN);

  // ─── The unit's days reach the screens ───
  console.log('\n--- Settings ---');
  const settings = await api('GET', '/admin/sbu-settings', admin);
  const policy = settings.data?.data?.approvalPolicy || {};
  step('admin settings carry the three day values', ['requisitionReminderDays', 'requisitionAutoCancelDays', 'requisitionCancelWarningDays'].every((k) => typeof policy[k] === 'number'), JSON.stringify({ r: policy.requisitionReminderDays, c: policy.requisitionAutoCancelDays, w: policy.requisitionCancelWarningDays }));
  step('admin settings carry the petty cash limit (number or null)', 'pettyCashLimitUsd' in policy && (policy.pettyCashLimitUsd === null || typeof policy.pettyCashLimitUsd === 'number'), String(policy.pettyCashLimitUsd));

  const meta = await api('GET', '/department/requisitions/cancellation-meta', endUser);
  const reasons = meta.data?.data?.reasons || [];
  step('cancellation reasons load', meta.status === 200 && reasons.length > 0);
  step('the system\'s reason is not offered to people', !reasons.some((r) => r.code === 'approval_timeout'));

  // ─── A requisition waiting on the head shows its cancellation date ───
  console.log('\n--- Waiting on the department head ---');
  const waiting = await raiseAndSubmit(endUser, 'waiting');
  step('end user raises and submits a requisition', waiting.created.status === 201 && waiting.submitted?.status === 200, waiting.submitted?.data?.message || waiting.created.data?.message);

  const detail = await api('GET', `/department/requisitions/${waiting.id}`, endUser);
  const info = detail.data?.data?.approvalDeadlineInfo;
  step('it is waiting on the department head', detail.data?.data?.status === 'pending_hod', detail.data?.data?.status);
  step('requester sees the deadline', Boolean(info), JSON.stringify(info));
  if (info && policy.requisitionAutoCancelDays > 0) {
    const span = new Date(info.cancelOn).getTime() - new Date(info.waitingSince).getTime();
    step(
      `cancellation date is ${policy.requisitionAutoCancelDays} days after submitting`,
      Math.abs(span - policy.requisitionAutoCancelDays * DAY_MS) < 1000,
      `${info.waitingSince} → ${info.cancelOn}`
    );
    step('waiting since is about now', Math.abs(Date.now() - new Date(info.waitingSince).getTime()) < 10 * 60 * 1000, info.waitingSince);
    step('nothing sent yet', !info.remindedAt && !info.warnedAt && info.overdue === false);
  } else if (info) {
    step('this unit does not cancel: no date', info.cancelOn === null);
  }
  const hodDetail = await api('GET', `/department/requisitions/${waiting.id}`, hod);
  step('department head sees the same date', hodDetail.data?.data?.approvalDeadlineInfo?.cancelOn === info?.cancelOn, hodDetail.data?.data?.approvalDeadlineInfo?.cancelOn);
  const procDetail = await api('GET', `/procurement/requisitions/${waiting.id}`, procurement);
  step('procurement sees the same date', procDetail.data?.data?.approvalDeadlineInfo?.cancelOn === info?.cancelOn, procDetail.data?.data?.approvalDeadlineInfo?.cancelOn);

  const refused = await api('PUT', `/department/requisitions/${waiting.id}/cancel`, endUser, {
    reasonCode: 'approval_timeout',
    comments: 'Trying to cancel as the system'
  });
  step('a person cannot cancel with the system\'s reason', refused.status === 400, `${refused.status} ${refused.data?.message || ''}`);

  // ─── A person's cancellation leaves its notices and audit entry ───
  console.log('\n--- Cancelled by a person ---');
  const cancel = await api('PUT', `/department/requisitions/${waiting.id}/cancel`, endUser, {
    reasonCode: 'no_longer_required',
    comments: 'Approval deadline check'
  });
  step('end user cancels their waiting requisition', cancel.status === 200, cancel.data?.message);
  const afterCancel = await api('GET', `/department/requisitions/${waiting.id}`, endUser);
  step('no deadline once cancelled', afterCancel.data?.data?.approvalDeadlineInfo === null);
  step('a person is named as cancelling it', Boolean(afterCancel.data?.data?.cancelledBy));

  // Notices are written before the cancel call answers; the emails follow on their own.
  const mine = listOf(await api('GET', '/notifications?limit=200', endUser));
  step('requester gets the cancellation notice', mine.some((n) => n.type === 'requisition_cancelled' && String(n.entityId) === String(waiting.id)));
  const procNotices = listOf(await api('GET', '/notifications?limit=200', procurement));
  step('procurement gets the cancellation notice', procNotices.some((n) => n.type === 'requisition_cancelled' && String(n.entityId) === String(waiting.id)));

  const audit = await api('GET', `/admin/audit-logs?action=cancel&entity=PurchaseRequisition&search=${encodeURIComponent(waiting.number || '')}&limit=50`, admin);
  const entries = listOf(audit);
  step('the cancellation is in the audit trail', entries.some((e) => String(e.entityId?._id || e.entityId) === String(waiting.id)), `${audit.status}, ${entries.length} entries`);

  // ─── One left waiting for the database check ───
  console.log('\n--- For the database check ---');
  const forDb = await raiseAndSubmit(endUser, 'system cancel');
  step('a second requisition is left waiting on the department head', forDb.submitted?.status === 200 && Boolean(forDb.id), forDb.number);
  console.log(`\nRequisition for check-approval-deadline-db.ts: ${forDb.id}`);

  console.log(`\n${log.pass} passed, ${log.fail} failed\n`);
  process.exit(log.fail === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error('Check failed:', error.message);
  process.exit(1);
});
