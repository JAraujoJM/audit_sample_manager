/**
 * Notify — the app's emails.
 * --------------------------
 * The app BUILDS an email (subject, HTML, plain text, recipients) and QUEUES it: one row in the
 * Data tab Email_Outbox. It never sends. The emails leave from the team's service account
 * (finops.automations@jumia.com): a small separate script bound to the Data spreadsheet
 * (mailer/Mailer.js — its own Apps Script project, NOT pushed with this one) runs every minute
 * under that account, sends the queued rows and writes back sent / failed on the row. So this
 * project needs no mail permission, and the outbox is the send log.
 *
 * First email: "new request" (30 Nov 2026) — queued by finalizeRun_ once the request is stored,
 * according to the switch of the New request window: 'all' = reviewer + auditors (To), the audit
 * mailbox + the creator (Cc); 'me' = the same email only to whoever created it, marked as a test.
 * A mail problem never blocks the creation of a request (announceRequest_ catches and logs).
 *
 * Rules for every email of the app:
 *  - No AI output, no comment, no seller / customer name, no evidence: counts, references, dates,
 *    people and a link. The same segregation as the dashboard — an email can be forwarded.
 *  - Email-client HTML: tables + inline styles only (no <style>, no CSS variables, no web fonts);
 *    the logo travels as an inline image (cid:jumia), never a remote URL.
 *  - Every email has a plain-text body carrying the same facts.
 *  - A "test" email (sent only to the person who triggered it) says so at the top and lists who
 *    would have received it.
 *  - Recipients are @jumia.com only: any other address is left out and named in the log (the
 *    sender refuses them too).
 */
var NOTIFY = {
  appName:   'Audit Samples Manager',
  sender:    'finops.automations@jumia.com',     // the account the emails should leave from
  auditList: 'audit@jumia.com',                  // always informed of a new request
  // Palette = the app's (Index.html): text, greys, the orange of the chrome, state tints.
  c: { bg: '#F5F5F7', card: '#FFFFFF', text: '#1D1D1F', text2: '#6E6E73', text3: '#86868B', sep: '#E8E8ED',
       orange: '#FF6700', orangeDk: '#E05A00', orangeLt: '#FFF3E6', amber: '#9A6B00', amberLt: '#F7EFDA' },
  font: "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif",
  mono: "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace"
};

function notifyEsc_(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
/** '2026-12-11' (or a Date) → '11 Dec 2026'. Built by hand so it never depends on a locale. */
function notifyDate_(v, tz) {
  var s = toDateStr_(v, tz || 'UTC'), m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
  if (!m) return '';
  return Number(m[3]) + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1] + ' ' + m[1];
}
function notifyEmails_(s) {
  var seen = {}, out = [];
  String(s || '').split(/[;,\s]+/).forEach(function (e) { e = e.trim().toLowerCase(); if (e && e.indexOf('@') > 0 && !seen[e]) { seen[e] = true; out.push(e); } });
  return out;
}
function notifyPlural_(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }

/**
 * Everything the "new request" email says, read from the stored rows (so the email can never say
 * something the app does not show). Pure data — no HTML.
 */
function newRequestFacts_(requestId, now) {
  var ds = dataSs_(), tz = Session.getScriptTimeZone() || 'UTC';
  var req = readObjects_(ds, 'Requests').filter(function (r) { return String(r.request_id) === String(requestId); })[0];
  if (!req) throw new Error('Request not found.');
  var lines = readObjects_(ds, 'Sample_Lines').filter(function (l) { return String(l.request_id) === String(requestId); });
  var asgs = readObjects_(ds, 'Assignments').filter(function (a) { return String(a.request_id) === String(requestId); });
  var isSys = function (a) { return parseJson_(a.detail_json).kind === 'system'; };

  var found = lines.filter(function (l) { return String(l.status) !== 'not_found'; });
  var notFound = lines.filter(function (l) { return String(l.status) === 'not_found'; });
  var human = asgs.filter(function (a) { return !isSys(a); }), system = asgs.filter(isSys);

  // By country: samples and tasks.
  var byCo = {}, coOf = {};
  found.forEach(function (l) {
    var k = String(l.company || '—'); coOf[l.line_id] = k;
    byCo[k] = byCo[k] || { company: k, country: companyCountry_(k).name, samples: 0, tasks: 0, recon: 0 };
    byCo[k].samples++;
  });
  asgs.forEach(function (a) { var c = byCo[coOf[a.line_id]]; if (c) { if (isSys(a)) c.recon++; else c.tasks++; } });
  var companies = Object.keys(byCo).map(function (k) { return byCo[k]; })
    .sort(function (a, b) { return a.country.localeCompare(b.country) || a.company.localeCompare(b.company); });

  // What has to be collected: one row per kind of task.
  var byType = {}, order = [];
  asgs.forEach(function (a) {
    var k = String(a.evidence_type || 'Task');
    if (!byType[k]) { byType[k] = { evidence: k, tasks: 0, system: isSys(a) }; order.push(k); }
    byType[k].tasks++;
  });
  var evidence = order.map(function (k) { return byType[k]; }).sort(function (a, b) { return (a.system ? 1 : 0) - (b.system ? 1 : 0) || b.tasks - a.tasks; });

  var due = toDateStr_(req.due_date, tz), today = Utilities.formatDate(now || new Date(), tz, 'yyyy-MM-dd'), daysLeft = null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(due)) daysLeft = Math.round((Date.parse(due + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);

  var appUrl = String(getSetting('app_url') || '').trim();
  if (!appUrl) { try { appUrl = ScriptApp.getService().getUrl() || ''; } catch (e) { appUrl = ''; } }

  return {
    requestId: String(req.request_id), stream: String(req.title || ''), ref: String(req.request_ref || '').trim(),
    period: String(req.period || ''), periodStart: toDateStr_(req.period_start, tz), periodEnd: toDateStr_(req.period_end, tz),
    due: due, dueText: notifyDate_(due, tz), daysLeft: daysLeft,
    createdBy: String(req.created_by || '').toLowerCase(), createdText: notifyDate_(req.created_at, tz),
    reviewer: String(req.reviewer_email || '').trim().toLowerCase(), auditors: notifyEmails_(req.auditor_email),
    samples: lines.length, found: found.length, notFound: notFound.map(function (l) { return String(l.document_no); }),
    tasks: human.length, recon: system.length,
    companies: companies, evidence: evidence, appUrl: appUrl
  };
}

/**
 * Who gets the "new request" email. To = the people who act on it (reviewer, auditors); Cc = the
 * audit mailbox and whoever created the request, unless they are already on the To line.
 * mode 'all' → everybody; mode 'me' → only `me` (a test: same email, a banner on top).
 */
function newRequestRecipients_(f, mode, me) {
  var to = [], cc = [], seen = {};
  var add = function (list, e) { e = String(e || '').trim().toLowerCase(); if (e && !seen[e]) { seen[e] = true; list.push(e); } };
  if (f.reviewer) add(to, f.reviewer);
  f.auditors.forEach(function (a) { add(to, a); });
  add(cc, NOTIFY.auditList);
  add(cc, f.createdBy);
  var intended = { to: to, cc: cc };
  if (mode !== 'all') return { to: [String(me || f.createdBy).toLowerCase()], cc: [], test: true, intended: intended };
  return { to: to, cc: cc, test: false, intended: intended };
}

/** The email itself: { subject, html, text, to, cc, test }. `me` = who triggered it. */
function newRequestEmail_(requestId, mode, me, now) {
  var f = newRequestFacts_(requestId, now), r = newRequestRecipients_(f, mode, me);
  var name = f.ref || f.stream;
  var subject = (r.test ? '[TEST] ' : '') + 'New audit request — ' + name + (f.ref && f.stream && f.ref.indexOf(f.stream) === -1 ? ' · ' + f.stream : '') +
                (f.period ? ' · ' + f.period : '') + (f.dueText ? ' · due ' + f.dueText : '');
  return { subject: subject, html: newRequestHtml_(f, r), text: newRequestText_(f, r), to: r.to, cc: r.cc, test: r.test, facts: f };
}

/* ------------------------------ HTML ------------------------------ */
function newRequestHtml_(f, r) {
  var C = NOTIFY.c, E = notifyEsc_, F = 'font-family:' + NOTIFY.font + ';';
  var short = function (e) { return E(String(e).replace(/@jumia\.com$/i, '')); };
  var people = function (list) { return list.map(function (e) { return '<a href="mailto:' + E(e) + '" style="color:' + C.text + ';text-decoration:none;">' + E(e) + '</a>'; }).join('<br>'); };
  var name = f.ref || f.stream;

  var lead = '<b>' + short(f.createdBy) + '</b> created this request on ' + E(f.createdText) + '. ' +
    notifyPlural_(f.found, 'sample is', 'samples are') + ' ready for evidence collection' +
    (f.notFound.length ? ', ' + f.notFound.length + ' could not be found in the source data' : '') + '.';

  // --- three figures ---
  var tile = function (big, label, sub) {
    return '<td width="33%" valign="top" style="padding:14px 16px;background:' + C.bg + ';border-radius:10px;">' +
      '<div style="' + F + 'font-size:11px;color:' + C.text3 + ';letter-spacing:.02em;">' + label + '</div>' +
      '<div style="' + F + 'font-size:22px;font-weight:600;color:' + C.text + ';line-height:30px;">' + big + '</div>' +
      '<div style="' + F + 'font-size:12px;color:' + C.text2 + ';">' + (sub || '&nbsp;') + '</div></td>';
  };
  var gap = '<td width="10" style="font-size:0;line-height:0;">&nbsp;</td>';
  var dueSub = f.daysLeft === null ? '' : f.daysLeft > 1 ? 'in ' + f.daysLeft + ' days' : f.daysLeft === 1 ? 'tomorrow' : f.daysLeft === 0 ? 'today' : Math.abs(f.daysLeft) + ' days ago';
  var tiles = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
    tile(String(f.samples), 'SAMPLES', f.notFound.length ? f.notFound.length + ' not found' : 'all found') + gap +
    tile(String(f.tasks), 'TASKS TO COLLECT', f.recon ? '+ ' + notifyPlural_(f.recon, 'reconciliation') + ' by the app' : 'to be assigned to preparers') + gap +
    tile(E(f.dueText || '—'), 'DUE DATE', dueSub) + '</tr></table>';

  // --- details ---
  var row = function (k, v) {
    return '<tr><td width="150" valign="top" style="' + F + 'padding:9px 0;border-bottom:1px solid ' + C.sep + ';font-size:13px;color:' + C.text2 + ';">' + k + '</td>' +
      '<td valign="top" style="' + F + 'padding:9px 0;border-bottom:1px solid ' + C.sep + ';font-size:13px;color:' + C.text + ';">' + v + '</td></tr>';
  };
  var details = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">' +
    row('Stream', E(f.stream)) +
    (f.ref ? row('PBC request', E(f.ref)) : '') +
    row('Period', E(f.period) + (f.periodStart ? ' <span style="color:' + C.text3 + ';">· ' + E(notifyDate_(f.periodStart)) + ' to ' + E(notifyDate_(f.periodEnd)) + ' (end excluded)</span>' : '')) +
    row('Reviewer', f.reviewer ? people([f.reviewer]) : '<span style="color:' + C.text3 + ';">not set</span>') +
    row(f.auditors.length > 1 ? 'Auditors' : 'Auditor', people(f.auditors)) +
    row('Created by', people([f.createdBy])) +
    '</table>';

  // --- tables ---
  var th = function (t, right) { return '<th align="' + (right ? 'right' : 'left') + '" style="' + F + 'padding:0 0 7px;border-bottom:1px solid ' + C.sep + ';font-size:11px;font-weight:500;color:' + C.text3 + ';">' + t + '</th>'; };
  var td = function (t, right, bold) { return '<td align="' + (right ? 'right' : 'left') + '" style="' + F + 'padding:8px 0;border-bottom:1px solid ' + C.sep + ';font-size:13px;color:' + C.text + ';' + (bold ? 'font-weight:600;' : '') + '">' + t + '</td>'; };
  var h2 = function (t) { return '<div style="' + F + 'font-size:13px;font-weight:600;color:' + C.text + ';padding:26px 0 10px;">' + t + '</div>'; };
  var pill = '<span style="' + F + 'font-size:10.5px;color:' + C.text2 + ';background:' + C.bg + ';border-radius:6px;padding:2px 7px;margin-left:6px;">by the app</span>';

  var evidence = h2('What has to be collected') +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' + th('Evidence') + th('Who') + th('Tasks', true) + '</tr>' +
    f.evidence.map(function (e) { return '<tr>' + td(E(e.evidence) + (e.system ? pill : '')) + td(e.system ? 'Reviewer' : 'Preparer') + td(String(e.tasks), true) + '</tr>'; }).join('') + '</table>';

  var countries = f.companies.length < 2 ? '' : h2('By country') +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' + th('Country') + th('Entity') + th('Samples', true) + th('Tasks', true) + '</tr>' +
    f.companies.map(function (c) { return '<tr>' + td(E(c.country)) + td('<span style="font-family:' + NOTIFY.mono + ';font-size:12px;color:' + C.text2 + ';">' + E(c.company) + '</span>') + td(String(c.samples), true) + td(String(c.tasks), true) + '</tr>'; }).join('') +
    '<tr>' + td('Total', false, true) + td('') + td(String(f.found), true, true) + td(String(f.tasks), true, true) + '</tr></table>';

  var nf = !f.notFound.length ? '' :
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:22px;"><tr><td style="' + F + 'padding:12px 16px;background:' + C.amberLt + ';border-radius:10px;font-size:13px;color:' + C.amber + ';line-height:19px;">' +
    '<b>' + notifyPlural_(f.notFound.length, 'sample') + ' not found in the source data</b> for the selected period — to confirm with the auditors:<br>' +
    '<span style="font-family:' + NOTIFY.mono + ';font-size:12px;">' + f.notFound.slice(0, 12).map(E).join(', ') + (f.notFound.length > 12 ? ' and ' + (f.notFound.length - 12) + ' more' : '') + '</span></td></tr></table>';

  var button = !f.appUrl ? '' :
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:26px;"><tr><td bgcolor="' + C.orange + '" style="border-radius:8px;">' +
    '<a href="' + E(f.appUrl) + '" style="' + F + 'display:inline-block;padding:11px 22px;font-size:14px;font-weight:600;color:#FFFFFF;text-decoration:none;">Open ' + E(NOTIFY.appName) + '</a></td></tr></table>';

  var banner = !r.test ? '' :
    '<tr><td style="' + F + 'padding:12px 32px;background:' + C.amberLt + ';border-radius:12px 12px 0 0;font-size:12.5px;color:' + C.amber + ';line-height:18px;">' +
    '<b>Test — sent only to you.</b> With notifications switched on, this email goes to ' + r.intended.to.map(E).join(', ') +
    (r.intended.cc.length ? ' (copy: ' + r.intended.cc.map(E).join(', ') + ')' : '') + '.</td></tr>';

  var footer = '<div style="' + F + 'font-size:11.5px;color:' + C.text3 + ';line-height:17px;">' +
    'Automated message from ' + E(NOTIFY.appName) + ' · Jumia FinOps. ' +
    'Questions:<a href="mailto:' + E(NOTIFY.auditList) + '" style="color:' + C.text3 + ';">' + E(NOTIFY.auditList) + '</a>.<br>Request ' + E(f.requestId) + ' · internal use only.</div>';

  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
    '<body style="margin:0;padding:0;background:' + C.bg + ';">' +
    '<div style="display:none;max-height:0;overflow:hidden;font-size:1px;color:' + C.bg + ';">' + E(f.stream + ' · ' + f.period + ' · ' + notifyPlural_(f.samples, 'sample') + (f.dueText ? ' · due ' + f.dueText : '')) + '</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:' + C.bg + ';"><tr><td align="center" style="padding:28px 12px;">' +
    '<table role="presentation" width="640" cellpadding="0" cellspacing="0" border="0" style="width:640px;max-width:100%;background:' + C.card + ';border-radius:12px;">' +
    banner +
    '<tr><td style="padding:22px 32px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
      '<td align="left"><img src="cid:jumia" width="104" height="31" alt="Jumia" style="display:block;border:0;"></td>' +
      '<td align="right" style="' + F + 'font-size:12px;color:' + C.text3 + ';">' + E(NOTIFY.appName) + '</td></tr></table></td></tr>' +
    '<tr><td style="padding:16px 32px 0;"><div style="height:2px;line-height:2px;font-size:0;background:' + C.orange + ';border-radius:2px;">&nbsp;</div></td></tr>' +
    '<tr><td style="padding:24px 32px 0;">' +
      '<div style="' + F + 'font-size:11px;font-weight:600;letter-spacing:.06em;color:' + C.orangeDk + ';">NEW AUDIT REQUEST</div>' +
      '<div style="' + F + 'font-size:22px;font-weight:600;color:' + C.text + ';line-height:29px;padding-top:6px;">' + E(name) + '</div>' +
      '<div style="' + F + 'font-size:13.5px;color:' + C.text2 + ';padding-top:3px;">' + E([f.ref ? f.stream : '', f.period].filter(Boolean).join(' · ')) + '</div>' +
      '<div style="' + F + 'font-size:14px;color:' + C.text + ';line-height:21px;padding:16px 0 18px;">' + lead + '</div>' +
      tiles +
    '</td></tr>' +
    '<tr><td style="padding:18px 32px 0;">' + details + evidence + countries + nf + button + '</td></tr>' +
    '<tr><td style="padding:26px 32px 26px;"><div style="border-top:1px solid ' + C.sep + ';padding-top:14px;">' + footer + '</div></td></tr>' +
    '</table></td></tr></table></body></html>';
}

/* ------------------------------ plain text ------------------------------ */
function newRequestText_(f, r) {
  var L = [];
  if (r.test) L.push('TEST - sent only to you. With notifications switched on, this email goes to ' + r.intended.to.join(', ') + (r.intended.cc.length ? ' (copy: ' + r.intended.cc.join(', ') + ')' : '') + '.', '');
  L.push('NEW AUDIT REQUEST', f.ref || f.stream, [f.ref ? f.stream : '', f.period].filter(Boolean).join(' - '), '');
  L.push(f.createdBy + ' created this request on ' + f.createdText + '.', '');
  L.push('Samples: ' + f.samples + (f.notFound.length ? ' (' + f.notFound.length + ' not found)' : ''));
  L.push('Tasks to collect: ' + f.tasks + (f.recon ? ' (+ ' + notifyPlural_(f.recon, 'reconciliation') + ' by the app)' : ''));
  L.push('Due date: ' + (f.dueText || '-'));
  L.push('Period: ' + f.period + (f.periodStart ? ' (' + f.periodStart + ' to ' + f.periodEnd + ', end excluded)' : ''));
  L.push('Reviewer: ' + (f.reviewer || 'not set'), 'Auditor(s): ' + f.auditors.join(', '), '');
  L.push('What has to be collected:');
  f.evidence.forEach(function (e) { L.push('  ' + e.tasks + ' x ' + e.evidence + ' - ' + (e.system ? 'by the app, for the reviewer' : 'preparer')); });
  if (f.companies.length > 1) { L.push('', 'By country:'); f.companies.forEach(function (c) { L.push('  ' + c.country + ' (' + c.company + '): ' + notifyPlural_(c.samples, 'sample') + ', ' + notifyPlural_(c.tasks, 'task')); }); }
  if (f.notFound.length) L.push('', 'Not found in the source data: ' + f.notFound.slice(0, 12).join(', ') + (f.notFound.length > 12 ? ' and ' + (f.notFound.length - 12) + ' more' : ''));
  if (f.appUrl) L.push('', 'Open ' + NOTIFY.appName + ': ' + f.appUrl);
  L.push('', 'Automated message from ' + NOTIFY.appName + ' - Jumia FinOps. Questions: ' + NOTIFY.auditList + '. Request ' + f.requestId + '.');
  return L.join('\n');
}

/* ------------------------------ the outbox ------------------------------ */
/**
 * Data tab Email_Outbox: one row per email. The app appends a row with status 'queued'; the
 * sender (mailer/Mailer.js, under finops.automations) is the only one that changes a row
 * afterwards — status sending → sent | queued (retry) | failed | check, attempts, attempt_at,
 * sent_at, sent_by, error. Rows are never deleted. Never read through the cache (UNCACHED_TABS_).
 * The column names are the contract with the sender: renaming one breaks it.
 */
var NOTIFY_TAB_      = 'Email_Outbox';
var NOTIFY_CELL_MAX_ = 45000;              // a cell holds 50,000 characters; the HTML is spread over html, html_2, html_3
var NOTIFY_STALL_MS_ = 10 * 60 * 1000;     // a row still 'queued' after this = the sender is not running
var NOTIFY_ADDR_     = /^[a-z0-9._%+-]+@jumia\.com$/i;

function notifyOutbox_() {
  var ss = dataSs_(), sh = ss.getSheetByName(NOTIFY_TAB_);
  if (!sh) {
    var H = SCHEMA.data[NOTIFY_TAB_];
    sh = ss.insertSheet(NOTIFY_TAB_);
    sh.getRange(1, 1, 1, H.length).setValues([H]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** How many emails have been waiting for the sender for more than NOTIFY_STALL_MS_. */
function notifyStalled_(sh, nowMs) {
  var n = sh.getLastRow() - 1;
  if (n < 1) return 0;
  var hdr = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  var cs = hdr.indexOf('status'), cq = hdr.indexOf('queued_at');
  if (cs === -1 || cq === -1) return 0;
  var st = sh.getRange(2, cs + 1, n, 1).getValues(), at = sh.getRange(2, cq + 1, n, 1).getValues(), stalled = 0;
  for (var i = 0; i < n; i++) {
    if (String(st[i][0]).trim() !== 'queued') continue;
    var t = at[i][0] instanceof Date ? at[i][0].getTime() : Date.parse(String(at[i][0]));
    if (!isNaN(t) && nowMs - t > NOTIFY_STALL_MS_) stalled++;
  }
  return stalled;
}

/**
 * Queue one email. mail = { subject, html, text, to[], cc[] }; meta = { kind, requestId, mode,
 * by, replyTo }. Returns { emailId, to, cc, skipped, stalled }. Throws when nothing can be queued.
 */
function queueEmail_(mail, meta) {
  meta = meta || {};
  var seen = {}, skipped = [];
  var clean = function (list) {
    return (list || []).map(function (e) { return String(e || '').trim().toLowerCase(); }).filter(function (e) {
      if (!e || seen[e]) return false;
      seen[e] = true;
      if (!NOTIFY_ADDR_.test(e)) { skipped.push(e); return false; }
      return true;
    });
  };
  var to = clean(mail.to), cc = clean(mail.cc);
  if (!to.length && cc.length) { to = cc; cc = []; }
  if (!to.length) throw new Error('No @jumia.com recipient for this email' + (skipped.length ? ' (left out: ' + skipped.join(', ') + ')' : '') + '.');
  var html = String(mail.html || '');
  if (html.length > 3 * NOTIFY_CELL_MAX_) throw new Error('The email is too long to be queued (' + html.length + ' characters).');
  var replyTo = String(meta.replyTo || '').trim().toLowerCase();

  var sh = notifyOutbox_(), stalled = notifyStalled_(sh, Date.now()), id = newId_('EML');
  appendObject_(dataSs_(), NOTIFY_TAB_, {
    email_id: id, queued_at: nowIso_(), kind: meta.kind || '', request_id: meta.requestId || '', mode: meta.mode || '',
    requested_by: meta.by || '', to: to.join(', '), cc: cc.join(', '), reply_to: NOTIFY_ADDR_.test(replyTo) ? replyTo : '',
    subject: sheetText_(mail.subject), text: sheetText_(mail.text),
    html: html.slice(0, NOTIFY_CELL_MAX_), html_2: html.slice(NOTIFY_CELL_MAX_, 2 * NOTIFY_CELL_MAX_), html_3: html.slice(2 * NOTIFY_CELL_MAX_),
    status: 'queued', attempts: 0, attempt_at: '', sent_at: '', sent_by: '', error: ''
  });
  return { emailId: id, to: to, cc: cc, skipped: skipped, stalled: stalled };
}

/**
 * The "new request" email, queued. mode 'all' | 'me'; anything else = no email (a browser tab
 * opened before the switch existed sends no mode, and must not announce anything by surprise).
 * Never throws: the request exists whatever happens to its email.
 * Returns { status: 'none' | 'queued' | 'failed', test, to, cc, skipped, stalled, emailId, error }.
 */
function announceRequest_(requestId, mode) {
  mode = mode === 'all' ? 'all' : mode === 'me' ? 'me' : '';
  if (!mode || !requestId) return { status: 'none' };
  try {
    var me = String(Session.getActiveUser().getEmail() || '').toLowerCase();
    var mail = newRequestEmail_(requestId, mode, me);
    var q = queueEmail_(mail, { kind: 'new_request', requestId: requestId, mode: mode, by: me, replyTo: mail.facts.createdBy });
    logActivity('EMAIL_QUEUED', 'request', requestId,
      'New request email' + (mail.test ? ' (test — only to its creator)' : '') + ' → to: ' + q.to.join(', ') +
      (q.cc.length ? '; cc: ' + q.cc.join(', ') : '') + (q.skipped.length ? '; left out (not @jumia.com): ' + q.skipped.join(', ') : '') + ' [' + q.emailId + ']');
    return { status: 'queued', test: mail.test, to: q.to, cc: q.cc, skipped: q.skipped, stalled: q.stalled, emailId: q.emailId };
  } catch (e) {
    logActivity('EMAIL_QUEUE_FAILED', 'request', requestId, String(e && e.message || e));
    return { status: 'failed', error: String(e && e.message || e) };
  }
}

/* ------------------------------ admin (editor) ------------------------------ */
/** Queue the "new request" email of an existing request again. mode 'me' (default: a test to yourself) | 'all'. */
function sendRequestEmail(requestId, mode) {
  requireRole_([ROLES.ADMIN]);
  var out = announceRequest_(String(requestId || ''), mode === 'all' ? 'all' : 'me');
  Logger.log(JSON.stringify(out));
  return out;
}

/** The outbox at a glance: emails by status, how many are stuck, the last ten (no body). */
function emailOutboxStatus() {
  requireRole_([ROLES.ADMIN]);
  var sh = dataSs_().getSheetByName(NOTIFY_TAB_);
  if (!sh || sh.getLastRow() < 2) { Logger.log('Email_Outbox is empty.'); return { total: 0, byStatus: {}, stalled: 0, last: [] }; }
  var values = sh.getDataRange().getValues(), hdr = values[0].map(String), byStatus = {}, rows = [];
  var keep = ['email_id', 'queued_at', 'kind', 'request_id', 'mode', 'to', 'cc', 'subject', 'status', 'attempts', 'sent_at', 'sent_by', 'error'];
  for (var r = 1; r < values.length; r++) {
    var o = {};
    keep.forEach(function (k) { var c = hdr.indexOf(k), v = c === -1 ? '' : values[r][c]; o[k] = v instanceof Date ? v.toISOString() : v; });
    byStatus[o.status || '(blank)'] = (byStatus[o.status || '(blank)'] || 0) + 1;
    rows.push(o);
  }
  var out = { total: rows.length, byStatus: byStatus, stalled: notifyStalled_(sh, Date.now()), last: rows.slice(-10) };
  Logger.log(JSON.stringify(out, null, 1));
  return out;
}
