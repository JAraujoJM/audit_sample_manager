/**
 * Mailer — sends the emails queued by Audit Samples Manager.
 * ----------------------------------------------------------
 * A SEPARATE Apps Script project, bound to the app's Data spreadsheet. The app (Notify.js) only
 * writes rows to the tab Email_Outbox; this script, on a one-minute trigger installed by
 * finops.automations@jumia.com, sends the rows that are 'queued' and writes the outcome on the
 * row. So the emails really leave from the service account, and the app itself has no mail
 * permission at all.
 *
 * Set-up, once:
 *   1. finops.automations@jumia.com needs EDIT access to the Data spreadsheet.
 *   2. Signed in as finops.automations: open the Data spreadsheet → Extensions → Apps Script,
 *      choose the function `install`, Run, and approve the permissions (this spreadsheet only,
 *      send email, manage its own triggers, see its own address).
 *   3. `mailerStatus` shows the trigger and the queue. `uninstall` stops the sending.
 *
 * Rules (do not loosen without thinking about who can write a row in that tab):
 *   - Only finops.automations sends: installed or run by anyone else, it refuses and sends nothing.
 *   - Recipients are @jumia.com only; one other address on a row and the whole row is refused.
 *   - It writes ONLY its own columns of Email_Outbox (status, attempts, attempt_at, sent_at,
 *     sent_by, error) — never another tab: the app keeps a cache version per tab that only the
 *     app can move.
 *   - A row is marked 'sending' BEFORE the email leaves. A run killed in between leaves it
 *     'sending'; after 10 minutes it becomes 'check' (it may or may not have left) and is NOT sent
 *     again by itself — set its status back to 'queued' by hand to resend.
 *   - A failed send is retried on the next runs, MAILER.maxAttempts times, then 'failed' with the
 *     error on the row.
 *   - An email that has been queued for more than a day is NOT sent (status 'expired'): emails
 *     queued while the sender was off must not all leave, late, the day it is switched on. To send
 *     one anyway, set its status back to 'queued' and clear queued_at.
 *   - An attachment (columns attach_name, attach_type, attach_sha256, attach_b64, attach_b64_2,
 *     attach_b64_3 — optional: a row or a tab without them is an email without attachment) is
 *     rebuilt from the base64 cells and must match its SHA-256. If it does not — a cell was edited,
 *     cut or lost — the email is NOT sent ('failed'): it never leaves without the file it announces,
 *     nor with a file that is not the one the app queued.
 * The column names are the contract with the app (SCHEMA.data.Email_Outbox in its Config.js).
 */
var MAILER = {
  tab:           'Email_Outbox',
  sender:        'finops.automations@jumia.com',
  fromName:      'Audit Samples Manager',
  address:       /^[a-z0-9._%+-]+@jumia\.com$/i,
  handler:       'sendQueuedEmails',
  maxPerRun:     20,
  maxRecipients: 40,
  maxAttempts:   3,
  stuckMs:       10 * 60 * 1000,
  maxAgeMs:      24 * 60 * 60 * 1000,
  needs:         ['to', 'cc', 'reply_to', 'subject', 'text', 'html', 'status', 'attempts', 'attempt_at', 'sent_at', 'sent_by', 'error']
};

function mailerMe_() { try { return String(Session.getEffectiveUser().getEmail() || '').toLowerCase(); } catch (e) { return ''; } }
function mailerNow_() { return Utilities.formatDate(new Date(), 'UTC', "yyyy-MM-dd'T'HH:mm:ss'Z'"); }
function mailerList_(s) { return String(s || '').split(/[;,\s]+/).map(function (e) { return e.trim().toLowerCase(); }).filter(Boolean); }
/**
 * The attachment of a row: { blob, error }. No attach_name = no attachment ({ blob: null, error: '' }).
 * Each cell is 'b64:' + a piece of the base64 text (the prefix keeps Sheets from reading a cell as a
 * formula or a number); the pieces are joined, decoded, and their SHA-256 compared with attach_sha256.
 */
function mailerAttachment_(get) {
  var name = String(get('attach_name') || '').trim();
  if (!name) return { blob: null, error: '' };
  if (!/^[A-Za-z0-9][A-Za-z0-9._ -]{0,79}$/.test(name)) return { blob: null, error: 'Attachment name not accepted.' };
  var b64 = '', bad = false;
  ['attach_b64', 'attach_b64_2', 'attach_b64_3'].forEach(function (k) {
    var c = String(get(k) || '');
    if (!c) return;
    if (c.indexOf('b64:') !== 0) { bad = true; return; }
    b64 += c.slice(4);
  });
  if (bad || !b64) return { blob: null, error: 'Attachment ' + name + ': its content is missing or not in the expected form.' };
  var bytes;
  try { bytes = Utilities.base64Decode(b64); } catch (e) { return { blob: null, error: 'Attachment ' + name + ': its content cannot be decoded.' }; }
  var sha = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes).map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
  var want = String(get('attach_sha256') || '').trim().toLowerCase();
  if (!want || sha !== want) return { blob: null, error: 'Attachment ' + name + ' does not match its SHA-256 (the row was changed after it was queued).' };
  var type = String(get('attach_type') || '').trim();
  if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(type)) type = 'text/plain';
  return { blob: Utilities.newBlob(bytes, type, name), error: '' };
}
function mailerSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('This script must be bound to the Data spreadsheet of Audit Samples Manager.');
  return ss.getSheetByName(MAILER.tab);
}
function mailerTriggers_() {
  return ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === MAILER.handler; });
}

/** Run once, signed in as the service account. Safe to run again (it replaces its own trigger). */
function install() {
  var me = mailerMe_();
  if (me !== MAILER.sender) {
    throw new Error('Sign in as ' + MAILER.sender + ' to run install() — you are ' + (me || 'unknown') +
                    '. The emails leave from the account that installs the trigger.');
  }
  var sh = mailerSheet_();
  mailerTriggers_().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger(MAILER.handler).timeBased().everyMinutes(1).create();
  var msg = 'Installed: ' + MAILER.handler + ' runs every minute as ' + me + '. ' +
            (sh ? 'Email_Outbox found.' : 'Email_Outbox does not exist yet — the app creates it with its first email.');
  Logger.log(msg);
  return msg;
}

/** Stops the sending (removes this account's trigger). Queued emails stay queued. */
function uninstall() {
  var n = 0;
  mailerTriggers_().forEach(function (t) { ScriptApp.deleteTrigger(t); n++; });
  Logger.log('Removed ' + n + ' trigger(s) of ' + (mailerMe_() || 'this account') + '.');
  return n;
}

/** Who am I, is my trigger there, what is in the queue. */
function mailerStatus() {
  var sh = mailerSheet_(), byStatus = {};
  if (sh && sh.getLastRow() > 1) {
    var hdr = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String), c = hdr.indexOf('status');
    if (c !== -1) sh.getRange(2, c + 1, sh.getLastRow() - 1, 1).getValues().forEach(function (r) { var s = String(r[0]).trim() || '(blank)'; byStatus[s] = (byStatus[s] || 0) + 1; });
  }
  var out = { account: mailerMe_(), isSender: mailerMe_() === MAILER.sender, myTriggers: mailerTriggers_().length,
              outbox: !!sh, byStatus: byStatus, quotaLeftToday: MailApp.getRemainingDailyQuota() };
  Logger.log(JSON.stringify(out, null, 1));
  return out;
}

/** The trigger handler: send what is queued. Returns { sent, failed, retry, check, expired, left } (for the log and the tests). */
function sendQueuedEmails() {
  var out = { sent: 0, failed: 0, retry: 0, check: 0, expired: 0, left: 0 };
  var me = mailerMe_();
  if (me !== MAILER.sender) { out.refused = 'Running as ' + (me || 'unknown') + ', not ' + MAILER.sender + ' — nothing sent.'; Logger.log(out.refused); return out; }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) { out.busy = true; return out; }
  try {
    var sh = mailerSheet_();
    if (!sh || sh.getLastRow() < 2) return out;
    var hdr = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String), col = {};
    hdr.forEach(function (h, i) { if (h && !col[h]) col[h] = i + 1; });
    var missing = MAILER.needs.filter(function (k) { return !col[k]; });
    if (missing.length) { out.refused = 'Email_Outbox lacks the column(s) ' + missing.join(', ') + ' — nothing sent.'; Logger.log(out.refused); return out; }

    var n = sh.getLastRow() - 1;
    var status = sh.getRange(2, col.status, n, 1).getValues(), tried = sh.getRange(2, col.attempt_at, n, 1).getValues();
    var set = function (row, patch) { Object.keys(patch).forEach(function (k) { sh.getRange(row, col[k]).setValue(patch[k]); }); };
    var todo = [];
    for (var i = 0; i < n; i++) {
      var s = String(status[i][0]).trim();
      if (s === 'queued') todo.push(i + 2);
      else if (s === 'sending') {
        var t = tried[i][0] instanceof Date ? tried[i][0].getTime() : Date.parse(String(tried[i][0]));
        if (isNaN(t) || Date.now() - t > MAILER.stuckMs) {
          set(i + 2, { status: 'check', error: 'Interrupted while sending: it may or may not have left. Not sent again — set status back to "queued" to resend.' });
          out.check++;
        }
      }
    }
    out.left = Math.max(0, todo.length - MAILER.maxPerRun);
    todo = todo.slice(0, MAILER.maxPerRun);

    for (var j = 0; j < todo.length; j++) {
      var row = todo[j], v = sh.getRange(row, 1, 1, hdr.length).getValues()[0];
      var get = function (k) { return col[k] ? v[col[k] - 1] : ''; };
      var to = mailerList_(get('to')), cc = mailerList_(get('cc')), replyTo = String(get('reply_to') || '').trim().toLowerCase();
      var subject = String(get('subject') || '').trim();
      var html = String(get('html') || '') + String(get('html_2') || '') + String(get('html_3') || '');
      var text = String(get('text') || '').replace(/^ (?=[=+\-@])/, '');           // the app's formula guard
      var attempts = Number(get('attempts')) || 0;

      var qa = get('queued_at'), age = qa === '' ? NaN : Date.now() - (qa instanceof Date ? qa.getTime() : Date.parse(String(qa)));
      if (!isNaN(age) && age > MAILER.maxAgeMs) {
        set(row, { status: 'expired', error: 'Queued more than a day ago and never sent — not sent now. To send it anyway: status back to "queued" and clear queued_at.' });
        out.expired++; continue;
      }

      var bad = to.concat(cc).filter(function (e) { return !MAILER.address.test(e); });
      var att = mailerAttachment_(get);
      var why = !to.length ? 'No recipient.' : bad.length ? 'Not a @jumia.com address: ' + bad.join(', ') + '.' :
                to.length + cc.length > MAILER.maxRecipients ? 'Too many recipients (' + (to.length + cc.length) + ').' :
                !subject ? 'No subject.' : (!html && !text) ? 'No body.' : att.error;
      if (why) { set(row, { status: 'failed', error: why + ' Not sent.' }); out.failed++; continue; }

      if (MailApp.getRemainingDailyQuota() < to.length + cc.length) {
        set(row, { error: 'Daily email quota of ' + me + ' reached — it will be sent when the quota is back.' });
        out.left += todo.length - j;
        break;
      }

      set(row, { status: 'sending', attempts: attempts + 1, attempt_at: mailerNow_() });
      SpreadsheetApp.flush();
      try {
        var msg = { to: to.join(','), subject: subject, body: text || 'This email needs an HTML-capable reader.', name: MAILER.fromName };
        if (cc.length) msg.cc = cc.join(',');
        if (MAILER.address.test(replyTo)) msg.replyTo = replyTo;
        if (html) {
          msg.htmlBody = html;
          if (html.indexOf('cid:jumia') !== -1) msg.inlineImages = { jumia: Utilities.newBlob(Utilities.base64Decode(JUMIA_LOGO_PNG_B64), 'image/png', 'jumia.png') };
        }
        if (att.blob) msg.attachments = [att.blob];
        MailApp.sendEmail(msg);
        set(row, { status: 'sent', sent_at: mailerNow_(), sent_by: me, error: '' });
        out.sent++;
      } catch (e) {
        var err = String(e && e.message || e).slice(0, 500);
        if (attempts + 1 >= MAILER.maxAttempts) { set(row, { status: 'failed', error: err + ' (after ' + (attempts + 1) + ' attempts)' }); out.failed++; }
        else { set(row, { status: 'queued', error: err + ' (attempt ' + (attempts + 1) + ' of ' + MAILER.maxAttempts + ' — will retry)' }); out.retry++; }
      }
      SpreadsheetApp.flush();
    }
    return out;
  } finally {
    lock.releaseLock();
  }
}
