/**
 * ofx-qbo-parser — zero-dependency parser and validator for OFX, QBO and QFX files.
 */

const AGGREGATES = new Set([
  'OFX', 'SIGNONMSGSRQV1', 'SIGNONMSGSRSV1', 'SONRQ', 'SONRS', 'STATUS', 'FI', 'MFACHALLENGE',
  'SIGNUPMSGSRSV1', 'PROFMSGSRSV1', 'BANKMSGSRQV1', 'BANKMSGSRSV1', 'CREDITCARDMSGSRQV1', 'CREDITCARDMSGSRSV1',
  'STMTTRNRQ', 'STMTTRNRS', 'CCSTMTTRNRQ', 'CCSTMTTRNRS', 'STMTRQ', 'STMTRS', 'CCSTMTRQ', 'CCSTMTRS',
  'BANKACCTFROM', 'BANKACCTTO', 'CCACCTFROM', 'CCACCTTO', 'BANKTRANLIST', 'STMTTRN', 'PAYEE', 'BANKTRANLISTP',
  'LEDGERBAL', 'AVAILBAL', 'BALLIST', 'BAL', 'ORIGCURRENCY', 'CURRENCY', 'MKTGINFO',
  'INVSTMTMSGSRSV1', 'INVSTMTTRNRS', 'INVSTMTRS', 'INVTRANLIST', 'SECLISTMSGSRSV1',
]);

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeEntities(value) {
  if (typeof value !== 'string' || value.indexOf('&') === -1) return value;
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try { return String.fromCodePoint(code); } catch { return match; }
      }
      return match;
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named !== undefined ? named : match;
  });
}

/**
 * Parse an OFX date (YYYYMMDD[HHMMSS[.XXX]][gmt offset:tz]) .
 * Returns { raw, date, iso, valid } where date is YYYY-MM-DD and iso is a full ISO 8601 string when a time is present.
 */
export function parseOfxDate(raw) {
  if (raw === undefined || raw === null) return null;
  const text = String(raw).trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2})?(?:\.(\d{1,3}))?)?\s*(?:\[\s*([+-]?\d+(?:\.\d+)?)\s*(?::\s*([^\]]*))?\])?/.exec(text);
  if (!m) return { raw: text, date: null, iso: null, valid: false };
  const [, y, mo, d, hh, mi, ss, ms, off] = m;
  const year = +y, month = +mo, day = +d;
  const dt = new Date(Date.UTC(year, month - 1, day));
  let valid = month >= 1 && month <= 12 && day >= 1 && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day && year >= 1900;
  const date = `${y}-${mo}-${d}`;
  let iso = date;
  if (hh !== undefined) {
    const H = +hh, M = +(mi ?? '0'), S = +(ss ?? '0');
    if (H > 23 || M > 59 || S > 60) valid = false;
    iso = `${date}T${hh}:${mi ?? '00'}:${ss ?? '00'}`;
    if (ms) iso += `.${ms.padEnd(3, '0')}`;
    if (off !== undefined) {
      const o = parseFloat(off);
      if (o === 0) iso += 'Z';
      else {
        const sign = o < 0 ? '-' : '+';
        const abs = Math.abs(o);
        const oh = Math.floor(abs);
        const om = Math.round((abs - oh) * 60);
        iso += `${sign}${String(oh).padStart(2, '0')}:${String(om).padStart(2, '0')}`;
      }
    }
  }
  return { raw: text, date: valid ? date : null, iso: valid ? iso : null, valid };
}

function parseAmount(raw) {
  if (raw === undefined || raw === null) return null;
  let s = String(raw).trim().replace(/\s+/g, '');
  if (!s) return null;
  // Accept a decimal comma (e.g. "-12,34") used by some banks.
  if (/^[+-]?\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
  else s = s.replace(/,(?=\d{3}(\D|$))/g, '');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function splitDocument(input) {
  const text = input.replace(/^\uFEFF/, '');
  const idx = text.search(/<OFX[\s>]/i);
  const head = idx === -1 ? text : text.slice(0, idx);
  const body = idx === -1 ? '' : text.slice(idx);
  return { head, body, hasRoot: idx !== -1 };
}

function parseHeaders(head, body) {
  const headers = {};
  let kind = null;
  const pi = /<\?OFX\s+([^?]*?)\?>/i.exec(head) || /<\?OFX\s+([^?]*?)\?>/i.exec(body.slice(0, 500));
  if (pi) {
    kind = 'xml';
    const re = /([A-Za-z0-9_.]+)\s*=\s*"([^"]*)"|([A-Za-z0-9_.]+)\s*=\s*'([^']*)'/g;
    let m;
    while ((m = re.exec(pi[1]))) {
      const k = (m[1] ?? m[3]).toUpperCase();
      headers[k] = decodeEntities(m[2] ?? m[4]);
    }
  }
  for (const line of head.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z0-9_.]+)\s*:\s*(.*?)\s*$/.exec(line);
    if (m && !/^<\?/.test(line.trim())) {
      headers[m[1].toUpperCase()] = m[2];
      if (!kind) kind = 'sgml';
    }
  }
  return { headers, kind };
}

/**
 * Build a tree from OFX 1.x SGML or OFX 2.x XML.
 * Node: { name, children: [], value: string|null }
 */
function buildTree(body, issues) {
  const root = { name: '#document', children: [], value: null };
  const stack = [root];
  const tagRe = /<(\/?)\s*([A-Za-z0-9_.:-]+)([^>]*?)(\/?)>/g;
  let last = 0;
  let m;
  const addText = (raw) => {
    const t = raw.replace(/\r?\n[ \t]*/g, ' ').trim();
    if (!t) return;
    const top = stack[stack.length - 1];
    if (top === root) return;
    top.value = top.value === null ? decodeEntities(t) : `${top.value} ${decodeEntities(t)}`;
  };
  const findOpen = (name) => {
    for (let i = stack.length - 1; i > 0; i--) if (stack[i].name === name) return i;
    return -1;
  };
  while ((m = tagRe.exec(body))) {
    addText(body.slice(last, m.index));
    last = tagRe.lastIndex;
    const closing = m[1] === '/';
    const name = m[2].toUpperCase();
    const selfClosing = m[4] === '/';
    if (closing) {
      const at = findOpen(name);
      if (at === -1) {
        issues.push({ code: 'UNMATCHED_CLOSE_TAG', message: `Closing tag </${name}> has no matching opening tag` });
        continue;
      }
      stack.length = at; // pop the element and any implicitly-open descendants
    } else {
      // OFX 1.x SGML leaves have no closing tag: a new sibling implicitly closes
      // any open leaf. Aggregates are elements with children and no text value.
      while (stack.length > 1) {
        const top = stack[stack.length - 1];
        if (top.value !== null || !AGGREGATES.has(top.name)) stack.pop();
        else break;
      }
      const node = { name, children: [], value: null };
      stack[stack.length - 1].children.push(node);
      if (!selfClosing) stack.push(node);
    }
  }
  addText(body.slice(last));
  return root;
}

function child(node, name) {
  if (!node) return null;
  return node.children.find((c) => c.name === name) || null;
}
function childValue(node, name) {
  const c = child(node, name);
  if (!c) return null;
  if (c.value !== null && c.value !== '') return c.value;
  // XML aggregates never have values; leaf in SGML may be empty
  return c.value === '' ? '' : null;
}
function descendants(node, name, out = []) {
  if (!node) return out;
  for (const c of node.children) {
    if (c.name === name) out.push(c);
    descendants(c, name, out);
  }
  return out;
}

function dateField(node, name) {
  const raw = childValue(node, name);
  if (raw === null || raw === '') return { raw: raw === '' ? '' : null, date: null, parsed: null };
  const p = parseOfxDate(raw);
  return { raw, date: p.date, parsed: p };
}

function parseTransaction(node) {
  const posted = dateField(node, 'DTPOSTED');
  const user = dateField(node, 'DTUSER');
  const amtRaw = childValue(node, 'TRNAMT');
  return {
    type: childValue(node, 'TRNTYPE'),
    datePosted: posted.date,
    datePostedRaw: posted.raw,
    dateUser: user.date,
    dateUserRaw: user.raw,
    amount: parseAmount(amtRaw),
    amountRaw: amtRaw,
    fitId: childValue(node, 'FITID'),
    name: childValue(node, 'NAME') ?? childValue(child(node, 'PAYEE'), 'NAME'),
    memo: childValue(node, 'MEMO'),
    checkNum: childValue(node, 'CHECKNUM'),
    refNum: childValue(node, 'REFNUM'),
    sic: childValue(node, 'SIC'),
  };
}

function parseBalance(node, name) {
  const b = child(node, name);
  if (!b) return null;
  return { amount: parseAmount(childValue(b, 'BALAMT')), asOf: dateField(b, 'DTASOF').date, asOfRaw: dateField(b, 'DTASOF').raw };
}

function analyze(input) {
  const issues = [];
  const source = typeof input === 'string' ? input : input == null ? '' : String(input);
  const { head, body, hasRoot } = splitDocument(source);
  const { headers, kind } = parseHeaders(head, body);
  const tree = hasRoot ? buildTree(body, issues) : { name: '#document', children: [], value: null };
  const ofx = child(tree, 'OFX');
  const xmlDecl = /<\?xml/i.test(head);
  const closedTags = /<\/[A-Z0-9_.:]+\s*>/i.test(body);
  const headerVersion = headers.VERSION || '';
  let version;
  if (xmlDecl || kind === 'xml' || /^2/.test(headerVersion)) version = '2.x';
  else if (kind === 'sgml' || /^1/.test(headerVersion)) version = '1.x';
  else version = closedTags ? '2.x' : '1.x';

  const sonrs = descendants(ofx, 'SONRS')[0] || null;
  let signOn = null;
  if (sonrs) {
    const status = child(sonrs, 'STATUS');
    const fi = child(sonrs, 'FI');
    signOn = {
      status: status ? { code: childValue(status, 'CODE'), severity: childValue(status, 'SEVERITY'), message: childValue(status, 'MESSAGE') } : null,
      serverDate: dateField(sonrs, 'DTSERVER').date,
      serverDateRaw: dateField(sonrs, 'DTSERVER').raw,
      language: childValue(sonrs, 'LANGUAGE'),
      fi: fi ? { org: childValue(fi, 'ORG'), fid: childValue(fi, 'FID') } : null,
      intuBid: childValue(sonrs, 'INTU.BID'),
    };
  }

  const statements = [];
  const stmtrs = descendants(ofx, 'STMTRS').map((n) => ({ n, type: 'bank' }));
  const ccstmtrs = descendants(ofx, 'CCSTMTRS').map((n) => ({ n, type: 'credit_card' }));
  for (const { n, type } of [...stmtrs, ...ccstmtrs]) {
    const acct = child(n, type === 'bank' ? 'BANKACCTFROM' : 'CCACCTFROM');
    const list = child(n, 'BANKTRANLIST');
    const trns = list ? list.children.filter((c) => c.name === 'STMTTRN') : descendants(n, 'STMTTRN');
    const start = dateField(list, 'DTSTART');
    const end = dateField(list, 'DTEND');
    statements.push({
      statementType: type,
      currency: childValue(n, 'CURDEF'),
      account: {
        bankId: acct ? childValue(acct, 'BANKID') : null,
        accountId: acct ? childValue(acct, 'ACCTID') : null,
        accountType: acct ? (type === 'bank' ? childValue(acct, 'ACCTTYPE') : 'CREDITCARD') : null,
      },
      dateStart: start.date,
      dateStartRaw: start.raw,
      dateEnd: end.date,
      dateEndRaw: end.raw,
      hasTranList: !!list,
      transactions: trns.map(parseTransaction),
      ledgerBalance: parseBalance(n, 'LEDGERBAL'),
      availableBalance: parseBalance(n, 'AVAILBAL'),
      _dates: { start, end },
    });
  }
  return { source, head, body, hasRoot, headers, headerKind: kind, version, ofx, signOn, statements, treeIssues: issues };
}

function publicStatement(s) {
  const { hasTranList, _dates, ...rest } = s;
  return rest;
}

/**
 * Parse an OFX 1.x (SGML) or OFX 2.x (XML) document: .ofx, .qbo or .qfx, bank or credit card.
 */
export function parseOfx(input) {
  if (typeof input !== 'string') throw new TypeError('parseOfx expects the file contents as a string');
  const a = analyze(input);
  if (!input.trim()) throw new Error('Empty input: no OFX content');
  if (!a.hasRoot || !a.ofx) throw new Error('Missing <OFX> root element');
  const first = a.statements[0] ? publicStatement(a.statements[0]) : null;
  const transactions = a.statements.flatMap((s) => s.transactions);
  return {
    version: a.version,
    headers: a.headers,
    signOn: a.signOn,
    statementType: first ? first.statementType : null,
    currency: first ? first.currency : null,
    account: first ? first.account : null,
    dateStart: first ? first.dateStart : null,
    dateEnd: first ? first.dateEnd : null,
    transactions,
    ledgerBalance: first ? first.ledgerBalance : null,
    availableBalance: first ? first.availableBalance : null,
    statements: a.statements.map(publicStatement),
  };
}

/**
 * Validate an OFX/QBO/QFX document. Never throws on bad content.
 */
export function validateOfx(input, options = {}) {
  const errors = [];
  const warnings = [];
  const format = options && options.format ? String(options.format).toLowerCase() : null;
  const err = (code, message, extra = {}) => errors.push({ code, message, ...extra });
  const warn = (code, message, extra = {}) => warnings.push({ code, message, ...extra });
  const source = typeof input === 'string' ? input : '';
  const stats = { transactionCount: 0, duplicateFitIds: [], version: null, statementType: null };

  if (!source.trim()) {
    err('EMPTY_INPUT', 'Input is empty');
    return { valid: false, errors, warnings, stats };
  }
  const a = analyze(source);
  stats.version = a.version;
  if (!a.hasRoot || !a.ofx) {
    err('MISSING_OFX_ROOT', 'Missing <OFX> root element');
    return { valid: false, errors, warnings, stats };
  }
  for (const i of a.treeIssues) warn(i.code, i.message);

  // Header / version
  if (Object.keys(a.headers).length === 0) {
    warn('MISSING_HEADER', 'No OFX header found (OFXHEADER/VERSION lines or <?OFX ...?> processing instruction)');
  } else {
    const v = a.headers.VERSION;
    if (!v) warn('MISSING_VERSION', 'Header does not declare VERSION');
    else if (!/^\d{3}$/.test(v)) err('INVALID_VERSION', `Header VERSION "${v}" is not a 3-digit OFX version`);
    else if (a.version === '2.x' && !v.startsWith('2')) warn('VERSION_MISMATCH', `XML document declares VERSION ${v}`);
    else if (a.version === '1.x' && !v.startsWith('1')) warn('VERSION_MISMATCH', `SGML document declares VERSION ${v}`);
    if (a.version === '1.x' && a.headers.OFXHEADER && !/^\d+$/.test(a.headers.OFXHEADER)) {
      err('INVALID_HEADER', `OFXHEADER "${a.headers.OFXHEADER}" is not numeric`);
    }
  }
  if (!/<\/OFX\s*>/i.test(a.body)) warn('MISSING_OFX_CLOSE', 'Missing closing </OFX> tag');

  if (!a.signOn) warn('MISSING_SIGNON', 'No sign-on response (SONRS) found');
  else if (a.signOn.status && a.signOn.status.code && a.signOn.status.code !== '0') {
    warn('SIGNON_STATUS', `Sign-on status code is ${a.signOn.status.code}`);
  }
  if (format === 'qbo' && !(a.signOn && a.signOn.intuBid)) {
    warn('MISSING_INTU_BID', 'QBO (QuickBooks Web Connect) files should include INTU.BID in the sign-on response');
  }
  if (format && !['ofx', 'qbo', 'qfx'].includes(format)) {
    warn('UNKNOWN_FORMAT', `Unknown format "${format}"; expected ofx, qbo or qfx`);
  }

  if (a.statements.length === 0) {
    err('NO_STATEMENT', 'No bank statement (STMTRS) or credit card statement (CCSTMTRS) found');
  }
  stats.statementType = a.statements[0] ? a.statements[0].statementType : null;

  const fitCounts = new Map();
  a.statements.forEach((s, si) => {
    const label = a.statements.length > 1 ? ` (statement ${si + 1})` : '';
    if (!s.hasTranList) err('MISSING_BANKTRANLIST', `Missing BANKTRANLIST${label}`, { statement: si + 1 });
    if (!s.currency) warn('MISSING_CURRENCY', `Missing CURDEF currency${label}`, { statement: si + 1 });
    if (!s.account.accountId) warn('MISSING_ACCOUNT_ID', `Missing ACCTID${label}`, { statement: si + 1 });
    const { start, end } = s._dates;
    if (start.raw && !start.parsed.valid) err('INVALID_DATE_START', `DTSTART "${start.raw}" is not a valid OFX date${label}`, { statement: si + 1 });
    if (end.raw && !end.parsed.valid) err('INVALID_DATE_END', `DTEND "${end.raw}" is not a valid OFX date${label}`, { statement: si + 1 });
    if (start.date && end.date && start.date > end.date) {
      err('DATE_RANGE_REVERSED', `DTSTART ${start.date} is after DTEND ${end.date}${label}`, { statement: si + 1 });
    }
    s.transactions.forEach((t, ti) => {
      stats.transactionCount++;
      const where = { statement: si + 1, transaction: ti + 1, fitId: t.fitId };
      if (!t.datePostedRaw) err('MISSING_DTPOSTED', `Transaction ${ti + 1}${label} is missing DTPOSTED`, where);
      else if (!parseOfxDate(t.datePostedRaw).valid) err('INVALID_DTPOSTED', `Transaction ${ti + 1}${label} has invalid DTPOSTED "${t.datePostedRaw}"`, where);
      else if (t.datePosted && ((start.date && t.datePosted < start.date) || (end.date && t.datePosted > end.date))) {
        warn('DATE_OUT_OF_RANGE', `Transaction ${ti + 1}${label} posted ${t.datePosted} is outside ${start.date ?? '?'} – ${end.date ?? '?'}`, where);
      }
      if (t.amountRaw === null || t.amountRaw === '') err('MISSING_TRNAMT', `Transaction ${ti + 1}${label} is missing TRNAMT`, where);
      else if (t.amount === null) err('INVALID_TRNAMT', `Transaction ${ti + 1}${label} has non-numeric TRNAMT "${t.amountRaw}"`, where);
      if (!t.fitId) warn('MISSING_FITID', `Transaction ${ti + 1}${label} has no FITID; importers use FITID to deduplicate`, where);
      else {
        const key = `${si}|${t.fitId}`;
        fitCounts.set(key, (fitCounts.get(key) || 0) + 1);
      }
      if (!t.type) warn('MISSING_TRNTYPE', `Transaction ${ti + 1}${label} has no TRNTYPE`, where);
    });
  });
  for (const [key, count] of fitCounts) {
    if (count > 1) {
      const fitId = key.slice(key.indexOf('|') + 1);
      stats.duplicateFitIds.push(fitId);
      warn('DUPLICATE_FITID', `FITID "${fitId}" appears ${count} times; accounting importers may skip duplicates`, { fitId, count });
    }
  }
  return { valid: errors.length === 0, errors, warnings, stats };
}

const CSV_COLUMNS = [
  ['datePosted', 'date'],
  ['type', 'type'],
  ['amount', 'amount'],
  ['name', 'name'],
  ['memo', 'memo'],
  ['fitId', 'fitId'],
  ['checkNum', 'checkNum'],
  ['refNum', 'refNum'],
  ['sic', 'sic'],
  ['dateUser', 'dateUser'],
];

function csvCell(value) {
  if (value === null || value === undefined) return '';
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Serialize transactions to RFC 4180 CSV (CRLF line endings, quoted when needed).
 */
export function transactionsToCsv(transactions, options = {}) {
  if (!Array.isArray(transactions)) throw new TypeError('transactionsToCsv expects an array of transactions');
  const cols = options.columns || CSV_COLUMNS;
  const eol = options.eol || '\r\n';
  const lines = [cols.map(([, h]) => csvCell(h)).join(',')];
  for (const t of transactions) lines.push(cols.map(([k]) => csvCell(t ? t[k] : '')).join(','));
  return lines.join(eol) + eol;
}

export default { parseOfx, validateOfx, transactionsToCsv, parseOfxDate, decodeEntities };
