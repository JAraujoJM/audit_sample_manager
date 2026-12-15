# Audit Requests Manager — project context

Internal Jumia FinOps app (UI title: **"Audit Samples Manager"**) to manage external-auditor
**sampling requests** end to end: intake a sample → enrich it → route each sampled item ("**sample**")
to the evidence ("**tasks**") a Preparer must collect → assign preparers → track collection →
review (with an AI pre-check) → audit → close/export to the auditors. Built to grow one **business
flow** at a time. (Terminology: user-facing UI says "sample" for a sampled item and "task" for a
required evidence item; the data layer still calls them `Sample_Lines` rows and `Assignments`.)

**Current state (2026-09-11):** the full lifecycle is **in production** for **Flow A** (Marketplace
revenues / COGS by RING transaction, single query) and **Flow B** (Cash Anchor, two-stage query; a real
request is in flight). **Flow C** (Marketplace revenues / COGS by **sales-order item**, N-stage queries +
system reconciliation tasks) is **built and pushed, awaiting `setup()` + `seedFlowC()` + a first real run**.
Everything new is additive — Flow A/B code paths are unchanged.
**16 Nov 2026:** Flows A, B, C are in production (prod = @43). **Flow D** (COGS by NAV value entry, one openquery to live
NAV) was then built and on `/dev` (since seeded and run for real — see the 23 Nov note) — see its section below.

**23 Nov 2026:** prod = **@50** (promoted on João's go): everything above plus the 23 Nov batch — logo, My-tasks export
follows the screen, JPay Order, auditor returns → reviewer, evidence visible to the auditor only after review, and the
living audit folder (`AuditFolder.js`). The living folder was promoted **before its first run on real Drive** — its first
real Export click is the live test. Versions 44–49 were created outside these sessions (no description): before the
promotion prod was already at @49, not @43 — check `clasp deployments` rather than trusting a version number written here.
**Flow D is live**: João confirmed on 23 Nov that `seedFlowD()` was run and two real requests were created under it and
worked (done outside these sessions — the "awaiting `seedFlowD()` + a first real run" wording further down is history).

**25 Nov 2026 — prod = @51 (promoted on João's go, commit `48e5a6c`):** the dashboard rework
(one row per request, people, time per holder — see "CFO dashboard" below), the per-task assignment log
(`ASSIGN_TASKS`) and the formula guard `sheetText_`.

**29 Nov 2026 — prod = @52 (promoted on João's go, commit `e5e7bf7`), seeded by João:** **Flows E / F** — Sponsored Products and Storage
Fees, sampled by RING transaction (`FlowE.js`, see its section below; built 28 Nov). Promoted **without a run on `/dev`**
at João's choice — the first real request in production is the live test (workbook in real Sheets, end-to-end timing).
Also in this batch, shared with Flow C: the NAV document of a statement is now its code with the leading `P` replaced by `I` (`flowCIsDoc_`).

**30 Nov 2026 — prod = @53 (promoted on João's go, commit `e7da6a3`):** the first email — a "new request"
announcement sent from `finops.automations@jumia.com` (`Notify.js` + the separate sender `mailer/`; see "Emails" below).
The sender script was created and pushed 30 Nov. **João confirmed on 15 Dec 2026 that he ran `install` as
finops.automations and that the emails arrive** (done outside these sessions, before the attachment existed).

**15 Dec 2026 — prod = @56 (all three promoted on João's go: @54 = commit `f0de009`, built 14 Dec, sender script pushed
first, then the app; @55 = the creation TIME and the Export button; @56 = the shorter creation-to-email lag — no run on
`/dev` in between any of them; João's test request REQ_67ff95d4 on @55 went well):** three asks
from João — (1) the **creation date** of a request in the review and audit views (`reviewQueue` rows and
`reviewDetail().request` carry `created_utc` = `toUtcMinuteStr_(created_at)`, Assign.js: `yyyy-MM-dd HH:mm`; client: a
"Created (UTC)" column between Period and Due in the request table, and "· created <date> <time> UTC" in the request
header — both views share the renderers, so the reviewer sees it too). **With hours and minutes, in UTC, since 15 Dec**
(João: the audit team should see that request, extraction and email happened at about the same time; UTC = the clock of
the gateway's log, `timestamp_utc`; in prod since @55). `created_at` is stamped when the request is
STORED (`persistRun_`), i.e. after its extractions: the log's times come seconds to minutes before it, more when a run
timed out and was resumed. **Creation time → email lag (15 Dec, João's first test REQ_67ff95d4: stamped 11:43:49, stored
11:44:43, email queued 11:44:59, sent 11:45:02 = 73 s, shown as "11:43" vs "11:45"). Changed the same day, in prod since @56,
not yet timed on a real request:** (a) `persistRunRows_` takes `ts` just before it writes the Requests row, AFTER the copies of the
gateway files and the reconciliation workbook (they were the 54 s) — `created_at` now means "the request was written",
and every row of the request still carries that one instant; (b) the email's log read starts with the last 256 KB
(`gatewayLogLines_(ids, maxBytes, firstChunk)`, `NOTIFY_LOG_FIRST_`; ×8 per further read, 8 MB as before for the export) —
fetching 8 MB took most of the 16 s. What is left is the sender's one-minute trigger (0–60 s; Apps Script has no shorter
time trigger; it fires at about second :02 of each minute). Same day: the audit view's **Export button sits on the right** of the header card
(`margin-left:auto` — `.grow` has no rule outside `.line-head` / `.task-head` / `.task-foot`, so the old spacer did nothing);
(2) **`audit_log: true`** on every gateway job (`submitJob_`); (3) the gateway's **execution log attached** to the
"new request" email (see "Emails").

## Stack
- **Google Apps Script** (V8, synced with `clasp`). Server is split by concern: `Code.js` (enrichment
  engine), `Db.js` (data layer), `Config.js` (SCHEMA/PROP/ROLES), `Setup.js` (provisioning/seed),
  `Request.js`, `Assign.js` (assignment + status rollup), `Prepare.js` (preparer/My tasks),
  `Review.js` (review/audit/AI/export), `Gemini.js` (AI client), `Flows.js` (registry), `FlowA.js`,
  `FlowB.js`, `FlowC.js`, `FlowD.js`, `FlowE.js` (flows E + F), `AuditFolder.js` (the living audit folder), `Cache.js`,
  `Dashboard.js`, `Notify.js` (emails: templates + the outbox queue).
  `Index.html` = single-file client UI; `appsscript.json` = manifest. `mailer/` = a **second, separate** Apps Script
  project (the email sender, bound to the Data spreadsheet) — never pushed with the app.
- Data plane: **Google Sheets** (state), **Drive** (app-mediated evidence files, owned by the deployer),
  email through the `Email_Outbox` tab + the sender script (reminders not yet built). Internal users live in Jumia
  Google Workspace.
- **Enrichment** comes only from the **FinRec SQL gateway** (read-only, file-based). Apps Script never touches SQL Server directly.
- **AI evidence pre-check**: Gemini via Generative Language API (`Gemini.js`). The `GEMINI_API_KEY`
  Script Property **MUST be paid-tier** — confidential audit evidence is sent to the model, so free-tier
  (trains on data) is never acceptable. See the `ai-evidence-check` memory.

## Core design principle
A business flow's **workflow is configuration, not code**: its metadata (`Flows`), selectable periods
(`Periods`), and routing rules (`Routing`: sample attribute → required evidence → responsible role) are all
Config-sheet rows. The two things config can't express — the enrichment **SQL** and how to **read a result
row** (into line fields + the routing `facts`) — live in a small per-flow **module** (see `FlowA.js`),
registered in `Flows.js`.

**Adding a flow** = add its `Flows`/`Periods`/`Routing` rows + write one module
(`{ id, sampleKey, buildQuery(items, p), mapRow(cell) }`) + register it in `Flows.js`. The rest of the engine
(assignment, evidence, review/audit, storage, IPE) is flow-agnostic. Optional module hooks (used by Flow B —
Cash Anchor): `parseSample(text)` to turn the paste box into sample items with a `.key` (default = one token
per line), and `stage2 { server, database, refOf(mapped), keyCol, buildQuery(refs, p), mapRow2(cell), merge(line,row2) }`
for a **dependent second query** (Flow B: query 1 on `AIG_Nav_Jumia_Reconciliation`/server `finrec` → query 2 on
`PAY_DWH`/server `pay`). The gateway job needs a `server` field (`finrec` default | `pay`); a db only runs on its own server.
enrich() runs both stages in one execution, resumable (persists both stage ids under one signature). Flow-specific
line fields the standard `Sample_Lines` columns don't cover are stored as `detail_json` (+ a `subpopulation`
column). Flow-shaped views (assign detail, review/preparer panels) still need per-flow tweaks when columns differ.

**N-stage hook (Flow C) — `stages: [...]`** (separate from `stage2`, which Flow B keeps): each stage =
`{ tag, label, server, database, dependsOn?[tags], refs(mapped, ctx), buildQuery(refs, qp, ctx), fold(csv, cellFactory, mapped, ctx) }`.
`runStages_` (Code.js) runs them in **waves** — a stage is submitted as soon as its dependencies have landed
(none → right after stage 1, so independent queries run in parallel on the gateway), all outstanding jobs are
polled together, every gateway id persists under the run signature (timeout → **resume**, never resubmit), a
stage whose `refs()` is empty is skipped and counts as landed. Module lists stages in dependency order. Then
`mod.finalize(mapped, ctx)` (checks + routing facts) → routing → persist. Per-stage CSVs are stored and recorded
in `Requests.stages_json`; the IPE carries `stages[]` (query + SHA-256 each). `ctx.data` is the module's scratch.

**System tasks** (Flow C): a Routing row whose `responsible` is the **Reviewer role** marks a task whose evidence
the app produces itself. `persistRun_` assigns it to the request's reviewer, creates it **already `submitted`**
with `detail_json = { kind:'system', checks[], verdict, summary }` and `ai_verdict` preset (deterministic — never
sent to Gemini), attaches the module's `evidenceWorkbook` xlsx (one per request, built by `buildXlsxFile_`) as
its Evidence, and opens the sample at `pending_review`. `enrich()` refuses to run a `requiresReviewer` flow
without a reviewer. System tasks are hidden from My tasks / Assign, cannot be returned by the reviewer or
withdrawn, and an auditor return sends them back to the reviewer (`submitted`). `PER_TASK_SUBPOPS`
(Config.js, mirrored as `PER_TASK_SUBS` in the client) = Cash & POS + Retail + Marketplace + the two COGS
subpopulations + Sponsored Products + Storage Fees.

## Roles
Administrator, Preparer, Reviewer, Auditor — assigned by email, restricted to `@jumia.com`.
Segregation of duties: Preparer collects + submits; Reviewer reviews/returns/submits to audit;
Auditor returns/closes; Administrator configures and runs enrichment/assignment.

## Lifecycle & status model
Sample (`Sample_Lines.status`): `open → assigned → in_progress → pending_review → pending_audit → closed`
(+ `not_found`). Task (`Assignments.status`): `pending → assigned → in_progress → submitted → reviewed →
accepted`. `updateLineAssignmentRollup_` (Assign.js) derives the sample status from its tasks across the
**whole lifecycle**.

**Per-task independence (Flow B Cash & POS):** a sample can fan out into many tasks (one Proof-of-payment
per payment). Reviewer/auditor actions gate on the **TASK** status, not the sample — returning one payment
must never block its siblings. For `subpopulation === 'Postpaid - Cash & POS'` the rollup is per-task:
`pending_review` if ANY task submitted, `pending_audit` if all reviewed, `closed` if all accepted. The
Review/Audit request table "Pending" column + "Pending my action" filter are **task-based** (a sample with
3 tasks where only 1 is on your desk counts that 1). Do NOT reintroduce a rule that requires all of a
sample's tasks to be on-desk before acting — that was tried and reverted.

**Auditor return → REVIEWER (23 Nov 2026, João).** Most auditor returns are clarifications the reviewer answers alone, so a
return no longer goes to the preparer. `auditorReturnTask` (per-task flows): the task is `submitted` again with
`notes = 'Returned by auditor: …'`; files, AI result, preparer comment and `submitted_at` untouched. `auditorReturn`
(whole-sample flows — Flow A, Voucher, JumiaPay): its reviewed tasks are `submitted` again and the sample goes to
`pending_review` with the note on `Sample_Lines.note`, AI verdict kept. The reviewer then either **answers** — a note is
mandatory (`reviewerSubmit` / `reviewerSubmitTask` refuse an empty note while the stored note is an auditor return;
`isAuditorReturn_`) — or **passes it on** with the usual reviewer return (then it is a normal preparer task and a normal
review: the stored note is the reviewer's, so the next submit needs no note). While it is on the reviewer's desk the
preparer cannot withdraw it (`returnedByAuditor_`, `with_reviewer` on the My-tasks card). `reviewDetail(…,'review')` sends
`from_auditor` (task and sample) → amber "Returned by auditor" tag in the lists and windows. Nothing was migrated: tasks
an auditor returned before this change stay with their preparer; when resubmitted they still carry the auditor's note, so
the reviewer's answer is required for them too. The note prefixes are load-bearing (`isAuditorReturn_`, `auditorNote_`,
client `NOTE_PREFIX`) — do not reword them.

**The auditor gets evidence only after the reviewer's approval (23 Nov 2026).** One rule, `auditorSeesTask_(line, asg)`:
task `reviewed` / `accepted`; for whole-sample flows also a task still `submitted` on a sample that is `pending_audit` /
`closed` (older rows, optional evidence handed in later). It is applied **server-side in three places**: `reviewDetail(…,'audit')`
(no `files`, `files_hidden` flag, an unapproved app reconciliation is cut to `{kind:'system'}` — no checks), `getEvidenceFile`
(an Auditor is refused by evidence id) and `auditExport` (**whoever runs it, admins included**; held tasks stay listed with
their status, `notReady` in the result and in the `AUDIT_EXPORT` log). The audit payload's `note` also goes through
`auditorNote_` (auditor ↔ reviewer prefixes only — a reviewer's return to the preparer used to show under the thread).
Any new way for an auditor to reach a file must go through `auditorSeesTask_`.

**AI visibility segregation:** the reviewer sees the AI verdict/summary and may override it with a comment;
the **auditor never sees any AI output** — only reviewer comments addressed to them (stored on
`Assignments.notes`, surfaced via `reviewDetail`). The reviewer's override comment is saved on submit and
shown in Sample history.

**Comment channels (same segregation shape):** the Preparer may add an optional comment when submitting a
task (`Assignments.preparer_note`, set by `submitAssignment(id, note)`) — e.g. flagging a known variance +
its justification up front. It reaches the **Reviewer only** (`reviewDetail` sends `preparer_note` for the
`review` stage only; shown in both line and per-payment review windows); the **Auditor never sees it** — the
reviewer transcribes/edits/ignores it into their own note-to-auditor. Preparers can also **export their tasks
to Excel** (`exportMyTasks`, Prepare.js — one-tab xlsx, Export button in the My-tasks toolbar). Since 16 Nov 2026 it
carries **everything the card shows, one column per card field** (`myTasksTable_`: fixed columns, then the union of the
card fields of the task types the preparer actually has, then files uploaded / reviewer note / own comment), so the work can
be done offline. The field specs `CA_FIELDS_EXPORT_` mirror the client's `CA_FIELDS` label for label — **a field added to a
card must be added there too**. Cells are text (`@`) except the amount columns (`CA_NUM_EXPORT_`), which stay numbers.
**The export holds what the screen shows (23 Nov 2026):** the client passes its two filters — `exportMyTasks({ pendingOnly, company })`
("Pending my action" toggle = statuses `MY_ACTION_STATUSES_`, and the company dropdown added 18 Nov) — and the server applies
them; no argument = every task. A filter added to the My-tasks toolbar must be passed and applied there too.

**Comment thread (13 Nov 2026).** `Assignments.notes` / `Sample_Lines.note` keep only the LAST comment (each action
overwrites it), so an auditor who got a task back could not read why they had returned it. The review and audit windows
now show every comment, oldest first, latest in amber: `commentThread(lineId, stage)` (Review.js) rebuilds it from
`Activity_Log` (nothing to migrate — running requests show their past exchanges) using `THREAD_RULES_` (action → author,
label, and an **anchored regex that cuts the comment out of the log line**; a line that does not match is skipped — the
reviewer's log line starts with the AI verdict, so an unknown format must never be passed through). Cut server-side by
stage: `audit` = auditor ↔ reviewer only (auditor returns / closing notes, reviewer notes to the auditor); `review` adds
the reviewer's returns to the preparer and the preparer's comments. **If the text an action logs changes, update its regex
in `THREAD_RULES_`** (and never log a comment only in `notes`). Client: the window opens with the last note as before
(`threadSlot`), one call per sample (`loadThread`, reused until the sample's statuses/notes change) replaces it
(`mountThread`); a stored note that is not in the thread stays visible under it, and a preparer comment already in the
thread is not repeated above it. The stored columns and every action are unchanged. In prod since **@43** (13 Nov 2026).

**Auditor export = ONE living folder per request (23 Nov 2026, João; `AuditFolder.js`).** The auditors found the export
slow and `Exports/{reqId}/` filled with one dated folder per click. Now a request has a single audit folder
`Exports/{reqId}/{PBC ref} - audit export/`, created and shared (reader — clicker + the request's auditor(s) and reviewer,
`shareFileWith_`) on the **first** click on Export, then **kept up to date in the background**; the button only returns its
link and state (`auditExport` → `{ folderUrl, status: 'ready'|'updating', refreshedAt, fileCount, totalMb, done, total, notReady,
missing, missingFiles, shared, error }`; **no ZIP any more**), and the client follows a sync with `auditFolderStatus` (8 s poll).
The audit view shows the folder line without a click to whoever it is shared with (`reviewDetail(…,'audit').export_folder`).
- **Content**: the workbook at the root (same tabs as before + a last tab `Export status`), `Extraction/`, `Execution log/`
  (+ `jobs/`), `Sample list/`, `Evidence/<soi>/<task>/<file>`, `Reconciliation (system)/`. Evidence follows
  `auditorSeesTask_` only: copied in when the reviewer approves the task, **trashed again when the auditor returns it**
  (empty task folders pruned). Files are still copied Drive-side one at a time (`makeCopy`, no in-memory aggregate — **never
  go back to zipping in memory**, that was the 70 MB failure). The workbook is rebuilt only when everything it lists is in the
  folder, and **in place** (Drive REST media upload, same file id; if Drive refuses: new file, old one binned).
- **State**: script property `AFR_<reqId>` (folder id/url, `sig` = hash of everything the workbook shows and the folder holds,
  `complete`, `pending`, counts, `missing[]`, `shared[]`); a folder is *stale* when the hash of the current rows differs
  (`afSig_`) — so a missed notification can never leave it silently out of date. Manifest = new Data tab **`Export_Files`**
  (one row per file / folder placed; rows are never deleted, a removed file keeps its row with status `removed`; created on
  the first sync, in `UNCACHED_TABS_`). The heavy IPE inputs (`exportStaticBundle_`: re-hash of every CSV + the gateway log
  scan) are computed **once per extraction** and kept as `Exports/{reqId}/_audit_folder_extractions.json` (not in the shared
  folder); a re-extraction / file repair changes `afStaticSig_` and rebuilds them.
- **Background job**: time trigger `runExportSync_` (own handler — the AI pre-check trigger is untouched). Actions call
  `noteExportChange_()` **after** their writes (end of `updateLineAssignmentRollup_`, and the four whole-sample actions in
  Review.js); it does nothing while no folder exists (`AF_ANY`). First change → ~1 min later; background syncs are ≥ 5 min apart
  (`AF_MIN_GAP_MS_` — trigger runtime is a daily quota shared with the AI checks); an Export click schedules one within seconds.
  The handler clears `AF_SYNC_AT` **before** reading, holds the script lock (one sync at a time), works `AF_BUDGET_MS_` (4.5 min)
  and reschedules itself until complete ("n of m files so far"). Opening the audit view of a stale folder also schedules a sync.
- **Safety nets**: a killed run (or a manifest that could not be written) leaves `AFRUN_<reqId>` → the next run looks in Drive
  before copying (no duplicates); a scheduled sync that did not fire within 3 min, or no trigger scope → the next Export click
  syncs inline; a file that cannot be copied is listed in the state, the `Export status` tab, the `AUDIT_FOLDER_SYNC` log and a
  red box on screen (**never swallow a failed copy**) and retried on every click; a folder binned in Drive → the next click starts
  a new one. Old dated folders are never touched. Admin, in the editor: `auditFolderStates()`, `auditFolderSyncNow()`,
  `auditFolderForget(reqId)`.
- A new write path that changes what the workbook shows must end with `noteExportChange_()`; a change to the workbook layout =
  bump `AF_VERSION_` (every folder then rebuilds its workbook). The package builders stay in Review.js (`exportPlan_`,
  `buildExportWorkbook_`, `exportStaticBundle_`, `exportMethodology_`).

**IPE package (Forvis Mazars ask, 20 Oct 2026 — thread "Jumia FY26 - Tool testing").** The audit folder also carries:
- **IPE tab: ONE ROW PER EXTRACTION** (`exportExtractions_`: stage 1, Flow B stage 2, every `stages_json` query) —
  export file ↔ original gateway filename (the stored copy keeps the gateway's name) ↔ gateway request_id, server,
  database, completion time, duration, row count and SHA-256 three ways (gateway log / app at extraction / file in
  the package, re-hashed at export), evidence-xlsx hash, query hash, `Integrity` Pass/Flag (`extractionIntegrity_`),
  SQL as executed. The gateway's `query_sha256` = SHA-256 of the job's UTF-8 query, `request_sha256` = SHA-256 of
  the job file, `row_count` = CSV data rows (verified on REQ_bc265bfa).
- **Execution log**: tab + `Execution log/execution_log.jsonl` = the gateway's `Logs/audit.jsonl` lines for those
  request_ids, **verbatim**, + `Execution log/jobs/<job_file>` (from `Requests_Completed/`). `gatewayLogLines_` reads
  the log BACKWARDS in Drive Range requests (8 MB chunks cut on newlines) — never the whole file.
- **Sample list**: tab (numbered; Samples & Tasks column A hyperlinks to it) + `Sample list/sample_list.csv`, and the
  paste byte-for-byte as `Sample list/sample_list_as_received.txt` — `persistRun_` now stores it as
  `Exports/{reqId}/sample_list_as_received.txt` (`storeSampleList_`). Older requests show a "reconstructed" list
  (Sample_Lines in received order, incl. not-found).
- **Methodology** (flows whose module has `methodology(sources)` — Flow C): tab in the export workbook + standalone
  `Reconciliation (system)/Methodology - reconciliation.xlsx`; new Flow C workbooks carry it as a tab too, and each
  raw tab's footnote names the original gateway file + SHA-256. The rows are generated from FlowC.js constants —
  **edit `flowCMethodology_` whenever a filter, window, join or check changes**.
- CSV bytes are never touched (makeCopy); only the export name (`<tag>_result.csv`) differs from the gateway's.
  Independent checker: `verify_audit_export.py` (Gonçalo's side-session notes, 20 Oct 2026).
- **Dead stored copies → gateway original (26 Oct 2026).** REQ_b16a4636's stored CSV/xlsx in `Exports/{reqId}/` were
  gone, so `Extraction/` shipped EMPTY (copy errors were swallowed). Now `resolveExtraction_` falls back to the
  ORIGINAL `{gatewayId}_*.csv|.xlsx` in the gateway's `Responses/` (title search, `gatewayOriginal_`) — a CSV only
  when its SHA-256 = the hash recorded at extraction (`verifiedOriginal_`); the IPE `Integrity` text says "file in
  this package: gateway original from Responses/…". Stage-2 / stage gateway ids come from `ipe.csv2Name` /
  `stages[].csvName` (`gatewayIdFromName_`), so their log lines now appear too. Admin repair (Setup.js):
  `repairRequestFiles(id)` (wrapper `repairFiles_REQ_b16a4636`) re-copies dead slots into `Exports/{reqId}/` and
  re-points the Requests row — never on a hash mismatch; `auditRequestFileLinks()` is the read-only scan.
  The folder state carries `missingFiles[]`; the client shows a red box listing them + a warn toast, and the
  `AUDIT_FOLDER_SYNC` log names them. **Never swallow a failed copy silently.**

## Flow A routing rules (the decision the engine encodes)
Two facts decide each line:
1. **MPL type** — `MPL advance` if the seller carries *Damaged Items Insurance – Active*
   (`RING.RPT_TARGET_VARIABLE`), else `Regular`.
2. **Statement paid status** — a line is **Unpaid** when `Paid_At_Date` IS NULL, else **Paid**.

| MPL type | Statement | Required evidence (Preparer) |
|----------|-----------|------------------------------|
| Regular  | Paid      | Proof of payment |
| Regular  | Unpaid    | Vendor Center (VC) screenshot showing *Unpaid* |
| MPL advance | (n/a)  | Consignment contract + down-payment proof |

Sample key: the auditor's `Document No.` maps to `Transaction_No`.
De-dup key: fiscal year (`Posting Date`) + `Id_Company` + `Document No.`.
`Sample type` (Conso/Stat) is a tag only — no routing impact.

## Gateway contract (enrichment)
- Shared Drive base folder ID is set in `Code.gs` (`BASE_FOLDER_ID`); `app_id = audit_request_manager`.
- Submit: write `{requestId}.json` to `Requests_Pending/` with `query`, `request_id`, `app_id`,
  `output_name`, `server` (`finrec` default | `pay`), `database`, `evidence`, `contract_version`, `requested_by`.
  Server↔db: `finrec` → `AIG_Nav_DW` / `AIG_Nav_Jumia_Reconciliation` / `STG_AIG_NAV_JUMIA_REC`; `pay` → `PAY_DWH`.
- Poll: CSV appears in `Responses/` as `{requestId}_*.csv`; failures land in `Requests_Failed/`
  (reason in `Logs/audit.jsonl`). CSV is UTF-8 **with BOM** — strip it before parsing.
- `evidence: true` makes the gateway also produce a SOX evidence workbook for the run.
- `audit_log: true` (every job since 14 Dec 2026, João; gateway spec `FinRec Outside Teleport/App/SQL_Watcher_Service_Spec.md`
  §4 and §7.1): the gateway also writes the job's audit entry once, as a file of its own, in the auditors' shared drive
  `Audit Data Extractions` / `Audit Logs/YYYY-MM/{output_name}_{timestamp}.json`. Its log line then carries `audit_log` and
  `audit_log_file` (null when the write failed — the line's `error` says so; the spec calls such an extract "not a valid
  IPE — run it again"). **The app does not read these two fields yet**: a failed audit-record write is visible only in the
  log line (attached to the email, and in the audit folder's `execution_log.jsonl`); surfacing it on the IPE tab would mean
  a new column there and an `AF_VERSION_` bump — not asked.

## Execution model (important constraints)
- **Single-phase**: submit + poll within one Apps Script execution (~6-min cap; poll budget is 5.5 min).
- **Safe retry**: the `requestId` is persisted; if an execution times out, the next run with the same
  document set **re-polls that id instead of resubmitting** (no duplicate jobs / orphaned results).
  Do NOT change this to blind resubmit.
- Gateway answers in seconds once warm; the first call after a long idle can be slow — retry resumes it.

## Query rules (do not regress)
- Per-flow SQL lives in the flow module (`FlowA.js`), built via `buildQuery_(flowId, docs, p)`.
- `query_mode` (from the `Flows` row): `lean` (routing only — fast) or `full` (adds PO / down-payment /
  statement balances).
- Dates are **inlined literals** from the selected period (`p.fyStart`/`p.fyEnd`) — the gateway rejects
  stacked statements, so no `DECLARE @startdate ...;`.
- Build the `IN (...)` list with `sqlLiteral_` (doubles single quotes) — sample values are external input.
- **Never** revert to the old derived-table shape (`LEFT JOIN (SELECT ... WHERE date >= ...)`); it scans a
  full year per join and was the >10-min slowdown. Keep raw ON-driven joins so the sample drives a seek.
- In `full` mode, the down-payment join is on a text `notes` column — the one to watch if it ever drags.

## IPE / SOX
The app surfaces an IPE panel: completeness/accuracy checks, the exact SQL executed, and the **SHA-256**
of the returned CSV (computed over raw bytes, BOM included). Keep this evidence-grade and honest.

## Flow B — Cash Anchor (built)
Two-stage enrichment: Q1 on `AIG_Nav_Jumia_Reconciliation` (server `finrec`) classifies each
sales-order-item into a **subpopulation** (Prepaid/Postpaid × JumiaPay / Voucher / Cash & POS / etc.);
Q2 on `PAY_DWH` (server `pay`) enriches the JumiaPay subpopulations up to the wallet transfer. Composite
sample key `concat(ID_COMPANY, COD_OMS_SALES_ORDER_ITEM)`. Routing sends each subpopulation to one of two
owner teams as **document-slot tasks** (Voucher/JumiaPay = one task with several named upload slots;
Cash & POS = one Proof-of-payment task **per payment**, fanned via `mapGroup`). **Sample amount per
subpopulation**: Prepaid – JumiaPay and Postpaid – JumiaPay on delivery take it from **query 2's
`Amount_Transactions`** (`stage2.merge`), falling back to stage 1 (`flowBLineAmount_`: `Prepaid amount` /
`OMS_Package_Amount_Received`) only when query 2 has no row — never `OMS_Payment_Amount`, which for JumiaPay on
delivery is the whole settlement payment; everything else → `OMS_Payment_Amount`. Corrected 2026-09-14; earlier requests are repaired with the admin-run
`fixFlowBAmounts(requestId)` (Setup.js — recomputes from the stored extraction, only `Sample_Lines.amount`,
idempotent, logged as `AMOUNT_FIX`). Full detail (queries, subpopulations, owners, phase-by-phase build log)
is in the **`flow-b-cash-anchor` memory**.
**"JPay Order" (23 Nov 2026):** the *Postpaid - JumiaPay on delivery* card (and only that one — `CA_JPOD` / `CA_JPOD_EXPORT_`)
shows query 2's `cod_order_nr` (`jp_order_nr` in `detail_json`, stored since the first run — no query change, live requests
show it at once), right after *Order*; the preparers track the evidence by it. When query 2 returned no row it falls back to
query 1's merchant order id (`jpay_order_id` — the reference query 2 was asked for) via `CA_ALT` / `CA_ALT_EXPORT_`.

## Flow C — Marketplace revenues / COGS by sales-order item (live — REQ_bc265bfa in flight)
Input = `ID_COMPANY` + `COD_OMS_SALES_ORDER_ITEM` (Flow B's paste format). **Stage 1** `RPT_SOI` (the base
TABLE — `V_RPT_SOI` lacks `IS_MARKETPLACE`) → unit price + Retail/Marketplace split (`subpopulation`).
**Retail**: NAV `Posted Sales Invoices` + `Posted Sales Invoice Line` (`AIG_Nav_DW`, keyed on
`id_company` + `No_`/`Document No_` = `PACKAGE_NUMBER`; sampled line = `Line No_` = `COD_BOB_SALES_ORDER_ITEM`;
lines with `Quantity = 0` are filtered out) + `glr` = the invoice's `G_L Entries` (source **SALES**, all accounts;
the receivable accounts `FLOWC_RETAIL_AR_ACCOUNTS = ['13003','13005']` sum to the invoice total incl. VAT).
Checks: *NAV invoice item VS SOI*; *Invoice header VS Invoice items*; *Invoice header VS NAV GL entries*.
**Marketplace**: hop 1 `ringcodes` (item → statement code, + PO/down payment for those few items — the text
`notes` join lives HERE, not on the big query), then in parallel hop 2 `ring` (all transactions of those
statements: MPL type via the insurance join, payout, balances) and `gl` (NAV `G_L Entries`, **all accounts** of
`Document No_` = the statement code with its leading `P` replaced by `I` (`flowCIsDoc_`: `PS…` → `IS…`, fortnightly
`PF…` → `IF…`, `PB…` → `IB…`; until 28 Nov 2026 it was `'IS' + code.slice(2)`, which is the same for `PS` but pointed
`PF` / `PB` statements at a document that does not exist — verified on NAV), source PURCHASES — 18314 is the reconciled one, the rest shows the
document nets to zero). Checks: *Item Price Credit (RING) VS SOI*; *RING transactions VS RING statement*;
*NAV revenue VS RING revenue*. Tolerance `FLOWC_TOLERANCE = 5` (|diff| ≤ 5 → match; else variance — verdict
`uncertain`, never reject). Then Flow A's
task rules on the marketplace items (advance → contract + down-payment; regular → PoP, or VC screenshot when
unpaid; same insurance-join method as Flow A). Routing seeded by `seedFlowC()` / `reseedFlowCRouting()`.
**Query performance rules (measured on the gateway):** every WHERE names the sampled companies
(`ID_Company IN (…)`) **and** a per-company key list — RING/NAV indexes all lead with the company column;
statement/NAV windows are bounded by hop-1 dates (`flowCWindow_`: RING −1/+1 month, NAV −1/+3 months — NAV's
index leads on `Posting Date, Chart of Accounts No_`). Literal statement codes beat an `IN (subquery)` (412 s vs
605 s); the unbounded literal shapes ran 5–7 min, so expect the first executions to return *pending* and resume.
Evidence = ONE workbook per request, modelled on the reviewer's own file: `REC - MPL` / `REC - Retail` (Jumia
logo from `Assets.js` over A1:D5, title + period, four numbered section bands with a medium bottom rule, orange
`#FF6D01` header band with white bold text, Calibri 8, gridlines off, frozen at row 10, `#,##0 ;(#,##0);"-" `
— **no decimals**, every figure a **live formula** into the raw tabs: `VLOOKUP` on `SOI!B:H` for the unit price,
`SUMIFS` on RING / NAV / invoice tabs; a 4th **workbook-only** check "NAV completeness" = document nets to zero),
a `Data Extractions ->` divider tab, then raw `SOI` / `NAV_PostedSalesInvoices` / `NAV_PostedSalesInvoiceLine` /
`NAV_Retail` / `RING` / `NAV` (bold frozen header, autofilter, `yyyy-mm-dd`). Layouts live in `flowCMplLayout_` /
`flowCRetailLayout_` (column letters = the raw tabs' query columns — keep in sync with the SELECTs); the
renderer is the generic `buildXlsxFile_` sheet spec (rows with `=` formulas, styles, widths, images…). The
auditor export copies the workbook **once** into `Reconciliation (system)/` at the export root (every sample's
row points there — `auditExport` dedupes by file id). Deep detail in the **`flow-c-revenue-soi` memory**.

**Retail "Sales invoice" task (12 Nov 2026).** A Retail sample now carries TWO tasks: the system reconciliation and a
manual **`Sales invoice`** (Routing rule `retail_sales_invoice`, `population=retail` → Preparer; constants
`FLOWC_SALES_INVOICE` / `FLOWC_SALES_INVOICE_RULE` in FlowC.js). The preparer uploads the PDF Jumia issued to the customer;
the reviewer's AI check is its own prompt (`assessSalesInvoice_`, Review.js — routed from `assessAssignmentCore_`, NOT the
Flow-A-style per-document check): four named checks — document type, **invoice total incl. VAT = `inv_total`**
(NAV `Posted Sales Invoices`.`Amount incl_ VAT`, rounding ≤ `FLOWC_INVOICE_TOLERANCE` = 1) and **customer name =
`inv_customer`**. NAV keeps mostly the customer's FIRST NAME only, sometimes in Arabic script (seen on REQ_bc265bfa), so
the name rule is "recorded name is part of the printed name, transliteration allowed" — never tighten it to an exact match.
Fourth check, **invoice number**: NAV `No_` = the package number = `<OMS order number>-<suffix>` (288 of 288 invoice lines on
REQ_bc265bfa), so it passes when the PDF shows the full number OR the order number; a number that is absent or different
gives `uncertain` (the reviewer decides), never a reject on its own — only a wrong document type, total or customer rejects.
An `accept` that carries a failed check is downgraded to `uncertain`;
no recorded total (NAV invoice not found) → `uncertain` with no model call. The values come from the sample's
`detail_json` (already stored at extraction — no query change; new runs also store `inv_currency`). Card / export / review
window show *Customer* + *Invoice total* (`CA_FIELDS['Retail']`, `CA_FIELDS_EXPORT_`, `renderFlowCTask`; numeric keys via
`caFmt` / `CA_NUM_KEYS`).
**Adding the task to a request that is already running** (Setup.js, admin-run, editor): `previewFlowCSalesInvoiceTasks(id)`
(dry run, writes nothing) then `addFlowCSalesInvoiceTasks(id)` — wrappers `previewSalesInvoiceTasks_REQ_bc265bfa` /
`addSalesInvoiceTasks_REQ_bc265bfa`; with no id it takes the only Flow C request that is not closed. It appends ONE pending,
unassigned task per Retail sample that lacks it, adds the Routing rule if missing, re-derives each sample's status with the
normal rollup (a sample already past review shows `in_progress` again; its reconciliation task keeps its own status), bumps
`required_count` / `route_rule` LAST (= the per-sample "done" marker, so a half-finished run resumes without duplicates),
reopens a `closed` request to `enriched`, and logs `TASK_BACKFILL`. Existing tasks, evidence and extractions are never
rewritten. This is the pattern for any future "add a task to a live request" change. `addFlowCSalesInvoiceRule()` only adds
the rule (future requests). Triggers and the editor run HEAD; the invoice-specific AI check and the new card fields reach
the live `/exec` URL only once prod is promoted (done: prod = **@41**, 12 Nov 2026, deployed by João).

## Flow D — COGS by NAV value entry (built 16 Nov 2026 — live: seeded, two real requests by 23 Nov 2026)
Input = company code + NAV `Value Entry`.`Entry No_` (`EC_MA 14356476`, either order; `flowDParseSample_`). Each sampled
entry is the cost of an item sold / returned, or a later **adjustment** of that cost; the support is the vendor's purchase
invoice and, for an adjustment, the vendor credit / debit note behind it. Module `FlowD.js`, registered as `flowD`.
- **One query on LIVE NAV**, gateway server `finrec`, db `AIG_Nav_DW`: `select * from openquery([ERP_NAVBC01|02], '<inner>')`,
  one block per company, `union all`. Company → linked server / database / NAV company name = `FLOWD_COMPANIES` (8 companies;
  a new country = one line). openquery's string is capped at 8,000 chars → `flowDQuery_` splits a company's entry list into
  blocks (`FLOWD_OPENQUERY_MAX`). No date window (an entry number is unique within its company) — the period is a label and
  the module rewords the IPE checks (`ipeChecks` hook in `buildIpe_`).
- **Inner query** = recursive CTE `chain` from the sampled entry to the inbound entry it took its cost from
  (`Item Application Entry`), then on when that is not a purchase: member 1 = the origin NAV **recorded** (return / undone
  shipment / transfer); member 2 = a return receipt `R<order>-<nnnn>` with no recorded origin matched to the original sale on
  **order number + item** (`Guessed = 1`); `Hop < FLOWD_MAX_HOPS` (8; seen 5). Then one row per (sample, chain node, purchase
  value entry of document type 5 / 6 / 8) with `External Document No_` (= the vendor's own number, as printed on the PDF),
  `Item Charge No_` (`PP-` price protection, `BM-` back margin), vendor, OMS PO. The anchor is a LEFT join, so an entry with
  nothing applied still returns one row; an entry NAV does not have returns none → `not_found`.
- **Gateway CSV quirk:** a column holding a NULL anywhere arrives as floats (document type `6.0`, entry no. `70445007.0`) and
  rows come in no fixed order → read every code / id through `flowDCode_`, and never take "the first row" of a document
  (vendor number = first one filled in, document date = earliest posting date; receipts and documents are sorted).
- **What the app decides** (`flowDMapGroup_`): the purchase receipt(s) = nodes reached without a guess, else the guessed ones
  (a manual credit memo for several units fans out into several candidate receipts — all kept). Tasks, via the new
  **`taskUnits[rule_name]`** hook in `persistRunRows_` (units per Routing rule; `units` stays the shared fan-out of Flow B):
  one **`Purchase invoice`** per goods invoice (rule `cogs_purchase_invoice`, `cogs=yes`), at least one per sample, flagged
  `pending: 'not_invoiced' | 'no_receipt'` when NAV shows none; for an **adjustment** sample, one **`Credit / debit note`**
  per note that explains the amount (rule `cogs_credit_debit_note`, `notes=yes`) — `flowDExplain_`: amount = quantity × the
  document's per-unit amount `(Cost Actual + Cost Expected) / Valued Qty`, one document first, else the documents of one
  posting date; tolerance `FLOWD_TOLERANCE` 0.015 **and** ≤ 25 % of the amount. Other notes are listed on the card only
  (the team's own H1 2026 practice: only the explaining notes were delivered). Subpopulations `COGS - Original cost` /
  `COGS - Adjustment`, both in `PER_TASK_SUBPOPS` (per-task review, like Cash & POS). Line field is `purchase_order`, not
  `po` (`po` is in `LINE_STD_` and never reaches `detail_json`).
- **No invoice in NAV yet** (`pending` task) — **a file is mandatory** (João, 17 Nov 2026, replacing the 16 Nov "comment and
  no file" rule): the preparer uploads the invoice if the team has it, **otherwise the purchase order**; the card says so
  (`renderTaskCard`) and `submitAssignment` refuses a pending task without a file. The AI check (`assessCogsDocument_`,
  `isPending`) then accepts **an invoice or a Jumia purchase order**, and its third check is the **purchase order number**
  (`unit.po`) instead of the vendor document number NAV does not have. Left in place for tasks submitted under the old rule:
  no files → `uncertain` with no model call, and `reviewerSubmitTask` requires a note to the auditor when a pending task has
  no evidence (the preparer's comment never reaches them).
- **AI check** = its own prompt (`assessCogsDocument_`, Review.js, routed from `assessAssignmentCore_`): document type, vendor
  (NAV names carry suffixes like "Retail" / "NF" — "recorded name is part of the issuer's name", never exact), vendor
  document number; a missing number is `uncertain`, only a wrong document type or vendor rejects.
- **No screenshots** (João, 16 Nov 2026: the auditors will accept a system extract): no NAV-screenshot slot. The extraction
  CSV + the gateway's SOX workbook ship in the audit export; the module adds its own columns to "Samples & Tasks"
  (`exportHeaders` / `exportValues` hook in `auditExport`). A formatted "NAV value entries" workbook per request (the old
  screenshot + "breakdown" files) is the next step, not built.
- Validated on the 94 samples of H1 + Q3 2026 **through the gateway** (20 s): 94 found, amount = the auditors' on 94, a goods
  invoice for 85 (the hand query: 65), 9 pending, 114 tasks. Offline end-to-end test `test_flowd.js` (side-session notes).
  Open: two H1 Adidas Morocco samples where the team delivered an invoice NAV does not show on the receipt; preparer teams
  (one or per country) not decided. Deep detail in the **`flow-d-cogs` memory**.

## Flows E / F — Sponsored Products and Storage Fees, by RING transaction (built 28 Nov 2026 — in prod @52 and seeded since 29 Nov, no real run yet)
Two revenue streams the sellers pay through their statement (João, 28 Nov 2026). Same audit work as Flow C's marketplace
half, one step further down: the auditor hands us the **RING transaction** (legal entity + `Transaction_No`), so there is no
SOI to resolve and no "Item Price Credit VS SOI" check. **One module, two registered flows**: `FlowE.js`,
`RINGFEE_STREAMS` (`flowE` = Sponsored Products, `flowF` = Storage Fees — they differ only by name, subpopulation label and
the transaction types their sample is expected to hold). A third stream of the same shape = one entry there + its seed + its
subpopulation in `PER_TASK_SUBPOPS` / the client's `PER_TASK_SUBS`, `isRingFeeSub`, `CA_FIELDS` (+ `CA_FIELDS_EXPORT_`).
- **Input**: company code + transaction number per line, either order (`EC_IC  T2608052307281-EZUX3`;
  `ringFeeParseSample_`). A line with a number and **no company is refused** (dropping it would shrink the sample
  silently); a line with neither is ignored. Key = company & number (`SampleKey`).
- **Stage 1** = the sampled transactions (`RPT_TRANSACTIONS_SELLER`: type, Nav_Type, amount, seller, `notes`,
  `Payout_Statement_Code` — the transaction carries its statement, so there is no `ringcodes` hop).
  **The table has no index on `Transaction_No`** (its indexes lead with company + creation date): "company + period +
  numbers" took **6 to 10 minutes** on the gateway in both shapes (Flow C's per-company tuples, Flow A's flat `IN`). A RING
  number **starts with its creation day** (`T` + `yyMMdd`), so each sample is read from `[day − 2, day + 3)`
  (`RINGFEE_DAYS_BEFORE` / `_AFTER`, `ringFeeTxnDay_`), one branch per company and day, inside the request period:
  **20–30 s** for the same rows. Checked on 9.3 million transactions (3 weeks of 2026, 8 companies): every number has the
  format, the day is never more than **1 day** off `Created_Date` (51 rows at 1 day). A number without a readable day falls
  back to the whole period for its company (slow, never wrong). **Do not go back to the unbounded shapes.**
- **`ring` + `gl`** = Flow C's own builders, text for text (`flowCQueryRing_`, `flowCQueryGl_`), run **in parallel** straight
  after stage 1; the folds are Flow C's too (`flowCFoldRing_` / `flowCFoldGl_` take an optional line filter `pick`; without it
  they keep touching Marketplace lines only). A fix to the statement / NAV logic there applies here. Their windows come from
  the sampled transactions' dates (`ringFeeStatementRefs_` sets `ctx.data.codes` / `codeDates`). Measured (17 samples, six
  jobs at once on the gateway): statements 270–290 s (6,802 and 2,897 rows), NAV 170–215 s (43 s when run alone) → expect *pending* then resume,
  as on Flow C.
- **Checks** (`ringFeeFinalize_`, Flow C's marketplace checks 2 and 3, same tolerance `FLOWC_TOLERANCE`): *RING transactions
  VS RING statement*; *NAV revenue VS RING revenue* (18314 = the statement's REVENUES). **Both are at statement level** (all
  transaction types of the statement). A statement that is still open has balances that do not add up yet and no NAV
  document → `variance` / `missing` → verdict `uncertain` (never reject); re-run the request once it is closed.
- **Tasks** (Routing, seeded by `seedFlowE()` / `seedFlowF()`; `reseedFlowERouting()` / `reseedFlowFRouting()`):
  `recon_ring` (`recon=yes` → Reviewer role = the SYSTEM reconciliation), `statement_paid` (`paid=yes` → *Proof of payment*),
  `statement_unpaid` (`paid=no` → *VC screenshot (Unpaid)*). **No MPL-advance split** (João: one task, PoP or VC
  screenshot). Paid = `Paid_At_Date` filled, as Flow A — a statement with a negative balance, or a payout row without a
  paid date, is "unpaid".
- **Workbook** = Flow C's renderer (`flowCRecSheet_`): `REC - <stream>` (three sections: the sample with its amount read
  from the statement extract, RING VS statement, RING VS NAV — every amount a live formula), `Methodology`
  (`ringFeeMethodology_` — **edit it whenever a filter, window, join or check changes here or in the two Flow C builders**),
  the divider, raw `Sample` / `RING` / `NAV`. `RING` and `NAV` always exist (a placeholder tab when nothing was extracted),
  or the formulas would show `#REF!`. Column letters = the SELECT lists of `flowCQueryRing_` / `flowCQueryGl_`.
- **IPE**: one more check, *Sample population* (`ipeChecks`): how many sampled transactions are of the stream
  (`typeRule`: type starts with "Sponsored" / contains "Storage"). **Not a filter** — another type is reconciled the same
  way and flagged.
- **Screens**: cards and export `CA_RINGFEE` / `CA_RINGFEE_EXPORT_` (type, amount, date, statement, closing balance, paid
  at, paid amount, payout method, provider, reference; seller as `short code :: name`); review / audit windows =
  `renderFlowCTask` with `ringFeeFactsHtml` (`isReconSub` = Flow C or RING fee). The New-request form needs a reviewer
  (`REVIEWER_FLOWS`). AI check of the preparer's document = the Flow-A-style per-document check, with stream facts in
  `buildFacts_` (the evidence is about the **whole statement**, not the fee amount; paid-out amount given; no MPL type).
- **Audit export**: own columns on "Samples & Tasks" (`exportHeaders` / `exportValues`: type, date, seller, statement,
  closing balance, paid at, NAV document); the workbook goes once into `Reconciliation (system)/` with its methodology.
- **Validated** on 17 real transactions of 5 Aug and 24 Nov 2026, 8 countries, through the gateway: 17 found; all 13 closed
  statements — weekly `PS`, fortnightly `PF`, `PB` — match on both checks (largest difference 2.23); the four statements
  still open on 28 Nov show variance / missing as expected. Offline end-to-end test `test_flowe.js` (110 checks, the real
  CSVs; side-session notes), browser check of the four roles.
- **Seen in NAV, not built**: the statement document posts each fee type to its own revenue account, net of VAT (e.g. a
  statement holding only Sponsored Products: 18314 = +10,000, 30022 = −8,474.58, VAT 18622 = −1,525.42; storage-heavy
  statements load 30023). A check "this stream's transactions on the statement = its NAV revenue account" would be
  stream-specific, unlike check 2 — account mapping and VAT rates per country would have to be confirmed first.
- **Possible speed-up, not built**: a statement code also carries its start date (`PS260803…`), so the `ring` / `gl` windows
  could be bounded per statement instead of over the whole sample — that would change Flow C's live queries.

## Load times, CFO dashboard, access log (20 Oct 2026, Gonçalo)
Measured on the Executions log (149 calls, 14–20 Oct): every call opened Config for the role, then Data, and read
3–4 whole tabs; a screen cost 4–5 s server-side and the first open ~12.5 s. Now:
- **`Cache.js`**: `readTabsCached_(names)` serves tabs from CacheService. Config tabs: 5-min TTL (BankRec roster
  pattern). Data tabs: keyed on a per-tab version `DV_<tab>` (script property) that **every** Db write helper
  (`appendObject_`/`updateRowById_`/`deleteRowById_`) bumps via `noteTabWrite_` **after** `SpreadsheetApp.flush()`.
  **Only read paths use the cache** (lists, details, dashboard, getUsers/getFlows/getRouting/getPeriods/getSetting).
  Actions (submit/review/close/return/assign/enrich/export/AI) keep `readObjects_` on the sheet — never decide on a
  cached copy. A new write path that bypasses the three helpers MUST call `noteTabWrite_(tab)`. Hand edits of the
  sheets: run `flushAppCache()` in the editor (or wait for the TTL). Spreadsheets open once per execution (`__ssOpen_`).
- **Actions (21 Oct 2026)**: `Db.js` keeps an **execution-local memo of FRESH sheet reads** (`__tabMemo_`, Data
  spreadsheet only — never the CacheService copy). A decision read (`readObjects_`, so `findAssignment_`/`findLine_`/
  `getAssignments`/the rollup) reuses it only while nothing was written to that tab since and it is ≤5 s old
  (`MEMO_FRESH_MS_`); after a write the next read goes back to the sheet, so the rollup always sees its own write and
  any concurrent one (tested: two auditors closing sibling tasks at once still closes the sample). `updateRowById_`
  only needs the row number (rows of Requests/Sample_Lines/Assignments are never deleted; appends don't shift rows), so
  it uses a memo ≤30 s old, written or not, and falls back to a fresh read when the id is missing; `deleteRowById_`
  always reads the sheet and drops the memo. Each run of adjacent patched columns is written with ONE `setValues`;
  gap columns are never rewritten (a concurrent write to them survives). `noteTabWrite_` still runs after every write.
  A new direct write to a Data tab must call `forgetTab_(tab)` as well as `noteTabWrite_(tab)`. Offline proof:
  `scenario.js`/`compare.js`/`memo-test.js` in the 21 Oct side-session notes (68 action calls on the real Data
  export: results, refusals and all Data tabs identical to the previous code).
- **Boot**: `doGet` embeds `{user, canDash, dash?}` into Index.html (string placeholder `"__ASM_BOOT__"` — a
  `/*comment*/` placeholder does NOT survive HtmlService), so the client skips the getCurrentUser round trip; the
  client starts the first screen on the next tick (stage configs must be defined first). pdf.js loads on first PDF.
- **Client**: `RUN()` = timed `google.script.run` (Proxy); screens keep their last copy (`MEMO`) and refresh quietly;
  the Request screen is one call (`requestScreen`).
- **CFO dashboard** (`Dashboard.js`, first tab): Administrators + Settings `dashboard_viewers` (comma list), never
  Auditors (`canSeeDashboard_`). No AI output, no comment. **Reworked 25 Nov 2026 (João):** six tiles (a "With preparers"
  tile was missing), then ONE ROW PER REQUEST, oldest first — it used to group by stream, which merged Cash Anchor H1 and
  Q3. A row opens (client state `dashOpen` / `dashMode`) to a "Where the time went" bar and a switch **By country**
  (samples, heat cells) | **By person** (TASKS — a sample can have several preparers: each preparer's tasks by status,
  "Avg days with them", share of time; then the reviewer and the auditors as a group, with who closed / returned). The
  per-stream grid, the two charts, "Tasks by status" and "Method & controls" are gone; `checks[]` in the payload holds
  only the checks that FAIL (orphan rows, a history that does not land on its status) and shows as a "Data check" line.
  - **Time per holder = replay of `Activity_Log`** (`dashReplayTask_`, nothing stored, works for requests that were
    already closed): a task is with nobody / its preparer / the reviewer / the auditors; hand-overs = `DASH_TASK_EV_`
    (task actions) and `DASH_LINE_EV_` (whole-sample actions, applied only to the tasks they concern). An auditor's
    return went to the preparer before 23 Nov and to the reviewer since: decided by what happened next (a preparer's
    submit → it was with the preparer). The replayed final stage is compared with the task's status — a mismatch is
    counted and shown, never trusted (0 of 179 on the 25 Nov Data export). **If an action's name or meaning changes,
    update the two maps.** Calendar days. "Avg days with them" = their days / the tasks they held (every stay counted,
    the sum is the cell's hover text), so the column does not add up top to bottom; share = days / all task-days of the
    request. App reconciliations sit on the reviewer's desk from extraction (that is reviewer time).
  - **Per-task assignment log (`ASSIGN_TASKS`, Assign.js `logAssignedTasks_`)**: the `ASSIGN` line only said how many
    tasks a save touched. Now each save also writes ONE line on the request, details =
    `{"v":1,"tasks":[[assignment_id, from, to], …]}` (only the tasks whose assignee changed; one `appendRow`, so a big
    save is not slower and cannot collide with another execution's line). Readers: the replay (a reassigned task keeps
    its previous preparer's days with them) and Sample history (`taskTimeline` expands it into `TASK_ASSIGN` events on
    each task). Tasks assigned before it existed (`approx` in the payload, said on the page): "not assigned" runs to
    the request's first `ASSIGN` save and all preparer days go to today's assignee.
  - The payload is cached only under 90,000 chars (`cachedJson_`): ~2.2k per request, so beyond ~40 requests it is
    rebuilt on every open — trim it (or page the closed requests) before that. The cache key now includes the
    `Activity_Log` version (key prefix `DASH2`).
- **Access_Log** (Data tab, created on first write; also in SCHEMA): every open / call / dashboard view with user,
  role, outcome (served/refused), server_ms, client_ms, scope, visit — client beacon `logUi`, refusals server-side.
  Read it for before/after numbers. Activity_Log stays the SOX trail.
- **SoD fixes**: `reviewDetail(…,'audit')` strips `ai_verdict/ai_summary` server-side (they used to reach the
  auditor's browser, hidden only by the UI); `taskTimeline` refuses Auditors; screens get the Requests row without
  `ipe_json`/`stages_json` (`slimRequest_`).
- **Look**: BankRec direction C (white top bar with tabs, orange underline = chrome only; state colours
  `--st-done/audit/review/todo/nf` on progress bars, tiles and charts). Offline harness + tests in the 20 Oct
  side-session notes (`harness.js`/`test.js`: real server code, mocked services, real Data export).

## Text in cells: `sheetText_` (25 Nov 2026)
Sheets reads a cell starting with `=` `+` `-` `@` as a formula. The first `AUDIT_FOLDER_SYNC` lines began with
"+9 file(s)" → the 15 lines of 23–25 Nov show `#ERROR!` in Activity_Log (João: **leave them** — the original text is
still in each cell's formula bar; the log is append-only and is not edited after the fact). `sheetText_` (Db.js) adds a
leading space to such text; it is applied in `logActivity` (every log line), to the preparer's comment
(`submitAssignment`) and to an uploaded file's name (`uploadEvidence`) — the two cells a preparer fills with free text;
a formula there could read any cell of the Data sheet and be served back to them. Notes of the reviewer / auditor are
safe by their prefix. **Any new cell holding free text that the app does not prefix must go through `sheetText_`.**

## Emails (30 Nov 2026 — in prod since @53, attachment since @54; sender installed and working, per João on 15 Dec 2026)
João's ask: emails and alerts, first step = announce a new request the moment it is created; sent from the team's service
account `finops.automations@jumia.com` (a real account João can sign into); a switch in the New request window to send it
for real or only to himself.
- **The app never sends.** It builds the email and appends ONE row to the Data tab **`Email_Outbox`** (status `queued`).
  A **separate Apps Script project** (`mailer/Mailer.js` + a copy of `Assets.js` for the logo), bound to the Data
  spreadsheet, runs every minute on a trigger **installed by finops.automations** and sends the queued rows with `MailApp`,
  so the email really leaves from that account. Why separate: mail sending in the app's own project would add a permission
  that the deployer must re-approve right after the push (triggers run the pushed code — the AI pre-check and the audit
  folder sync would stop until then), and the service account would have had to approve every scope of the app. The app's
  manifest and permissions are unchanged; the mailer's scopes are this spreadsheet only + send mail + its own triggers.
- **`Notify.js`**: `newRequestFacts_` (read from the stored rows — the email can never say what the app does not show),
  `newRequestRecipients_`, `newRequestEmail_` → `{subject, html, text, to, cc, test}`; `queueEmail_(mail, meta)`;
  `announceRequest_(requestId, mode)` — called by `finalizeRun_` (Code.js) once `persistRun_` has stored the request,
  **never throws** (a mail problem must not undo a request; result in `ret.email`, logged `EMAIL_QUEUED` /
  `EMAIL_QUEUE_FAILED`). Mode comes from the client: `payload.notify` = `'all'` | `'me'`; **anything else = no email** (a
  browser tab opened before the switch existed sends none — it must not announce by surprise).
- **Recipients** (`'all'`): To = reviewer + auditor(s); Cc = `audit@jumia.com` + the creator (unless already on To).
  `'me'` = the same email only to the creator, subject `[TEST] …`, amber banner listing who would have received it.
  Reply-To = the creator. **@jumia.com only**, enforced twice (app: left out + named in the toast and the log; sender:
  the whole row refused) — anyone who can edit the Data sheet can write a row, so the sender must never mail outside.
- **Content rules** (header of Notify.js): counts, references, dates, people, a link. No AI output, no comment, no seller /
  customer name, no evidence — an email can be forwarded. Tables + inline styles only, logo inline (`cid:jumia`), a
  plain-text twin. Layout: João's review of 30 Nov removed the "Sent to …" footer line and the "Next: …" paragraph —
  do not bring them back. Subject: `New audit request — <PBC ref or stream> · <period> · due <date>`.
- **Attachment: `execution_log.jsonl` (14 Dec 2026, João).** The announcement carries the SQL gateway's own log lines of
  the request's extractions, verbatim — the same text, built the same way, as `Execution log/execution_log.jsonl` of the
  audit folder (`requestGatewayIds_` = the ids of `exportExtractions_`; `requestExecutionLog_` → `gatewayLogLines_`).
  The lines hold ids, times, server / database, row counts, file names, hashes, `requested_by`, `description` — the query
  only as its hash, no data row — so the content rules hold.
  - **The gateway writes a job's line AFTER its result** (evidence workbook and audit record first) and Drive then carries
    the log here, so right after an extraction the last line(s) may be missing. The email is **not queued while the log
    is incomplete**: `announceRequest_` looks again every 5 s for 20 s (never past 320 s of the execution), then hands
    over to a background check — script property `NTF_WAIT_<requestId>` (`{mode, by, since, tries}`) + a one-off trigger
    `runPendingAnnouncements_` (own handler, every minute while anything waits, script lock; it runs as the deployer, so
    the creator comes from `by`, never the session). Result status **`waiting`** (log `EMAIL_WAITING`, said in the toast).
    After 12 checks or 30 min the email leaves with what there is and **says so** (amber box, a "2 of 3 extractions" line,
    the plain text, the `EMAIL_QUEUED` log line); no line at all, an unreadable log or a log over 100,000 bytes → sent
    without the file, saying why. If the trigger cannot be created the email leaves at once, flagged. **Never send it
    silently without the file.**
  - A just-created request is searched only in the newest 16 MB of the log (`gatewayLogLines_(ids, maxBytes)` — the log is
    ~30 MB / 32,000 lines in Dec 2026, and a line that is not there yet must not cost a read of the whole file on every
    look); the export and the editor's `sendRequestEmail` (`wholeLog`) read all of it. `gatewayLogLines_` now also fails
    with an error instead of looping when one line fills a whole 8 MB chunk.
  - **Transport**: the file travels in the outbox row — `attach_name`, `attach_type`, `attach_sha256` (of its bytes),
    `attach_b64`, `attach_b64_2`, `attach_b64_3` (base64, 45,000 characters per cell, **each cell starts with `b64:`** so
    Sheets can never read a piece as a formula or a number). The sender (`mailerAttachment_`) joins, decodes, re-hashes and
    **refuses the email (`failed`) on any mismatch** — it never leaves without the file it announces, nor with another
    one. No new permission on either script. The columns are optional for the sender (`MAILER.needs` unchanged): an old
    row, or an email queued without a file, is sent as before. `notifyOutbox_` adds missing columns at the END of an
    existing tab (the live tab predates them).
  - **Order of deployment: the sender first, then the app.** A sender that does not know the columns would send the
    announcement without its attachment, silently.
  - `newRequestEmail_(requestId, mode, me, now, log)`: no `log` argument → the email does not mention an execution log.
- **`Email_Outbox`** (SCHEMA.data, in `UNCACHED_TABS_`, created on the first email): `email_id, queued_at, kind,
  request_id, mode, requested_by, to, cc, reply_to, subject, text, html, html_2, html_3` (the HTML is cut at 45,000
  characters per cell) `, status, attempts, attempt_at, sent_at, sent_by, error`. **The column names are the contract with
  the sender.** The app only appends; the sender writes only the last six columns and **no other tab** (it cannot move the
  app's per-tab cache versions). Rows are never deleted — the tab is the send log.
- **Sender rules** (`mailer/Mailer.js`): `install()` and the handler refuse any account other than finops.automations;
  script lock; a row is marked `sending` before the email leaves — a run killed in between leaves it there, after 10 min
  it becomes `check` and is **not** resent by itself; a failed send is retried, 3 attempts, then `failed` with the error;
  quota reached → stays `queued`; a row queued more than a day ago → `expired`, not sent (emails queued while the sender
  was off must not all leave late); 20 emails per run. Editor functions there: `install`, `uninstall`, `mailerStatus`.
- **No silent failure**: the toast after creation says what happened to the email (on its way to n / test / could not be
  queued / left-out addresses / "earlier emails are still waiting — the sender may not be running" when a row has been
  `queued` for more than 10 min, `notifyStalled_`). Admin, in the app's editor: `emailOutboxStatus()`,
  `sendRequestEmail(requestId, 'me' | 'all')` (queue the announcement of an existing request again; default = a test).
- **Client**: switch "Announce the request by email" in the New request window, **on by default** (João), with a hint
  line; it keeps the state the user left it in until the page is reloaded.
- **Set-up, once.** Done 30 Nov 2026: the mailer project "Audit Samples Manager - mailer", bound to the Data spreadsheet
  (`19He94AU3I4jQRSGrDBpYfy6_ydBXNSQ89B1h3CGDvVQ`), script id `1PzhKJLR3xo0sMfAmSt_7SSV-fV6FA-K4BhPb4zFlTR6Dnws0BhyXILbO`,
  owned by João, code pushed. Its link lives in `mailer/.clasp.json` (git-ignored, like the app's). **To update the sender:
  `clasp push --force` from inside `mailer/`** — only with that `.clasp.json` present: clasp 3 walks up to the parent
  folder's `.clasp.json`, so without it the command would push to the APP project. (The project was created from a
  temporary folder for the same reason; `clasp create` also overwrites `appsscript.json` with a default manifest.)
  Installed by João (confirmed 15 Dec 2026): signed in as finops.automations, Data sheet → Extensions → Apps Script →
  `install`. A push of the sender needs no new `install` or approval as long as its permissions do not change (the
  trigger runs the latest pushed code). If the sender ever stops, emails only queue (and expire after a day).
- **Not verified on Google** (offline tests only — `test_notify.js`, 177 checks since 14 Dec, app + sender on mocked
  services): that a time trigger of a bound script works with the `spreadsheets.currentonly` scope, the look of the email
  in Gmail / Outlook, the inline logo, the attachment as received, and **how long the gateway's log line really takes to
  reach Drive** after an extraction (it decides how often an email is `waiting`). The first test email (switch off) is the
  live check.
- **A new email** = a template function returning `{subject, html, text, to, cc, attachment?}` + `queueEmail_`. Reminders will need
  their own time trigger in the app (deciding what to send) — the sender stays as it is.

## Roadmap / next
- **Flows E / F** (Sponsored Products, Storage Fees), in prod @52 and seeded since 29 Nov 2026: first real run by João in
  production — check the gateway timings and the workbook. Preparer teams not decided.
- **Flow D** is live (two real requests by 23 Nov 2026). Next: the "NAV value entries" workbook (system extract), preparer teams.
- **Flow C first real run**: `setup()` (adds `Requests.stages_json`) → `seedFlowC()` → run the H1 2026 sample on
  the `/dev` deployment → check the gateway timings + the workbook → then promote to prod.
- **Pilot** of Flows A/B continues in production.
- **Emails**: the "new request" announcement is live and arriving (João, 15 Dec 2026). To confirm on the first request
  after @54: the email carries `execution_log.jsonl`, and how long it waits for the gateway's log. Next emails not built: reminders (default provisional:
  due +1 week, daily, escalate at due date) and their time-driven trigger; task assigned / returned / ready for audit.
- Possible next: refine Flow B after first real Q2 run (a column tweak may surface), or add a new flow
  (adding a flow = Flows/Periods/Routing rows + one module + register in Flows.js).

## Dev workflow
- **Deploy**: `clasp push --force` MUST run under Node **v24.16.0** (system 24.17.0 breaks clasp):
  `export PATH="/c/Users/joao.araujo/node-v24.16.0:$PATH" && clasp push --force`. Then redeploy the web app.
  Commit with `Co-Authored-By: Claude Opus 4.8`. Repo: `github.com/JAraujoJM/audit_sample_manager`.
- **After a schema change** (new SCHEMA columns): run `setup()` once in the Apps Script editor, then the
  relevant `reseed*()` (e.g. `reseedFlowBRouting()`, `seedFlowC()`). Client-only changes just need a redeploy.
- **Prod vs dev**: `clasp push` updates the project (= the `@HEAD` `/dev` deployment). The prod `/exec` URL is a
  **versioned deployment** (`@NN`) — promote with
  `clasp deploy -i <deploymentId> -d "<note>"` only when asked; it changes what live users run.
- **Heavy SQL**: the FinRec MCP times out on queries over ~30 s — benchmark through the gateway itself
  (drop a job JSON into `FinRec Outside Teleport/Requests_Pending`, poll `Responses/`, read `Logs/audit.jsonl`
  for `duration_seconds`). The gateway allows 45 min of SQL; the app polls 5.5 min per execution and resumes.
- **Verify before push**: syntax-check Index.html inline scripts via `node -e` (`vm.Script` per `<script>`)
  and `node --check` on `.js` files; browser-verify by concatenating a scratchpad mock (a
  `window.google.script.run` shim) + Index.html into `_preview_ai.html` **inside the project folder**
  (files outside it render as static snapshots — CSP blocks scripts), navigate `file://`, drive with
  javascript_tool, then delete `_preview_ai.html` before push.
- UI must stay Apple-minimal and consistent across views (see `ui-design-apple-minimal` memory).
