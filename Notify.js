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
 * Since 14 Dec 2026 it carries one attachment, execution_log.jsonl: the SQL gateway's own log lines of
 * the request's extractions, verbatim — the same text as Execution log/execution_log.jsonl of the audit
 * folder. The gateway writes a job's line a little after its result, so the email waits for the lines
 * (up to 20 s at creation, then in the background, one check a minute) and leaves when they are all
 * there; after 12 checks or 30 minutes it leaves with what there is and SAYS what is missing.
 *
 * Rules for every email of the app:
 *  - No AI output, no comment, no seller / customer name, no evidence: counts, references, dates,
 *    people and a link. The same segregation as the dashboard — an email can be forwarded.
 *    (The execution log attached to the "new request" email holds none of those either: ids, times,
 *    server / database, row counts, file names and hashes — the query appears only as its hash.)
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

/** The email itself: { subject, html, text, to, cc, test, attachment }. `me` = who triggered it.
 *  `log` = requestExecutionLog_()'s result: the email then says what is attached (or why nothing is)
 *  and carries it; without `log` the email does not mention an execution log at all. */
function newRequestEmail_(requestId, mode, me, now, log) {
  var f = newRequestFacts_(requestId, now), r = newRequestRecipients_(f, mode, me);
  f.log = notifyLogFacts_(log);
  var name = f.ref || f.stream;
  var subject = (r.test ? '[TEST] ' : '') + 'New audit request — ' + name + (f.ref && f.stream && f.ref.indexOf(f.stream) === -1 ? ' · ' + f.stream : '') +
                (f.period ? ' · ' + f.period : '') + (f.dueText ? ' · due ' + f.dueText : '');
  return { subject: subject, html: newRequestHtml_(f, r), text: newRequestText_(f, r), to: r.to, cc: r.cc, test: r.test, facts: f,
           attachment: (f.log && f.log.attached) ? { name: f.log.name, type: 'text/plain', text: f.log.text } : null };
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
  // The gateway's execution log: attached (how many extractions it covers), or why it is not.
  var lg = f.log, logRow = '', logBox = '';
  if (lg) {
    var grey = function (t) { return ' <span style="color:' + C.text3 + ';">· ' + t + '</span>'; };
    logRow = row('Execution log', lg.attached
      ? 'Attached: <span style="font-family:' + NOTIFY.mono + ';font-size:12px;">' + E(lg.name) + '</span>' +
        grey((lg.missing.length ? lg.found + ' of ' + notifyPlural_(lg.extractions, 'extraction') : notifyPlural_(lg.extractions, 'extraction')) + ', as logged by the SQL gateway')
      : '<span style="color:' + C.amber + ';">Not attached</span>' + grey(E(lg.why)));
    if (lg.missing.length || !lg.attached) {
      logBox = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:22px;"><tr><td style="' + F + 'padding:12px 16px;background:' + C.amberLt + ';border-radius:10px;font-size:13px;color:' + C.amber + ';line-height:19px;">' +
        (lg.attached
          ? '<b>The execution log attached is incomplete.</b> When this email was sent, the SQL gateway had not logged ' + lg.missing.length + ' of the ' + notifyPlural_(lg.extractions, 'extraction') + ' of this request.'
          : '<b>The execution log is not attached</b> — ' + E(lg.why) + '.') +
        ' The complete log is in the request\'s audit folder (Export, in the app).</td></tr></table>';
    }
  }
  var details = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">' +
    row('Stream', E(f.stream)) +
    (f.ref ? row('PBC request', E(f.ref)) : '') +
    row('Period', E(f.period) + (f.periodStart ? ' <span style="color:' + C.text3 + ';">· ' + E(notifyDate_(f.periodStart)) + ' to ' + E(notifyDate_(f.periodEnd)) + ' (end excluded)</span>' : '')) +
    row('Reviewer', f.reviewer ? people([f.reviewer]) : '<span style="color:' + C.text3 + ';">not set</span>') +
    row(f.auditors.length > 1 ? 'Auditors' : 'Auditor', people(f.auditors)) +
    row('Created by', people([f.createdBy])) +
    logRow +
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
    '<tr><td style="padding:18px 32px 0;">' + details + evidence + countries + nf + logBox + button + '</td></tr>' +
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
  if (f.log) {
    L.push('', f.log.attached
      ? 'Execution log: attached (' + f.log.name + ') - ' + (f.log.missing.length ? f.log.found + ' of ' : '') + notifyPlural_(f.log.extractions, 'extraction') + ', as logged by the SQL gateway.'
      : 'Execution log: NOT attached - ' + f.log.why + '.');
    if (f.log.attached && f.log.missing.length) L.push('The log attached is incomplete: when this email was sent, the SQL gateway had not logged ' + f.log.missing.length + ' of the ' + notifyPlural_(f.log.extractions, 'extraction') + '.');
    if (f.log.missing.length || !f.log.attached) L.push('The complete log is in the request\'s audit folder (Export, in the app).');
  }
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
var NOTIFY_ATTACH_MAX_ = 100000;           // bytes of one attachment: base64 makes it 133,336 characters, three cells hold 135,000
var NOTIFY_B64_      = 'b64:';             // starts every attachment cell: Sheets must never read one as a formula or a number

function notifyOutbox_() {
  var ss = dataSs_(), sh = ss.getSheetByName(NOTIFY_TAB_), H = SCHEMA.data[NOTIFY_TAB_];
  if (!sh) {
    sh = ss.insertSheet(NOTIFY_TAB_);
    sh.getRange(1, 1, 1, H.length).setValues([H]).setFontWeight('bold');
    sh.setFrozenRows(1);
    return sh;
  }
  // A tab created before a column existed (the attachment columns, 14 Dec 2026): the missing ones are
  // added at the END, so no existing row moves. The sender finds its columns by name.
  var have = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  var add = H.filter(function (h) { return have.indexOf(h) === -1; });
  if (add.length) {
    var need = have.length + add.length, max = sh.getMaxColumns();
    if (max < need) sh.insertColumnsAfter(max, need - max);
    var rg = sh.getRange(1, have.length + 1, 1, add.length);
    rg.setValues([add]);
    rg.setFontWeight('bold');
    SpreadsheetApp.flush();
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
 * Queue one email. mail = { subject, html, text, to[], cc[], attachment? { name, type, text } };
 * meta = { kind, requestId, mode, by, replyTo }. Returns { emailId, to, cc, skipped, stalled,
 * attachmentSha256 }. Throws when nothing can be queued.
 * The attachment travels in the row as base64 of its UTF-8 bytes (so not one byte changes on the way)
 * with its SHA-256; the sender rebuilds the file, checks the hash and refuses the email on a mismatch.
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
  var att = mail.attachment || null, attB64 = '', attSha = '';
  if (att) {
    var attBytes = Utilities.newBlob(String(att.text || ''), 'text/plain').getBytes();
    if (!attBytes.length) throw new Error('The attachment ' + att.name + ' is empty.');
    if (attBytes.length > NOTIFY_ATTACH_MAX_) throw new Error('The attachment ' + att.name + ' is too large to be queued (' + attBytes.length + ' bytes).');
    attB64 = Utilities.base64Encode(attBytes);
    attSha = sha256Hex_(attBytes);
  }
  var attCell = function (i) { var c = attB64.slice(i * NOTIFY_CELL_MAX_, (i + 1) * NOTIFY_CELL_MAX_); return c ? NOTIFY_B64_ + c : ''; };

  var sh = notifyOutbox_(), stalled = notifyStalled_(sh, Date.now()), id = newId_('EML');
  appendObject_(dataSs_(), NOTIFY_TAB_, {
    email_id: id, queued_at: nowIso_(), kind: meta.kind || '', request_id: meta.requestId || '', mode: meta.mode || '',
    requested_by: meta.by || '', to: to.join(', '), cc: cc.join(', '), reply_to: NOTIFY_ADDR_.test(replyTo) ? replyTo : '',
    subject: sheetText_(mail.subject), text: sheetText_(mail.text),
    html: html.slice(0, NOTIFY_CELL_MAX_), html_2: html.slice(NOTIFY_CELL_MAX_, 2 * NOTIFY_CELL_MAX_), html_3: html.slice(2 * NOTIFY_CELL_MAX_),
    status: 'queued', attempts: 0, attempt_at: '', sent_at: '', sent_by: '', error: '',
    attach_name: att ? String(att.name) : '', attach_type: att ? String(att.type || 'text/plain') : '', attach_sha256: attSha,
    attach_b64: attCell(0), attach_b64_2: attCell(1), attach_b64_3: attCell(2)
  });
  return { emailId: id, to: to, cc: cc, skipped: skipped, stalled: stalled, attachmentSha256: attSha };
}

/* ------------------------------ the execution log ------------------------------ */
/**
 * The SQL gateway logs one line per job in Logs/audit.jsonl. The "new request" email carries the
 * lines of the request's own extractions as execution_log.jsonl — the same text, built the same way,
 * as Execution log/execution_log.jsonl of the audit folder (AuditFolder.js).
 * The gateway writes a job's line AFTER its result (it first builds the evidence workbook and its
 * own audit record) and Drive then has to carry the log file here, so right after an extraction the
 * last line(s) may not be readable yet: see announceRequest_.
 */
var NOTIFY_LOG_NAME_     = 'execution_log.jsonl';
var NOTIFY_LOG_STEP_MS_  = 5 * 1000;        // at creation: look again every 5 s…
var NOTIFY_LOG_WAIT_MS_  = 20 * 1000;       // …for at most 20 s (the person who created the request is waiting for the screen)…
var NOTIFY_EXEC_CAP_MS_  = 320 * 1000;      // …and never past this point of the execution (Apps Script stops it at 6 min)
var NOTIFY_DEFER_MS_     = 60 * 1000;       // then in the background: one check a minute…
var NOTIFY_DEFER_TRIES_  = 12;              // …12 checks…
var NOTIFY_DEFER_MAX_MS_ = 30 * 60 * 1000;  // …or 30 minutes, whichever comes first; then the email leaves and says what is missing
var NOTIFY_WAIT_PREFIX_  = 'NTF_WAIT_';     // script property per request whose email is waiting for its log
var NOTIFY_WAIT_HANDLER_ = 'runPendingAnnouncements_';
var NOTIFY_LOG_RECENT_   = 16 * 1024 * 1024;  // a request that was just created: its lines are in the newest part of the log (weeks of jobs)
var NOTIFY_LOG_FIRST_    = 256 * 1024;        // first read: the last ~270 lines (hours of jobs); 8 times more on each further read
var __notifyExecStart_   = Date.now();      // when this execution started (globals are evaluated first)

/** Gateway request ids of a request's extractions, in extraction order: stage 1, Flow B's stage 2,
 *  every stage of an N-stage flow. The same sources as exportExtractions_ (Review.js). */
function requestGatewayIds_(req) {
  var ipe = parseJson_(req.ipe_json), stg = parseJson_(req.stages_json), ids = [], seen = {};
  var add = function (id) { id = String(id || '').trim(); if (id && !seen[id]) { seen[id] = true; ids.push(id); } };
  add(ipe.requestId || gatewayIdFromName_(ipe.csvName));
  add(gatewayIdFromName_(ipe.csv2Name));
  if (Array.isArray(stg)) stg.forEach(function (s) { add(s.gatewayId || gatewayIdFromName_(s.csvName)); });
  return ids;
}
/** { ids, lines, text, missing[], error, complete } — `text` = the log lines verbatim, one per line.
 *  `recentOnly`: look only in the newest part of the log (a request that has just been created). */
function requestExecutionLog_(req, recentOnly) {
  var ids = requestGatewayIds_(req), out = { ids: ids, lines: 0, text: '', missing: ids.slice(), error: '', complete: false };
  if (!ids.length) { out.error = 'no gateway request id is stored for this request'; return out; }
  var g = gatewayLogLines_(ids, recentOnly ? NOTIFY_LOG_RECENT_ : 0, NOTIFY_LOG_FIRST_);
  out.error = g.error || '';
  out.lines = g.lines.length;
  out.text = g.lines.map(function (ln) { return ln.raw; }).join('\n') + (g.lines.length ? '\n' : '');
  out.missing = ids.filter(function (id) { return !g.byId[id]; });
  out.complete = !out.error && !out.missing.length;
  return out;
}
/** Read the log; when `wait`, look again every few seconds while lines are missing (bounded twice). */
function notifyAwaitLog_(req, wait, recentOnly) {
  var log = requestExecutionLog_(req, recentOnly);
  if (!wait) return log;
  var until = Math.min(Date.now() + NOTIFY_LOG_WAIT_MS_, __notifyExecStart_ + NOTIFY_EXEC_CAP_MS_);
  var rounds = Math.ceil(NOTIFY_LOG_WAIT_MS_ / NOTIFY_LOG_STEP_MS_);
  while (!log.complete && rounds-- > 0 && Date.now() + NOTIFY_LOG_STEP_MS_ <= until) {
    Utilities.sleep(NOTIFY_LOG_STEP_MS_);
    log = requestExecutionLog_(req, recentOnly);
  }
  return log;
}
/** What the email says about the log, and the text it attaches. null when no log was asked for. */
function notifyLogFacts_(log) {
  if (!log) return null;
  var o = { name: NOTIFY_LOG_NAME_, extractions: log.ids.length, found: log.ids.length - log.missing.length,
            missing: log.missing.slice(), attached: false, why: '', text: '' };
  if (!log.lines) {
    o.why = !log.ids.length ? 'the request has no extraction on record'
          : log.error ? 'the SQL gateway\'s log could not be read' : 'the SQL gateway had not logged this request\'s extractions yet';
    return o;
  }
  var bytes = Utilities.newBlob(log.text, 'text/plain').getBytes().length;
  if (bytes > NOTIFY_ATTACH_MAX_) { o.why = 'it is too large for an email (' + Math.round(bytes / 1024) + ' KB)'; return o; }
  o.attached = true; o.text = log.text;
  return o;
}
/** In one line, for the activity log: what the log lacks. */
function notifyLogGap_(log) {
  return (log.missing.length ? 'no log line yet for ' + log.missing.length + ' of ' + log.ids.length + ' extraction(s) (' + log.missing.join(', ') + ')' : '') +
         (log.error ? (log.missing.length ? '; ' : '') + 'log read: ' + log.error : '');
}
function notifyWaitTrigger_() {
  ScriptApp.newTrigger(NOTIFY_WAIT_HANDLER_).timeBased().after(NOTIFY_DEFER_MS_).create();
}
/** Remember that this request's email waits for its log and make sure a check is on its way.
 *  false when that could not be arranged — the caller then sends the email as it is. */
function notifyDefer_(requestId, mode, by) {
  var props = PropertiesService.getScriptProperties(), key = NOTIFY_WAIT_PREFIX_ + requestId;
  try {
    props.setProperty(key, JSON.stringify({ mode: mode, by: by, since: Date.now(), tries: 0 }));
    notifyWaitTrigger_();
    return true;
  } catch (e) {
    try { props.deleteProperty(key); } catch (e2) {}
    Logger.log('notifyDefer_ failed (the email leaves now, with the log as it is): ' + e);
    return false;
  }
}
/**
 * Trigger handler: the emails that were waiting for the gateway's log. Each one leaves when its
 * log is complete, or — after NOTIFY_DEFER_TRIES_ checks or NOTIFY_DEFER_MAX_MS_ — as it is, saying
 * what is missing. Runs as the deployer, so the person who created the request comes from the
 * stored state (st.by), never from the session.
 */
function runPendingAnnouncements_() {
  try {
    ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === NOTIFY_WAIT_HANDLER_) ScriptApp.deleteTrigger(t); });
  } catch (e) { Logger.log(NOTIFY_WAIT_HANDLER_ + ' cleanup: ' + e); }
  var lock = LockService.getScriptLock(), got = false, again = false;
  try { got = lock.tryLock(1000); } catch (e) {}
  if (!got) { try { notifyWaitTrigger_(); } catch (e) {} return; }
  try {
    var props = PropertiesService.getScriptProperties(), all = props.getProperties();
    Object.keys(all).forEach(function (k) {
      if (k.indexOf(NOTIFY_WAIT_PREFIX_) !== 0) return;
      var requestId = k.slice(NOTIFY_WAIT_PREFIX_.length), st = parseJson_(all[k]);
      if (!st.mode) { props.deleteProperty(k); return; }
      st.tries = (Number(st.tries) || 0) + 1;
      var last = st.tries >= NOTIFY_DEFER_TRIES_ || Date.now() - (Number(st.since) || 0) > NOTIFY_DEFER_MAX_MS_;
      var r = announceRequest_(requestId, st.mode, { by: st.by, background: true, final: last });
      if (r.status === 'waiting') { props.setProperty(k, JSON.stringify(st)); again = true; }
      else props.deleteProperty(k);                      // queued, or failed and logged: not tried again
    });
    if (again) notifyWaitTrigger_();
  } catch (e) {
    Logger.log(NOTIFY_WAIT_HANDLER_ + ' failed: ' + e);
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

/**
 * The "new request" email, queued. mode 'all' | 'me'; anything else = no email (a browser tab
 * opened before the switch existed sends no mode, and must not announce anything by surprise).
 * Never throws: the request exists whatever happens to its email.
 * The email carries the gateway's execution log (see "the execution log" above). While that log is
 * incomplete the email is NOT queued: at creation it waits a little, then hands over to the
 * background check (status 'waiting'). opts: { by } who created the request (the background check
 * has no user session); { background } no waiting here, and 'waiting' is simply reported back;
 * { final } queue now whatever the log holds — the email then says what is missing; { wholeLog }
 * search the whole gateway log, not only its newest part (an older request, from the editor).
 * Returns { status: 'none' | 'queued' | 'waiting' | 'failed', test, to, cc, skipped, stalled, emailId,
 *           attached, logWhy, logMissing, extractions, error }.
 */
function announceRequest_(requestId, mode, opts) {
  mode = mode === 'all' ? 'all' : mode === 'me' ? 'me' : '';
  opts = opts || {};
  if (!mode || !requestId) return { status: 'none' };
  try {
    var me = String(opts.by || Session.getActiveUser().getEmail() || '').toLowerCase();
    var req = readObjects_(dataSs_(), 'Requests').filter(function (r) { return String(r.request_id) === String(requestId); })[0];
    if (!req) throw new Error('Request not found.');
    var log = notifyAwaitLog_(req, !opts.background, !opts.wholeLog);
    if (!log.complete && !opts.final) {
      if (opts.background) return { status: 'waiting', test: mode !== 'all' };
      if (notifyDefer_(requestId, mode, me)) {
        logActivity('EMAIL_WAITING', 'request', requestId,
          'New request email held until the gateway\'s execution log is complete — ' + notifyLogGap_(log) + '. Checked again every minute.');
        return { status: 'waiting', test: mode !== 'all', logMissing: log.missing.length, extractions: log.ids.length };
      }
    }
    var mail = newRequestEmail_(requestId, mode, me, null, log), lf = mail.facts.log;
    var q = queueEmail_(mail, { kind: 'new_request', requestId: requestId, mode: mode, by: me, replyTo: mail.facts.createdBy });
    logActivity('EMAIL_QUEUED', 'request', requestId,
      'New request email' + (mail.test ? ' (test — only to its creator)' : '') + ' → to: ' + q.to.join(', ') +
      (q.cc.length ? '; cc: ' + q.cc.join(', ') : '') + (q.skipped.length ? '; left out (not @jumia.com): ' + q.skipped.join(', ') : '') + ' [' + q.emailId + ']' +
      (lf.attached ? '; attached ' + lf.name + ' (' + lf.found + ' of ' + lf.extractions + ' extraction(s), SHA-256 ' + q.attachmentSha256 + ')'
                   : '; execution log NOT attached: ' + lf.why) +
      (log.complete ? '' : ' — ' + notifyLogGap_(log)) +
      // The background check runs as the deployer: the log line's actor is not who asked for the email.
      (opts.background && opts.by ? ' (queued by the background check, for ' + me + ')' : ''));
    return { status: 'queued', test: mail.test, to: q.to, cc: q.cc, skipped: q.skipped, stalled: q.stalled, emailId: q.emailId,
             attached: lf.attached, logWhy: lf.why, logMissing: lf.missing.length, extractions: lf.extractions };
  } catch (e) {
    logActivity('EMAIL_QUEUE_FAILED', 'request', requestId, String(e && e.message || e));
    return { status: 'failed', error: String(e && e.message || e) };
  }
}

/* ------------------------------ admin (editor) ------------------------------ */
/** Queue the "new request" email of an existing request again. mode 'me' (default: a test to yourself) | 'all'.
 *  It leaves at once, with the execution log as the gateway holds it now (no waiting). */
function sendRequestEmail(requestId, mode) {
  requireRole_([ROLES.ADMIN]);
  var out = announceRequest_(String(requestId || ''), mode === 'all' ? 'all' : 'me', { background: true, final: true, wholeLog: true });
  Logger.log(JSON.stringify(out));
  return out;
}

/** The outbox at a glance: emails by status, how many are stuck, the last ten (no body). */
function emailOutboxStatus() {
  requireRole_([ROLES.ADMIN]);
  var sh = dataSs_().getSheetByName(NOTIFY_TAB_);
  if (!sh || sh.getLastRow() < 2) { Logger.log('Email_Outbox is empty.'); return { total: 0, byStatus: {}, stalled: 0, last: [] }; }
  var values = sh.getDataRange().getValues(), hdr = values[0].map(String), byStatus = {}, rows = [];
  var keep = ['email_id', 'queued_at', 'kind', 'request_id', 'mode', 'to', 'cc', 'subject', 'status', 'attempts', 'sent_at', 'sent_by', 'error', 'attach_name', 'attach_sha256'];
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
