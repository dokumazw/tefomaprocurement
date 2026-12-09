/**
 * RFQ clarifications check — a supplier asks about an RFQ, procurement answers.
 *
 * Takes a fresh requisition through to a published RFQ with three invited
 * suppliers, then checks the rules:
 *   - an invited supplier can ask; an uninvited one is refused
 *   - a shared answer reaches the other invited suppliers without naming the asker
 *   - a private answer reaches only the asker
 *   - procurement sees which RFQs have questions waiting
 *   - a specification question flags the requisition
 *   - nobody can ask once the RFQ has closed; procurement can still answer
 *
 * Prerequisites: the unit seeded (`npm run seed:all -w api -- --sbu DOKUMA`),
 * OTP_EXPOSE_IN_RESPONSE=true, and the API running.
 *
 * Run: node api/src/scripts/check-clarifications.mjs http://localhost:3001 --sbu DOKUMA
 *
 * Creates its own requisition and RFQ (named with a run id) and changes nothing else.
 */
const args = process.argv.slice(2);
const sbuIndex = args.indexOf('--sbu');
const SBU = sbuIndex === -1 ? null : args[sbuIndex + 1];
const baseArg = args.find((a) => a.startsWith('http'));
const BASE = (baseArg || 'http://localhost:3001').replace(/\/$/, '');
const API = `${BASE}/api`;
const PASSWORD = 'Admin@123';

const USERS = {
  endUser: 'james@fossilzim.com',
  hod: 'mac@fossilzim.com',
  stores: 'alfred@fossilzim.com',
  procurement: 'macdonald@fossilzim.com'
};
/** Seeded ICT suppliers: the first three are invited, one of the rest is not. */
const INVITED_EMAILS = ['ict.hw@techzone.co.zw', 'ict.sw@codebridge.co.zw', 'ict.maint@profix.co.zw'];
const OTHER_EMAILS = ['ict.radio@radiocom.co.zw', 'ict.telecom@netlink.co.zw', 'ict.calib@precisioncal.co.zw'];

const log = { pass: 0, fail: 0, steps: [] };

function step(name, ok, detail = '') {
  log.steps.push({ name, ok, detail });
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

/** Stops the run with what went wrong; later steps depend on this one. */
function must(name, ok, detail) {
  step(name, ok, detail);
  if (!ok) throw new Error(`Cannot continue after: ${name}`);
}

const msg = (r) => `${r.status} ${r.data?.message || ''}`.trim();

async function answeredNotices(token, rfqId) {
  const r = await api('GET', '/notifications?limit=100', token);
  return (r.data?.data || []).filter(
    (n) => n.type === 'rfq_clarification_answered' && String(n.entityId) === String(rfqId)
  );
}

async function main() {
  console.log('\n=== RFQ clarifications check ===');
  console.log(`Target: ${BASE}${SBU ? ` (unit ${SBU})` : ''}\n`);

  if (!(await waitForApi())) {
    console.error('API not reachable.');
    process.exit(1);
  }
  step('API health check', true);

  const runId = `${Date.now()}`;
  const tokens = {
    endUser: await login(USERS.endUser),
    hod: await login(USERS.hod),
    stores: await login(USERS.stores),
    procurement: await login(USERS.procurement)
  };
  step('Staff signed in', true);

  // ─── A fresh requisition through to procurement ───
  console.log('\n--- Requisition to RFQ ---');
  const itemDescription = `Clarification-check item ${runId}`;
  const pr = await api('POST', '/department/requisitions', tokens.endUser, {
    title: `Clarification check ${runId}`,
    workOrder: `WO-CLAR-${runId.slice(-6)}`,
    justification: 'Automated check of RFQ clarifications',
    items: [
      {
        description: itemDescription,
        category: 'ICT-HW',
        quantity: 4,
        unit: 'Each',
        estimatedUnitPrice: 120
      }
    ]
  });
  must('Requisition created', pr.status === 201 || pr.status === 200, msg(pr));
  const prId = pr.data.data._id;

  const submit = await api('PUT', `/department/requisitions/${prId}/submit`, tokens.endUser);
  must('Requisition submitted', submit.ok, msg(submit));

  const approve = await api('PUT', `/department/requisitions/${prId}/approve`, tokens.hod, {
    comments: 'Approved for the clarifications check',
    budgetOverrideReason: 'Automated check on the dev unit'
  });
  must('Department head approved', approve.ok, msg(approve));

  const forward = await api('PUT', `/stores/purchase-requisitions/${prId}/forward`, tokens.stores, {
    notes: 'Not in stock; forwarded for the clarifications check'
  });
  must('Stores forwarded to procurement', forward.ok, msg(forward));

  const accept = await api('PUT', `/procurement/requisitions/${prId}/accept`, tokens.procurement, {
    comments: 'Accepted for the clarifications check'
  });
  must('Procurement accepted', accept.ok, msg(accept));

  const suppliersRes = await api('GET', '/procurement/suppliers?status=active&limit=100', tokens.procurement);
  const suppliers = suppliersRes.data?.data || [];
  const byEmail = new Map(suppliers.map((s) => [s.user?.email, s]));
  const invited = INVITED_EMAILS.map((e) => byEmail.get(e)).filter(Boolean);
  must('Three seeded suppliers are active', invited.length === 3, `${invited.length} of 3 found`);
  const outsiderEmail = OTHER_EMAILS.find((e) => byEmail.has(e));
  must('An uninvited seeded supplier is active', !!outsiderEmail, outsiderEmail || 'none found');

  const deadline = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
  const rfqRes = await api('POST', '/procurement/rfqs', tokens.procurement, {
    title: `Clarification check RFQ ${runId}`,
    purchaseRequisitionId: prId,
    supplierIds: invited.map((s) => s._id),
    submissionDeadline: deadline,
    status: 'open',
    items: [{ description: itemDescription, quantity: 4, unit: 'Each', categoryName: 'ICT Hardware' }]
  });
  must('RFQ published to three suppliers', rfqRes.status === 201 || rfqRes.status === 200, msg(rfqRes));
  const rfq = rfqRes.data.data;
  const rfqId = rfq._id;
  const lineId = rfq.items?.[0]?._id;
  console.log(`  RFQ ${rfq.rfqNumber}`);

  const [askerSup, otherSup, thirdSup] = invited;
  const supTokens = {
    asker: await login(INVITED_EMAILS[0]),
    other: await login(INVITED_EMAILS[1]),
    third: await login(INVITED_EMAILS[2]),
    outsider: await login(outsiderEmail)
  };
  step('Suppliers signed in', true);

  // ─── Asking ───
  console.log('\n--- Asking ---');
  const badTopic = await api('POST', `/clarifications/rfqs/${rfqId}`, supTokens.asker, {
    topic: 'gossip',
    question: 'Is this allowed?'
  });
  step('A topic not on the list is refused', badTopic.status === 400 && !!badTopic.data?.errors?.topic, msg(badTopic));

  const badLine = await api('POST', `/clarifications/rfqs/${rfqId}`, supTokens.asker, {
    topic: 'quantity',
    rfqLineId: prId, // a real id, but not a line of this RFQ
    question: 'Which line is this?'
  });
  step('A line that is not on the RFQ is refused', badLine.status === 400, msg(badLine));

  const specQuestion = `Which processor generation is required? (${runId})`;
  const ask1 = await api('POST', `/clarifications/rfqs/${rfqId}`, supTokens.asker, {
    topic: 'specification',
    rfqLineId: lineId,
    question: specQuestion
  });
  must('Invited supplier asks a specification question', ask1.status === 201, msg(ask1));
  const q1 = ask1.data.data._id;

  const privateQuestion = `Can we deliver in two lots to our Bulawayo depot? (${runId})`;
  const ask2 = await api('POST', `/clarifications/rfqs/${rfqId}`, supTokens.asker, {
    topic: 'delivery',
    question: privateQuestion
  });
  must('The same supplier asks a second question', ask2.status === 201, msg(ask2));
  const q2 = ask2.data.data._id;

  const lateQuestion = `Is VAT included in the price? (${runId})`;
  const ask3 = await api('POST', `/clarifications/rfqs/${rfqId}`, supTokens.other, {
    topic: 'commercial',
    question: lateQuestion
  });
  must('Another invited supplier asks', ask3.status === 201, msg(ask3));
  const q3 = ask3.data.data._id;

  const outsiderAsk = await api('POST', `/clarifications/rfqs/${rfqId}`, supTokens.outsider, {
    topic: 'other',
    question: 'May I quote too?'
  });
  step('An uninvited supplier cannot ask', outsiderAsk.status === 404, msg(outsiderAsk));
  const outsiderRead = await api('GET', `/clarifications/rfqs/${rfqId}`, supTokens.outsider);
  step('An uninvited supplier cannot read the questions', outsiderRead.status === 404, msg(outsiderRead));

  const staffAsk = await api('POST', `/clarifications/rfqs/${rfqId}`, tokens.procurement, {
    topic: 'other',
    question: 'Staff are not suppliers'
  });
  step('Staff cannot ask as a supplier', staffAsk.status === 403, msg(staffAsk));

  const supplierAnswer = await api('PUT', `/clarifications/rfqs/${rfqId}/${q1}/answer`, supTokens.asker, {
    answer: 'Answering myself',
    shared: true
  });
  step('A supplier cannot answer', supplierAnswer.status === 403, msg(supplierAnswer));

  // ─── Procurement sees what is waiting ───
  console.log('\n--- Procurement view ---');
  const waiting = await api('GET', '/clarifications/unanswered', tokens.procurement);
  step(
    'RFQ list marker counts the three waiting questions',
    waiting.ok && waiting.data?.data?.byRfq?.[rfqId] === 3,
    `byRfq=${waiting.data?.data?.byRfq?.[rfqId]}`
  );

  const staffList = await api('GET', `/clarifications/rfqs/${rfqId}/staff`, tokens.procurement);
  const staffItems = staffList.data?.data?.clarifications || [];
  step(
    'Procurement sees every question with who asked',
    staffList.ok &&
      staffItems.length === 3 &&
      staffItems.filter((c) => c.supplier?.companyName === askerSup.companyName).length === 2 &&
      staffList.data.data.unanswered === 3 &&
      staffList.data.data.canAnswer === true,
    `${staffItems.length} questions, ${staffList.data?.data?.unanswered} waiting`
  );

  const askedNotices = await api('GET', '/notifications?limit=100', tokens.procurement);
  const askedForRfq = (askedNotices.data?.data || []).filter(
    (n) => n.type === 'rfq_clarification_asked' && String(n.entityId) === String(rfqId)
  );
  step('Procurement was told about each question', askedForRfq.length === 3, `${askedForRfq.length} notices`);

  const reqRes = await api('GET', `/procurement/requisitions/${prId}`, tokens.procurement);
  const flags = reqRes.data?.data?.specFlags || [];
  const flag = flags.find((f) => f.source === 'supplier_query' && String(f.clarificationId) === String(q1));
  step(
    'The specification question flagged the requisition (needs the spec flag service)',
    !!flag,
    flag ? `line ${flag.lineId ? 'linked' : 'not linked'}` : `${flags.length} flags on the requisition`
  );

  // ─── A shared answer ───
  console.log('\n--- Shared answer ---');
  const emptyAnswer = await api('PUT', `/clarifications/rfqs/${rfqId}/${q1}/answer`, tokens.procurement, {
    answer: '   ',
    shared: true
  });
  step('An empty answer is refused', emptyAnswer.status === 400 && !!emptyAnswer.data?.errors?.answer, msg(emptyAnswer));

  const sharedAnswer = `Any current-generation processor is acceptable (${runId})`;
  const ans1 = await api('PUT', `/clarifications/rfqs/${rfqId}/${q1}/answer`, tokens.procurement, {
    answer: sharedAnswer,
    shared: true
  });
  must('Procurement answers for every invited supplier', ans1.ok, msg(ans1));

  const otherView = await api('GET', `/clarifications/rfqs/${rfqId}`, supTokens.other);
  const otherItems = otherView.data?.data?.clarifications || [];
  const seenShared = otherItems.find((c) => c._id === q1);
  step(
    'Another invited supplier sees the shared question and answer',
    !!seenShared && seenShared.answer === sharedAnswer && seenShared.mine === false,
    seenShared ? 'visible' : 'not visible'
  );
  const otherJson = JSON.stringify(otherView.data);
  step(
    "…without the asker's name or identity",
    !!seenShared &&
      !otherJson.includes(askerSup.companyName) &&
      !otherJson.includes(String(askerSup._id)) &&
      seenShared.supplier === undefined &&
      seenShared.askedAt === null,
    'no company name, supplier id or asked time in the response'
  );
  step(
    "…and not the asker's unanswered questions",
    !otherItems.some((c) => c._id === q2),
    `${otherItems.length} items visible`
  );

  const otherNotices = await answeredNotices(supTokens.other, rfqId);
  step(
    'The other suppliers were told, without naming the asker',
    otherNotices.length === 1 && !JSON.stringify(otherNotices).includes(askerSup.companyName),
    `${otherNotices.length} notice(s)`
  );

  const askerNotices = await answeredNotices(supTokens.asker, rfqId);
  step('The asker was told their question was answered', askerNotices.length === 1, `${askerNotices.length} notice(s)`);

  // ─── A private answer ───
  console.log('\n--- Private answer ---');
  const privateAnswer = `Yes, two lots are fine for your depot (${runId})`;
  const ans2 = await api('PUT', `/clarifications/rfqs/${rfqId}/${q2}/answer`, tokens.procurement, {
    answer: privateAnswer,
    shared: false
  });
  must('Procurement answers only the asker', ans2.ok, msg(ans2));

  const askerView = await api('GET', `/clarifications/rfqs/${rfqId}`, supTokens.asker);
  const askerPrivate = (askerView.data?.data?.clarifications || []).find((c) => c._id === q2);
  step(
    'The asker sees the private answer',
    !!askerPrivate && askerPrivate.answer === privateAnswer && askerPrivate.shared === false,
    askerPrivate ? 'visible' : 'not visible'
  );

  for (const [label, token] of [
    ['other invited supplier', supTokens.other],
    ['third invited supplier', supTokens.third]
  ]) {
    const view = await api('GET', `/clarifications/rfqs/${rfqId}`, token);
    const json = JSON.stringify(view.data);
    step(
      `The ${label} does not see the private question or answer`,
      view.ok && !json.includes(privateAnswer) && !json.includes(privateQuestion),
      `${(view.data?.data?.clarifications || []).length} items visible`
    );
  }
  const thirdNotices = await answeredNotices(supTokens.third, rfqId);
  step('The third supplier got no notice of the private answer', thirdNotices.length === 1, `${thirdNotices.length} notice(s) in all`);

  const stillWaiting = await api('GET', '/clarifications/unanswered', tokens.procurement);
  step(
    'The marker drops to the one question still waiting',
    stillWaiting.data?.data?.byRfq?.[rfqId] === 1,
    `byRfq=${stillWaiting.data?.data?.byRfq?.[rfqId]}`
  );

  // ─── After the RFQ closes ───
  console.log('\n--- After closing ---');
  const close = await api('PUT', `/procurement/rfqs/${rfqId}/close`, tokens.procurement);
  must('RFQ closed', close.ok, msg(close));

  const closedAsk = await api('POST', `/clarifications/rfqs/${rfqId}`, supTokens.third, {
    topic: 'other',
    question: 'One more thing?'
  });
  step('Asking after the RFQ closes is refused', closedAsk.status === 400, msg(closedAsk));

  const closedView = await api('GET', `/clarifications/rfqs/${rfqId}`, supTokens.third);
  step(
    'The supplier page says questions are closed',
    closedView.ok && closedView.data?.data?.canAsk === false && !!closedView.data?.data?.closedReason,
    closedView.data?.data?.closedReason || ''
  );

  const lateAnswer = await api('PUT', `/clarifications/rfqs/${rfqId}/${q3}/answer`, tokens.procurement, {
    answer: `Prices are to be quoted excluding VAT (${runId})`
  });
  step('Procurement can still answer after closing (until award)', lateAnswer.ok && lateAnswer.data?.data?.shared === true, msg(lateAnswer));

  const finalWaiting = await api('GET', '/clarifications/unanswered', tokens.procurement);
  step(
    'Nothing left waiting on this RFQ',
    finalWaiting.ok && finalWaiting.data?.data?.byRfq?.[rfqId] === undefined,
    `byRfq=${finalWaiting.data?.data?.byRfq?.[rfqId]}`
  );

  console.log(`\nRecords created: requisition ${pr.data.data.requisitionNumber || prId}, RFQ ${rfq.rfqNumber}`);
}

main()
  .catch((error) => {
    step('Run', false, error.message);
  })
  .finally(() => {
    console.log(`\n=== ${log.pass} passed, ${log.fail} failed ===\n`);
    process.exit(log.fail ? 1 : 0);
  });
