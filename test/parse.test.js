import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseOfx, parseOfxDate, decodeEntities, transactionsToCsv } from '../src/index.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

test('OFX 1.x bank statement (SGML, unclosed tags)', () => {
  const r = parseOfx(fixture('bank-v1.ofx'));
  assert.equal(r.version, '1.x');
  assert.equal(r.headers.OFXHEADER, '100');
  assert.equal(r.headers.VERSION, '102');
  assert.equal(r.headers.CHARSET, '1252');
  assert.deepEqual(r.signOn.status, { code: '0', severity: 'INFO', message: null });
  assert.equal(r.signOn.serverDate, '2024-01-15');
  assert.equal(r.signOn.serverDateRaw, '20240115120000[-5:EST]');
  assert.equal(r.signOn.language, 'ENG');
  assert.deepEqual(r.signOn.fi, { org: 'Example Bank', fid: '1234' });
  assert.equal(r.statementType, 'bank');
  assert.equal(r.currency, 'USD');
  assert.deepEqual(r.account, { bankId: '021000021', accountId: '123456789', accountType: 'CHECKING' });
  assert.equal(r.dateStart, '2024-01-01');
  assert.equal(r.dateEnd, '2024-01-31');
  assert.equal(r.transactions.length, 3);

  const [t1, t2, t3] = r.transactions;
  assert.equal(t1.type, 'DEBIT');
  assert.equal(t1.amount, -42.5);
  assert.equal(t1.datePosted, '2024-01-05');
  assert.equal(t1.datePostedRaw, '20240105120000[-5:EST]');
  assert.equal(t1.dateUser, '2024-01-04');
  assert.equal(t1.name, 'COFFEE & TEA');
  assert.equal(t1.memo, '"Latte" <2> \'cups\'');
  assert.equal(t1.sic, '5814');
  assert.equal(t2.amount, 1500);
  assert.equal(t2.name, 'PAYROLL, ACME');
  assert.equal(t2.checkNum, '101');
  assert.equal(t2.refNum, 'R-77');
  assert.equal(t3.type, 'CHECK');
  assert.equal(t3.amount, -250);
  assert.equal(t3.datePosted, '2024-01-20');
  assert.equal(t3.memo, null);

  assert.deepEqual(r.ledgerBalance, { amount: 2207.5, asOf: '2024-01-31', asOfRaw: '20240131' });
  assert.deepEqual(r.availableBalance, { amount: 2150, asOf: '2024-01-31', asOfRaw: '20240131' });
  assert.equal(r.statements.length, 1);
});

test('OFX 1.x credit card statement (CCSTMTRS)', () => {
  const r = parseOfx(fixture('card-v1.qfx'));
  assert.equal(r.statementType, 'credit_card');
  assert.deepEqual(r.account, { bankId: null, accountId: '4111111111111111', accountType: 'CREDITCARD' });
  assert.equal(r.signOn.intuBid, '01234');
  assert.equal(r.transactions.length, 2);
  assert.equal(r.transactions[0].amount, -19.99);
  assert.equal(r.transactions[1].amount, 500);
  assert.equal(r.ledgerBalance.amount, -320.45);
  assert.equal(r.availableBalance, null);
});

test('OFX 2.x XML statement', () => {
  const r = parseOfx(fixture('bank-v2.ofx'));
  assert.equal(r.version, '2.x');
  assert.deepEqual(r.headers, { OFXHEADER: '200', VERSION: '211', SECURITY: 'NONE', OLDFILEUID: 'NONE', NEWFILEUID: 'NONE' });
  assert.equal(r.currency, 'EUR');
  assert.equal(r.account.accountType, 'SAVINGS');
  assert.equal(r.signOn.fi.org, 'Example Bank EU');
  assert.equal(r.transactions.length, 2);
  assert.equal(r.transactions[0].name, 'Stadtwerke & Co');
  assert.equal(r.transactions[0].amount, -75.2);
  assert.equal(r.transactions[0].datePostedRaw, '20240205101500[+1:CET]');
  assert.equal(r.transactions[0].memo, null);
  assert.equal(r.ledgerBalance.amount, 3924.8);
});

test('.qbo statement exposes INTU.BID', () => {
  const r = parseOfx(fixture('quickbooks.qbo'));
  assert.equal(r.signOn.intuBid, '03001');
  assert.equal(r.statementType, 'bank');
  assert.equal(r.transactions.map((t) => t.fitId).join(','), 'Q1,Q2');
});

test('multi-account file returns every statement and all transactions', () => {
  const src = fixture('bank-v1.ofx');
  const cc = fixture('card-v1.qfx');
  const ccBlock = cc.slice(cc.indexOf('<CREDITCARDMSGSRSV1>'), cc.indexOf('</CREDITCARDMSGSRSV1>') + '</CREDITCARDMSGSRSV1>'.length);
  const combined = src.replace('</OFX>', `${ccBlock}\n</OFX>`);
  const r = parseOfx(combined);
  assert.equal(r.statements.length, 2);
  assert.equal(r.statements[1].statementType, 'credit_card');
  assert.equal(r.transactions.length, 5);
});

test('CRLF files and single-line SGML parse the same way', () => {
  const src = fixture('bank-v1.ofx');
  const crlf = parseOfx(src.replace(/\n/g, '\r\n'));
  const flat = parseOfx(src.replace(/\r?\n/g, ''));
  assert.equal(crlf.transactions.length, 3);
  assert.equal(flat.transactions.length, 3);
  assert.equal(flat.transactions[0].name, 'COFFEE & TEA');
  assert.equal(flat.ledgerBalance.amount, 2207.5);
});

test('parseOfx throws on empty input and missing root', () => {
  assert.throws(() => parseOfx(''), /Empty input/);
  assert.throws(() => parseOfx('hello world'), /Missing <OFX>/);
  assert.throws(() => parseOfx(null), TypeError);
});

test('parseOfxDate handles OFX date forms', () => {
  assert.deepEqual(parseOfxDate('20240105'), { raw: '20240105', date: '2024-01-05', iso: '2024-01-05', valid: true });
  assert.equal(parseOfxDate('20240105120000[-5:EST]').iso, '2024-01-05T12:00:00-05:00');
  assert.equal(parseOfxDate('20240105120000.000[0:GMT]').iso, '2024-01-05T12:00:00.000Z');
  assert.equal(parseOfxDate('20240205101500[+1:CET]').iso, '2024-02-05T10:15:00+01:00');
  assert.equal(parseOfxDate('20240205101500.5[-3.5:NST]').iso, '2024-02-05T10:15:00.500-03:30');
  assert.equal(parseOfxDate('20230229').valid, false);
  assert.equal(parseOfxDate('20241301').valid, false);
  assert.equal(parseOfxDate('not a date').valid, false);
  assert.equal(parseOfxDate(null), null);
});

test('decodeEntities handles named and numeric entities', () => {
  assert.equal(decodeEntities('A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos;'), `A & B <C> "D" 'E'`);
  assert.equal(decodeEntities('&#38; &#x26; &unknown;'), '& & &unknown;');
  assert.equal(decodeEntities('Tom &amp;amp; Jerry'), 'Tom &amp; Jerry');
});

test('transactionsToCsv quotes per RFC 4180', () => {
  const csv = transactionsToCsv([
    { datePosted: '2024-01-01', type: 'DEBIT', amount: -1.5, name: 'A, B', memo: 'He said "hi"', fitId: '1' },
    { datePosted: '2024-01-02', type: 'CREDIT', amount: 10, name: 'Line1\nLine2', memo: null, fitId: '2' },
  ]);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'date,type,amount,name,memo,fitId,checkNum,refNum,sic,dateUser');
  assert.equal(lines[1], '2024-01-01,DEBIT,-1.5,"A, B","He said ""hi""",1,,,,');
  assert.ok(csv.includes('2024-01-02,CREDIT,10,"Line1\nLine2",,2,,,,'));
  assert.ok(csv.endsWith('\r\n'));
  assert.equal(transactionsToCsv([]), 'date,type,amount,name,memo,fitId,checkNum,refNum,sic,dateUser\r\n');
  assert.throws(() => transactionsToCsv('nope'), TypeError);
});

test('transactionsToCsv on parsed fixture', () => {
  const csv = transactionsToCsv(parseOfx(fixture('bank-v1.ofx')).transactions);
  assert.ok(csv.includes('2024-01-10,CREDIT,1500,"PAYROLL, ACME",,2024011001,101,R-77,,'));
});
