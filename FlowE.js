/**
 * Flows E / F — Sponsored Products and Storage Fees, sampled by RING TRANSACTION.
 * ----------------------------------------------------------------------------
 * Two revenue streams the sellers pay through their account statement. Same audit work as
 * the marketplace half of Flow C, one step further down: the auditor hands us the RING
 * transaction itself (company + Transaction_No), so there is no sales-order item to resolve
 * and no "Item Price Credit VS SOI" check.
 *
 *   stage 1  RPT_TRANSACTIONS_SELLER → the sampled transactions (type, amount, seller, the
 *            statement that carries each of them).
 *   ring     every transaction of those statements + payout + statement balances — FLOW C'S
 *            OWN QUERY (flowCQueryRing_), unchanged.
 *   gl       NAV G/L entries of each statement's 'IS…' document — FLOW C'S OWN QUERY
 *            (flowCQueryGl_), unchanged.
 *   Both run in parallel straight after stage 1 (neither depends on the other).
 *
 * Per sample:
 *   • a SYSTEM task "Reconciliation (system)" — two checks, Flow C's marketplace checks 2 and 3:
 *       RING transactions VS RING statement   (opening + transactions = closing balance)
 *       NAV revenue VS RING revenue           (NAV account 18314 = the statement's REVENUES)
 *     assigned to the request's reviewer and submitted at once (see persistRun_).
 *   • ONE preparer task: "Proof of payment" when the statement is paid, "VC screenshot (Unpaid)"
 *     when it is not. No MPL-advance split: these fees are not consignment sales.
 *
 * One module, two registered flows (Flows.js): the streams differ only by name, subpopulation
 * label and the transaction types their sample is expected to hold (RINGFEE_STREAMS). A third
 * stream of the same shape = one more entry there + its seed + its subpopulation in
 * PER_TASK_SUBPOPS / the client lists.
 *
 * The folds reuse Flow C's (flowCFoldRing_ / flowCFoldGl_ with a line filter), so a fix to the
 * statement or NAV logic there applies here too. Query rules: see FlowC.js (company + key list
 * in every WHERE, literal dates, sqlLiteral_ on every sample value).
 */
var RINGFEE_STREAMS = {
  flowE: { id: 'flowE', name: 'Sponsored Products', sub: 'Sponsored Products', typeRule: /^sponsored\b/i,
           typeText: 'Transaction_Type starting with "Sponsored" (Sponsored Products, Sponsored Brands and their credits)' },
  flowF: { id: 'flowF', name: 'Storage Fees', sub: 'Storage Fees', typeRule: /storage/i,
           typeText: 'Transaction_Type containing "Storage" (Storage Fee, Warehouse Storage Rent)' }
};
var RINGFEE_SUBS = [RINGFEE_STREAMS.flowE.sub, RINGFEE_STREAMS.flowF.sub];
function isRingFeeSub_(sub) { return RINGFEE_SUBS.indexOf(String(sub || '')) !== -1; }

var RINGFEE_RECON       = 'Reconciliation (system)';   // Routing.required_evidence of the system task
var RINGFEE_RECON_RULE  = 'recon_ring';
var RINGFEE_PAID_RULE   = 'statement_paid';             // → Proof of payment
var RINGFEE_UNPAID_RULE = 'statement_unpaid';           // → VC screenshot (Unpaid); "unpaid" in the name drives the colour key (styleKey_)

function flowE_() { return ringFeeFlow_(RINGFEE_STREAMS.flowE); }
function flowF_() { return ringFeeFlow_(RINGFEE_STREAMS.flowF); }

function ringFeeFlow_(S) {
  var any = function () { return true; };   // every found line of these flows is a statement line
  return {
    id: S.id,
    sampleKey: 'SampleKey',
    requiresReviewer: true,       // the reconciliation task is assigned to the request's reviewer

    parseSample: function (text) { return ringFeeParseSample_(text); },

    buildQuery: function (items, p) { return ringFeeQuerySample_(items, p); },

    /** Stage-1 row → line fields + the routing facts (paid is confirmed by the `ring` fold). */
    mapRow: function (cell) {
      return {
        document_no:       cell('Transaction_No'),
        company:           cell('ID_Company'),
        subpopulation:     S.sub,
        amount:            cell('Transaction_Amount'),
        vendor:            cell('Vendor_Name'),
        vendor_short_code: cell('Vendor_Short_Code'),
        statement:         String(cell('Payout_Statement_Code') || '').trim(),
        txn_type:          cell('Transaction_Type'),
        nav_type:          cell('Nav_Type'),
        created_date:      String(cell('Created_Date') || '').slice(0, 10),
        sku:               cell('sku_simple'),
        txn_notes:         String(cell('notes') || '').slice(0, 300),
        facts: { recon: 'yes', paid: 'no' }
      };
    },

    stages: [
      {
        tag: 'ring', label: 'RING — full statements', server: 'finrec', database: 'AIG_Nav_Jumia_Reconciliation',
        refs: function (mapped, ctx) { return ringFeeStatementRefs_(mapped, ctx); },
        buildQuery: function (refs, p, ctx) { return flowCQueryRing_(refs, p, ctx); },
        fold: function (csv, cell, mapped, ctx) { flowCFoldRing_(csv, cell, mapped, ctx, any); }
      },
      {
        tag: 'gl', label: 'NAV G/L entries (statement revenue)', server: 'finrec', database: 'AIG_Nav_DW',
        refs: function (mapped, ctx) { return ringFeeStatementRefs_(mapped, ctx); },
        buildQuery: function (refs, p, ctx) { return flowCQueryGl_(refs, p, ctx); },
        fold: function (csv, cell, mapped, ctx) { flowCFoldGl_(csv, cell, mapped, ctx, any); }
      }
    ],

    finalize: function (mapped, ctx) { ringFeeFinalize_(mapped, ctx); },

    evidenceWorkbook: function (mapped, ctx) { return ringFeeWorkbook_(S, mapped, ctx); },

    methodology: function (sources) { return ringFeeMethodology_(S, sources); },

    /** One more IPE line: does the sample hold the transaction types this stream is about? */
    ipeChecks: function (checks, ctx) {
      var found = 0, other = {};
      ((ctx && ctx.mapped) || []).forEach(function (mr) {
        if (!mr.found) return;
        found++;
        var t = String(mr.mapped.txn_type || '').trim();
        if (!S.typeRule.test(t)) other[t || '(no type)'] = (other[t || '(no type)'] || 0) + 1;
      });
      var names = Object.keys(other), off = 0;
      names.forEach(function (k) { off += other[k]; });
      return (checks || []).concat([{
        name: 'Sample population',
        method: (found - off) + ' of ' + found + ' sampled transactions found are of this stream — ' + S.typeText +
                (names.length ? '. Other types in the sample: ' + names.map(function (k) { return other[k] + ' × ' + k; }).join(', ') : ''),
        result: names.length ? 'Flag' : 'Pass'
      }]);
    },

    /** Extra columns of the audit export's "Samples & Tasks" tab. */
    exportHeaders: ['Transaction type', 'Transaction date', 'Seller code', 'Seller', 'Statement', 'Statement closing balance', 'Paid at', 'NAV document'],
    exportValues: function (line, det) {
      det = det || {};
      var tz = 'UTC'; try { tz = Session.getScriptTimeZone() || 'UTC'; } catch (e) {}
      return [det.txn_type || '', det.created_date || '', det.vendor_short_code || '', line.vendor || '', line.statement_code || '',
              (line.closing_balance === '' || line.closing_balance == null) ? '' : line.closing_balance,
              toDateStr_(line.paid_at, tz), det.nav_doc || ''];
    }
  };
}

/* ---------- sample parser (company + RING transaction number per line) ----------
 * Either order, separated by a tab, comma, semicolon or space. A line with neither (a header,
 * a blank) is ignored; a line that holds a transaction number but no company is REFUSED —
 * dropping it silently would shrink the sample without anybody noticing. */
var RINGFEE_COMPANY_RX = /^[A-Za-z]{2}_[A-Za-z]{2}$/;
var RINGFEE_TXN_RX = /^T\d{6,}[A-Za-z0-9-]*$/i;          // T2608052307281-EZUX3
function ringFeeParseSample_(text) {
  var seen = {}, out = [], bad = [];
  String(text || '').split(/[\r\n]+/).forEach(function (line, i) {
    var cells = (line.indexOf('\t') !== -1 ? line.split('\t') : line.split(/[;,\s]+/))
      .map(function (s) { return s.replace(/^['"\s ]+|['"\s ]+$/g, ''); }).filter(Boolean);
    var company = '', txn = '';
    cells.forEach(function (c) {
      if (!company && RINGFEE_COMPANY_RX.test(c)) { company = c.toUpperCase(); return; }
      if (!txn && RINGFEE_TXN_RX.test(c)) txn = c.toUpperCase();
    });
    if (!txn) return;
    if (!company) { bad.push('line ' + (i + 1) + ' (' + txn + ')'); return; }
    var key = company + txn;
    if (seen[key]) return;
    seen[key] = true;
    out.push({ key: key, company: company, txn: txn, ref: txn });
  });
  if (bad.length) {
    throw new Error('No company code next to the transaction number on ' + bad.slice(0, 5).join(', ') + (bad.length > 5 ? ' and ' + (bad.length - 5) + ' more' : '') +
                    ' — each line needs the legal entity (e.g. EC_IC) and the RING transaction number.');
  }
  return out;
}

/* ================================ STAGE 1 ================================ *
 * The sampled transactions.
 *
 * RPT_TRANSACTIONS_SELLER has NO index on Transaction_No: its indexes lead with the company and
 * the creation date. Measured on the gateway (28 Nov 2026, 9 + 8 transactions, an H2 window):
 * "company + period + numbers" took 6 to 10 minutes in both shapes — Flow C's per-company tuples
 * and Flow A's flat IN list — because it reads a half-year of every sampled company.
 * A RING transaction number starts with its creation day (T + yyMMdd: T2608052307281-EZUX3 was
 * created on 2026-08-05), so each sample is read from a window of a few days around that day
 * (RINGFEE_DAYS_BEFORE / _AFTER), inside the request period: one short range seek per company
 * and day. A number without a readable day falls back to the whole period for its company
 * (slow, never wrong). The window is an access path, not a filter on the result: the row must
 * still carry the sampled company and number.
 */
var RINGFEE_DAYS_BEFORE = 2, RINGFEE_DAYS_AFTER = 3;     // window = [day - 2, day + 3) around the day in the number
/** The creation day written in a RING transaction number, 'yyyy-mm-dd' ('' when unreadable). */
function ringFeeTxnDay_(txn) {
  var m = /^T(\d{2})(\d{2})(\d{2})/i.exec(String(txn || '').trim());
  if (!m) return '';
  var y = 2000 + Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  var dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return '';   // not a real date
  return y + '-' + m[2] + '-' + m[3];
}
function ringFeeQuerySample_(items, p) {
  var DB = p.database, S = "'" + p.fyStart + "'", E = "'" + p.fyEnd + "'";
  var refs = items.map(function (i) { return { company: i.company, txn: i.txn }; });
  // One branch per company and day: (company = X AND created in the day's window AND number IN (…)).
  var groups = {}, order = [];
  items.forEach(function (i) {
    var c = flowCUp_(i.company), t = String(i.txn || '').trim();
    if (!c || !t) return;
    var day = ringFeeTxnDay_(t), k = c + '|' + day;
    if (!groups[k]) { groups[k] = { company: c, day: day, txns: {} }; order.push(k); }
    groups[k].txns[t] = true;
  });
  var branches = order.map(function (k) {
    var grp = groups[k];
    var win = grp.day
      ? " AND t.[Created_Date] >= DATEADD(DAY, -" + RINGFEE_DAYS_BEFORE + ", '" + grp.day + "') AND t.[Created_Date] < DATEADD(DAY, " + RINGFEE_DAYS_AFTER + ", '" + grp.day + "')"
      : '';
    return '(t.[ID_Company] = ' + sqlLiteral_(grp.company) + win + ' AND t.[Transaction_No] IN (' + Object.keys(grp.txns).map(sqlLiteral_).join(',') + '))';
  });
  return [
"SELECT t.[ID_Company]",
"      ,CONCAT(t.[ID_Company], t.[Transaction_No]) AS 'SampleKey'",
"      ,t.[Transaction_No]",
"      ,CONVERT(date, t.[Created_Date]) AS 'Created_Date'",
"      ,t.[Vendor_Short_Code]",
"      ,t.[Vendor_Name]",
"      ,t.[Transaction_Type]",
"      ,t.[Nav_Type]",
"      ,t.[Transaction_Amount]",
"      ,t.[sku_simple]",
"      ,t.[notes]",
"      ,t.[Payout_Statement_Code]",
"  FROM [" + DB + "].[dbo].[RPT_TRANSACTIONS_SELLER] t",
" WHERE t.[ID_Company] IN (" + flowCCompanyList_(refs) + ")",
"   AND t.[Created_Date] >= " + S,
"   AND t.[Created_Date] <  " + E,
"   AND (" + (branches.join('\n     OR ') || '1 = 0') + ")"
  ].join('\n');
}

/** The statements to fetch (company + code, distinct) and the date span of the sampled
 *  transactions, which bounds the statement / NAV windows (flowCWindow_ reads ctx.data.codeDates). */
function ringFeeStatementRefs_(mapped, ctx) {
  var seen = {}, out = [], min = '', max = '';
  mapped.forEach(function (mr) {
    if (!mr.found) return;
    var m = mr.mapped, code = String(m.statement || '').trim(), d = String(m.created_date || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) { if (!min || d < min) min = d; if (!max || d > max) max = d; }
    if (!code) return;
    var k = flowCUp_(m.company) + '|' + code;
    if (!seen[k]) { seen[k] = true; out.push({ company: m.company, code: code }); }
  });
  ctx.data = ctx.data || {};
  ctx.data.codes = out;
  if (min) ctx.data.codeDates = { min: min, max: max };
  return out;
}

/* ================================ CHECKS ================================ */
function ringFeeFinalize_(mapped, ctx) {
  mapped.forEach(function (mr) {
    if (!mr.found) return;
    var m = mr.mapped;
    var onStatement = m.stmt_txn_count !== undefined;        // the `ring` fold found the statement
    var stmtSum = (m.opening_balance === undefined || m.opening_balance === null) ? null
      : flowCRound_((m.opening_balance || 0) + (m.stmt_liabilities || 0) + (m.stmt_revenues || 0) + (m.stmt_other || 0));
    var checks = [
      flowCCheck_('RING transactions VS RING statement', stmtSum, m.closing_balance,
        !m.statement ? 'The transaction is not on any statement yet'
          : !onStatement ? 'Statement ' + m.statement + ' was not found in RING'
          : (stmtSum === null || m.closing_balance === null || m.closing_balance === undefined) ? 'RING has no balances for statement ' + m.statement + ' yet (still open?)' : ''),
      flowCCheck_('NAV revenue VS RING revenue', m.nav_amount, (m.stmt_revenues === undefined ? null : -m.stmt_revenues),
        m.nav_amount === undefined ? 'No G/L entries found for ' + (m.nav_doc || 'the statement document') : (m.nav_total ? 'G/L document does not net to zero (' + m.nav_total + ')' : ''))
    ];
    m.checks = checks;
    var worst = 'accept';
    checks.forEach(function (c) { if (c.status !== 'match') worst = 'uncertain'; });
    m.recon_verdict = worst;   // never 'reject' — a variance is for the reviewer to judge
    m.recon_summary = checks.map(function (c) {
      return c.name + ': ' + (c.status === 'match' ? 'match' : c.status === 'variance' ? ('variance ' + c.diff) : ('missing' + (c.note ? ' — ' + c.note : '')));
    }).join(' | ');
    m.facts = m.facts || {};
    m.facts.recon = 'yes';
    m.facts.paid = m.paid_at ? 'yes' : 'no';
  });
}

/* ============================== WORKBOOK ============================== *
 * Same look and renderer as Flow C's (flowCRecSheet_): one REC tab — the sample, then the two
 * checks, every amount a LIVE formula into the raw tabs — a Methodology tab, the divider and
 * the raw extracts (Sample = stage 1, RING, NAV). Column letters = the query columns of
 * flowCQueryRing_ / flowCQueryGl_ — keep in sync with those SELECT lists.
 */
var RINGFEE_RAW_TABS = [['Sample', 'query1'], ['RING', 'ring'], ['NAV', 'gl']];
function ringFeeLayout_(S) {
  var N = function (k, r) { return "SUMIFS(RING!I:I,RING!M:M,I" + r + ",RING!H:H,\"" + k + "\")"; };
  return {
    sections: ['1. Selected ' + S.name + ' samples:', '2. RING Transactions VS RING Statements:', '3. RING VS NAV:'],
    cols: [
      { h: 'ID_COMPANY', sec: 0, v: function (m) { return m.company; } },
      { h: 'Transaction_No', sec: 0, v: function (m) { return m.document_no; } },
      { h: 'Transaction_Type', sec: 0, v: function (m) { return m.txn_type || ''; } },
      { h: 'Vendor_Short_Code', sec: 0, v: function (m) { return m.vendor_short_code || ''; } },
      { h: 'Vendor_Name', sec: 0, v: function (m) { return m.vendor || ''; } },
      { h: 'Transaction_Amount (RING)', sec: 0, num: true, v: function (m, r) { return '=SUMIFS(RING!I:I,RING!A:A,B' + r + ',RING!B:B,C' + r + ')'; } },
      null,
      { h: 'Payout_Statement_Code', sec: 1, v: function (m) { return m.statement || ''; } },
      { h: 'Statement Opening Balance', sec: 1, num: true, v: function (m, r) { return '=IFERROR(VLOOKUP(I' + r + ',RING!M:V,9,FALSE),0)'; } },
      { h: 'Statement Closing Balance', sec: 1, num: true, v: function (m, r) { return '=IFERROR(VLOOKUP(I' + r + ',RING!M:V,10,FALSE),0)'; } },
      { h: 'Transactions - Liabilities', sec: 1, num: true, v: function (m, r) { return '=' + N('LIABILITIES', r); } },
      { h: 'Transactions - Revenues', sec: 1, num: true, v: function (m, r) { return '=' + N('REVENUES', r); } },
      { h: 'Check 1', sec: 1, check: true, num: true, v: function (m, r) { return '=(K' + r + '-J' + r + ')-SUM(L' + r + ':M' + r + ')'; } },
      null,
      { h: 'NAV document', sec: 2, v: function (m) { return m.nav_doc || (m.statement ? flowCIsDoc_(m.statement) : ''); } },
      { h: 'NAV (' + FLOWC_NAV_ACCOUNT + ')', sec: 2, num: true, v: function (m, r) { return '=SUMIFS(NAV!F:F,NAV!G:G,' + FLOWC_NAV_ACCOUNT + ',NAV!C:C,P' + r + ')'; } },
      { h: 'NAV (other accounts)', sec: 2, num: true, v: function (m, r) { return '=SUMIFS(NAV!F:F,NAV!G:G,"<>' + FLOWC_NAV_ACCOUNT + '",NAV!C:C,P' + r + ')'; } },
      { h: 'Check 2: NAV VS RING', sec: 2, check: true, num: true, v: function (m, r) { return '=Q' + r + '+M' + r; } },
      { h: 'Check 3: NAV completeness', sec: 2, check: true, num: true, v: function (m, r) { return '=SUM(Q' + r + ':R' + r + ')'; } }
    ]
  };
}
function ringFeeWorkbook_(S, mapped, ctx) {
  var d = ctx.data || {};
  var sub = [(ctx.period && ctx.period.name) || '', (ctx.requestRef || '').trim()].filter(Boolean).join(' · ');
  var lines = [];
  mapped.forEach(function (mr) { if (mr.found) lines.push(mr.mapped); });
  var sources = flowCSourcesFromCtx_(ctx);
  var byTag = {}; sources.forEach(function (s) { byTag[s.tag] = s; });
  var rows = ringFeeMethodology_(S, sources), mapHdr = rows.length - RINGFEE_RAW_TABS.length;
  var sheets = [
    flowCRecSheet_('REC - ' + S.name, S.name + ' revenues', sub, ringFeeLayout_(S), lines),
    { name: 'Methodology', rows: rows, freezeRows: 1, font: FLOWC_WB.font, colWidths: [30, 150, 620, 230, 420],
      styles: [{ range: 'A1:E' + rows.length, wrap: true, valign: 'top' }, { range: 'B' + mapHdr + ':E' + mapHdr, bold: true }] },
    { name: 'Data Extractions ->', rows: [], header: false, tabColor: FLOWC_WB.white }
  ];
  var note = function (tag, extra) {
    var s = byTag[tag];
    return "Source: see files '" + tag + "_result.csv' and '" + tag + "_evidence.xlsx' for the original extraction files, queries and IPEs."
      + (s && s.originalCsv ? (' Original gateway file: ' + s.originalCsv + (s.sha256 ? ' (SHA-256 ' + s.sha256 + ')' : '') + '.') : '')
      + (extra ? ' ' + extra : '');
  };
  // The REC formulas point at RING and NAV: both tabs must exist even when an extraction returned
  // nothing (no statement on any sampled transaction), or every amount would show #REF!.
  var raw = function (name, data, tag, extra, emptyText) {
    if (data && data.length) sheets.push({ name: name, rows: data, autoFilter: true, dateCols: 'auto', footNotes: [note(tag, extra)] });
    else if (emptyText) sheets.push({ name: name, rows: [[emptyText]], header: false });
  };
  raw('Sample', ctx.csv1, 'query1');
  raw('RING', d.ringRows, 'ring', d.ringDupsDropped ? (d.ringDupsDropped + ' duplicated transaction row(s) returned by the source were removed from this tab.') : '',
      'No statement extraction: none of the sampled transactions carries a statement code.');
  raw('NAV', d.glRows, 'gl', '', 'No NAV extraction: no G/L entry was returned for the statement documents.');
  return { name: 'Reconciliation - ' + ((ctx.requestRef || '').trim() || S.name), sheets: sheets };
}

/* ============================== METHODOLOGY ============================== *
 * Every transformation that is not visible in the workbook's formulas — generated from the
 * constants above and Flow C's, so the text cannot drift from the code. Used for the workbook's
 * Methodology tab and for the audit export. EDIT IT whenever a filter, window, join or check
 * changes here or in flowCQueryRing_ / flowCQueryGl_ / the two folds.
 * NB: no cell may start with '=', '+' or '-' — the sheet writer would parse it.
 */
function ringFeeMethodology_(S, sources) {
  var T = FLOWC_TOLERANCE, NAV = FLOWC_NAV_ACCOUNT;
  var rules = [
    ['Sample intake', 'Each line of the submitted sample list holds the legal entity (ID_Company, e.g. EC_IC) and the RING Transaction_No, in either order, separated by a tab, comma, semicolon or space. A line without a transaction number (e.g. a header row) is ignored; a line with a transaction number and no legal entity stops the request.', 'Sample list', ''],
    ['Sample intake', 'De-duplication: key = upper-case ID_Company & Transaction_No (the SampleKey column of Sample). The first occurrence is kept; repeats are dropped before any query runs.', 'Sample list', 'SampleKey'],
    ['Sample intake', 'A key with no RPT_TRANSACTIONS_SELLER row created inside the request period is reported as not found and is not reconciled.', 'query1', 'Created_Date on or after the period start and before the period end'],
    ['Sample intake', 'Access path of the sample query: a RING transaction number starts with its creation day (T followed by yyMMdd), so each transaction is read from Created_Date between that day minus ' + RINGFEE_DAYS_BEFORE + ' days and that day plus ' + RINGFEE_DAYS_AFTER + ' days, inside the request period. A number without a readable day is searched over the whole period. The row returned must carry the sampled company and Transaction_No; the window only limits where the database looks.', 'query1', 'day in the number, minus ' + RINGFEE_DAYS_BEFORE + ' / plus ' + RINGFEE_DAYS_AFTER + ' days'],
    ['Population', 'Stream: ' + S.name + '. Expected: ' + S.typeText + '. The type is not a filter: a sampled transaction of another type is reconciled the same way and is counted in the IPE check "Sample population".', 'query1', 'Transaction_Type'],
    ['Population', 'The amount tested is Transaction_Amount of the sampled transaction. In the REC tab it is read from the full statement extraction (SUMIFS on company and Transaction_No in RING), which shows the transaction is part of the statement being reconciled.', 'query1, ring', 'Transaction_Amount'],
    ['Statement', 'The statement used is the Payout_Statement_Code RING holds on the sampled transaction. It is written as a value in the REC tab.', 'query1', 'Payout_Statement_Code'],
    ['Statement', 'Full statements: every transaction of those statement codes, per company. Created_Date window = earliest Created_Date of the sampled transactions minus 1 month, to the latest plus 1 month.', 'ring', 'window minus 1 / plus 1 month'],
    ['Statement', 'Payout: one RPT_PAYOUT row per statement (Partner_Type SELLER; the latest Paid_At_Date when there are several), so a duplicated payout row cannot multiply the transactions. Paid = Paid_At_Date is not empty.', 'ring', 'ROW_NUMBER() = 1'],
    ['Statement', 'Statement balances: one RPT_SELLER_STATEMENTS_PAYOUT row per statement (the latest End_Date).', 'ring', 'ROW_NUMBER() = 1'],
    ['Statement', 'Transaction de-duplication: a transaction (company & Transaction_No) that appears more than once in the extract is kept once in the RING tab; the tab footnote states how many rows were removed. The CSV in Extraction/ is never modified.', 'ring', 'company & Transaction_No'],
    ['Statement', 'Statement transactions are summed by Nav_Type: LIABILITIES and REVENUES (any other Nav_Type is summed separately).', 'ring', 'Nav_Type'],
    ['Statement', 'The column MPL type of the RING extraction (seller listed in RING.RPT_TARGET_VARIABLE with Damaged Items Insurance - Active) is part of the shared statement query; it is not used for this stream.', 'ring', ''],
    ['NAV', 'NAV document = the statement code with its first letter P replaced by I (PS260803CI12EH7 becomes IS260803CI12EH7; a fortnightly PF statement becomes IF, a PB statement IB). G_L Entries with Source Code PURCHASES, all accounts. Posting window = earliest Created_Date of the sampled transactions minus 1 month, to the latest plus 3 months.', 'gl', 'Source Code = PURCHASES; window minus 1 / plus 3 months'],
    ['NAV', 'Account ' + NAV + ' carries the revenue of the statement and is the reconciled figure. All other accounts of the document are shown so the document can be seen to net to zero.', 'gl', NAV],
    ['Checks', 'Check 1 = (closing balance less opening balance) less (LIABILITIES + REVENUES); the app\'s own check also includes any other Nav_Type. Check 2 = NAV ' + NAV + ' plus RING REVENUES (opposite signs, so 0 when they agree). Check 3 (workbook only) = total of all G/L lines of the document.', 'REC - ' + S.name, ''],
    ['Checks', 'Both checks are at statement level: they reconcile the whole statement that carries the sampled transaction, all transaction types included.', 'All checks', ''],
    ['Checks', 'Tolerance: an absolute difference of ' + T + ' or less (currency units of the entity) is a match; above it is a variance for the reviewer to assess. A missing figure is reported as missing. The app never rejects a sample automatically.', 'All checks', String(T)],
    ['Checks', 'The app rounds its aggregates to 2 decimals. The workbook shows figures without decimals through the number format only; the cells keep full precision.', 'All checks', ''],
    ['Workbook', 'Raw tabs hold the CSV rows as returned (same columns, same order) with these presentation changes only: text that looks like a number and is shorter than 16 characters is written as a number; columns whose header contains "date" are formatted yyyy-mm-dd; the RING de-duplication described above.', 'All raw tabs', ''],
    ['Workbook', 'REC tab: identifiers are values, every amount is a formula. ID_COMPANY, Transaction_No, Transaction_Type, the seller and Payout_Statement_Code come from the sampled transactions (query1); NAV document from the rule above (P replaced by I).', 'REC tab', ''],
    ['Task routing', 'Not part of the workbook. Statement paid: the proof of payment. Statement not paid: a Vendor Center screenshot showing Unpaid.', 'Samples & Tasks', '']
  ];
  var rows = [['#', 'Area', 'Rule / transformation not visible in the formulas', 'Extraction', 'Parameter']];
  rules.forEach(function (r, i) { rows.push([String(i + 1)].concat(r)); });
  rows.push(['', '', '', '', '']);
  rows.push(['', 'Data extraction tab', 'Source file in the export (Extraction/)', 'Original gateway file', 'SHA-256 of the CSV']);
  var byTag = {}; (sources || []).forEach(function (s) { byTag[s.tag] = s; });
  RINGFEE_RAW_TABS.forEach(function (t) {
    var s = byTag[t[1]] || {};
    rows.push(['', t[0], t[1] + '_result.csv' + (s.database ? ' (' + s.database + ')' : ''), s.originalCsv || '', s.sha256 || '']);
  });
  return rows;
}
