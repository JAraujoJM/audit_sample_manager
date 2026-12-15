/**
 * Config — shared constants for the app backbone.
 * ------------------------------------------------
 * All .gs files share one global scope, so everything declared here is visible
 * to Setup / Db / Auth. This file holds NO logic — only names, schema, and seeds.
 */

/**
 * Drive folder ID of the "Audit Requests Manager" shared folder (the one that
 * contains App/). setup() provisions DB/, Evidence/ and Exports/ inside it.
 *
 * HOW TO GET IT: open that folder in Drive and copy the id from the URL
 * (…/folders/<THIS_ID>). Paste it below, then run setup() from the editor.
 */
var APP_ROOT_FOLDER_ID = '1IL-QbHfxkGMjwPlcc8iWvllj2BDn6X07';

/* Roles (assigned by email, @jumia.com only). */
var ROLES = {
  ADMIN:    'Administrator',
  PREPARER: 'Preparer',
  REVIEWER: 'Reviewer',
  AUDITOR:  'Auditor'
};

/**
 * Subpopulations whose samples are reviewed / audited ONE TASK AT A TIME (tasks advance
 * independently; the sample is on the reviewer's desk as soon as ANY task is submitted):
 * Cash & POS (one proof of payment per payment) and Flow C's Retail / Marketplace (a
 * system reconciliation task plus, for marketplace items, the preparer tasks) and Flow D's
 * COGS samples (one purchase invoice per invoice, one credit / debit note per note) and the
 * RING fee streams of FlowE.js (a system reconciliation task plus the proof of payment).
 * Mirrored in the client (PER_TASK_SUBS) — keep both lists in sync.
 */
var PER_TASK_SUBPOPS = ['Postpaid - Cash & POS', 'Retail', 'Marketplace', 'COGS - Original cost', 'COGS - Adjustment',
                        'Sponsored Products', 'Storage Fees'];
function isPerTaskSub_(sub) { return PER_TASK_SUBPOPS.indexOf(String(sub || '')) !== -1; }

/* Script Property keys — where setup() persists the IDs it creates. */
var PROP = {
  CONFIG_SS: 'CONFIG_SS_ID',
  DATA_SS:   'DATA_SS_ID',
  DB_FOLDER: 'DB_FOLDER_ID',
  EVIDENCE:  'EVIDENCE_FOLDER_ID',
  EXPORTS:   'EXPORTS_FOLDER_ID',
  SETUP_AT:  'SETUP_AT'
};

/* Human-facing names for the things setup() creates. */
var NAME = {
  CONFIG_SS:       'Audit Requests Manager — Config',
  DATA_SS:         'Audit Requests Manager — Data',
  DB_FOLDER:       'DB',
  EVIDENCE_FOLDER: 'Evidence',
  EXPORTS_FOLDER:  'Exports'
};

/**
 * Tab → header schema. Config is admin-edited; Data is written only by the app.
 * Order matters: appendObject_/seed map objects onto these headers by name, but
 * the header row is written in this exact order.
 */
var SCHEMA = {
  config: {
    Users:    ['email', 'role', 'status', 'added_by', 'added_at'],
    Flows:    ['flow_id', 'name', 'database', 'query_mode', 'sample_key', 'dedup_keys', 'active'],
    Routing:  ['flow_id', 'rule_name', 'match', 'required_evidence', 'documents', 'responsible', 'optional', 'active'],
    Periods:  ['flow_id', 'name', 'start_date', 'end_date', 'active'],
    Settings: ['key', 'value', 'description']
  },
  data: {
    Requests:     ['request_id', 'flow_id', 'title', 'period', 'period_start', 'period_end',
                   'auditor_email', 'reviewer_email', 'request_ref', 'due_date',
                   'status', 'created_by', 'created_at', 'updated_at',
                   'csv_file_id', 'xlsx_file_id', 'csv2_file_id', 'xlsx2_file_id', 'ipe_json', 'stages_json'],
    Sample_Lines: ['line_id', 'request_id', 'document_no', 'company', 'vendor', 'mpl_type', 'paid_status',
                   'statement_code', 'amount', 'paid_at', 'closing_balance', 'route_rule', 'required_count',
                   'status', 'evidence_folder_id', 'note', 'created_at',
                   'ai_verdict', 'ai_summary', 'ai_checked_at',
                   'subpopulation', 'detail_json'],
    // One row per required evidence item per line — this is where multi-preparer lives.
    // A line can carry several Assignments (e.g. invoice + proof of payment), each owned
    // by a different preparer; the line only advances once every Assignment is satisfied.
    Assignments:  ['assignment_id', 'line_id', 'request_id', 'evidence_type', 'assigned_to', 'status',
                   'due_date', 'submitted_at', 'notes', 'created_at', 'optional', 'detail_json', 'slots_json',
                   'ai_verdict', 'ai_summary', 'ai_checked_at', 'preparer_note'],
    Evidence:     ['evidence_id', 'assignment_id', 'line_id', 'request_id', 'file_id', 'file_name', 'mime', 'uploaded_by', 'uploaded_at', 'status', 'slot'],
    Activity_Log: ['ts', 'actor', 'action', 'entity_type', 'entity_id', 'details'],
    // One row per page open / screen / dashboard view (who, served or refused, server and browser ms, scope).
    // Usage + load-time log (FinOps rule 8); the SOX trail of actions stays in Activity_Log.
    Access_Log:   ['ts', 'user', 'role', 'event', 'view', 'outcome', 'server_ms', 'client_ms', 'scope', 'detail', 'visit'],
    // The manifest of the audit folders (AuditFolder.js): one row per file / folder the app placed in a
    // request's audit folder. Created on the first sync; written only by the sync, never read by a screen.
    Export_Files: ['request_id', 'key', 'kind', 'path', 'source_id', 'file_id', 'bytes', 'status', 'synced_at'],
    // The emails of the app (Notify.js): one row per email. The app appends a 'queued' row; the sender
    // (mailer/Mailer.js, a separate script running as finops.automations) sends it and writes the outcome
    // on the row. The column names are the contract with that script. Created on the first email.
    Email_Outbox: ['email_id', 'queued_at', 'kind', 'request_id', 'mode', 'requested_by', 'to', 'cc', 'reply_to',
                   'subject', 'text', 'html', 'html_2', 'html_3',
                   'status', 'attempts', 'attempt_at', 'sent_at', 'sent_by', 'error',
                   // One attachment (14 Dec 2026): base64, each cell 'b64:' + up to 45,000 characters, and the
                   // SHA-256 of its bytes, which the sender checks before sending. An older tab gets these
                   // columns at its END (notifyOutbox_) — the sender finds its columns by name.
                   'attach_name', 'attach_type', 'attach_sha256', 'attach_b64', 'attach_b64_2', 'attach_b64_3']
  }
};
