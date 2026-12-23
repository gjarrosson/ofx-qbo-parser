import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateOfx } from '../src/index.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const codes = (list) => list.map((i) => i.code);

test('valid fixtures pass validation', () => {
  for (const f of ['bank-v1.ofx', 'card-v1.qfx', 'bank-v2.ofx', 'quickbooks.qbo']) {
    const r = validateOfx(fixture(f));
    assert.equal(r.valid, true, `${f}: ${JSON.stringify(r.errors)}`);
    assert.deepEqual(r.errors, []);
  }
  const r = validateOfx(fixture('bank-v1.ofx'));
  assert.deepEqual(r.stats, { transactionCount: 3, duplicateFitIds: [], version: '1.x', statementType: 'bank' });
});

test('empty input', () => {
  const r = validateOfx('   \n ');
  assert.equal(r.valid, false);
  assert.deepEqual(codes(r.errors), ['EMPTY_INPUT']);
  assert.equal(validateOfx(undefined).valid, false);
});

test('missing <OFX> root', () => {
  const r = validateOfx('OFXHEADER:100\nVERSION:102\n\n<NOTOFX></NOTOFX>');
  assert.equal(r.valid, false);
  assert.deepEqual(codes(r.errors), ['MISSING_OFX_ROOT']);
});

test('duplicate FITIDs are reported', () => {
  const src = fixture('bank-v1.ofx').replace('<FITID>2024011001', '<FITID>2024010501');
  const r = validateOfx(src);
  assert.deepEqual(r.stats.duplicateFitIds, ['2024010501']);
  const dup = r.warnings.find((w) => w.code === 'DUPLICATE_FITID');
  assert.ok(dup);
  assert.equal(dup.count, 2);
});

test('missing FITID is a warning', () => {
  const src = fixture('bank-v1.ofx').replace('<FITID>2024012001\n', '');
  const r = validateOfx(src);
  assert.ok(codes(r.warnings).includes('MISSING_FITID'));
});

test('malformed amount and date are errors', () => {
  const src = fixture('bank-v1.ofx')
    .replace('<TRNAMT>-42.50', '<TRNAMT>twelve')
    .replace('<DTPOSTED>20240110', '<DTPOSTED>20240231');
  const r = validateOfx(src);
  assert.equal(r.valid, false);
  assert.ok(codes(r.errors).includes('INVALID_TRNAMT'));
  assert.ok(codes(r.errors).includes('INVALID_DTPOSTED'));
  const amt = r.errors.find((e) => e.code === 'INVALID_TRNAMT');
  assert.equal(amt.transaction, 1);
});

test('missing DTPOSTED and TRNAMT are errors', () => {
  const src = fixture('bank-v1.ofx').replace('<DTPOSTED>20240110\n', '').replace('<TRNAMT>-250\n', '');
  const r = validateOfx(src);
  assert.ok(codes(r.errors).includes('MISSING_DTPOSTED'));
  assert.ok(codes(r.errors).includes('MISSING_TRNAMT'));
});

test('missing BANKTRANLIST is an error', () => {
  const src = fixture('quickbooks.qbo').replace(/<BANKTRANLIST>[\s\S]*<\/BANKTRANLIST>\n/, '');
  const r = validateOfx(src);
  assert.equal(r.valid, false);
  assert.ok(codes(r.errors).includes('MISSING_BANKTRANLIST'));
  assert.equal(r.stats.transactionCount, 0);
});

test('no statement at all is an error', () => {
  const r = validateOfx('OFXHEADER:100\nVERSION:102\n\n<OFX>\n</OFX>');
  assert.ok(codes(r.errors).includes('NO_STATEMENT'));
});

test('QBO format warns when INTU.BID is missing', () => {
  const withBid = validateOfx(fixture('quickbooks.qbo'), { format: 'qbo' });
  assert.ok(!codes(withBid.warnings).includes('MISSING_INTU_BID'));
  const without = validateOfx(fixture('bank-v1.ofx'), { format: 'qbo' });
  assert.ok(codes(without.warnings).includes('MISSING_INTU_BID'));
  assert.equal(without.valid, true);
  const asOfx = validateOfx(fixture('bank-v1.ofx'), { format: 'ofx' });
  assert.ok(!codes(asOfx.warnings).includes('MISSING_INTU_BID'));
});

test('date range sanity', () => {
  const reversed = validateOfx(fixture('bank-v1.ofx').replace('<DTSTART>20240101', '<DTSTART>20240201'));
  assert.ok(codes(reversed.errors).includes('DATE_RANGE_REVERSED'));
  const outside = validateOfx(fixture('bank-v1.ofx').replace('<DTPOSTED>20240110', '<DTPOSTED>20240310'));
  assert.ok(codes(outside.warnings).includes('DATE_OUT_OF_RANGE'));
  assert.equal(outside.valid, true);
});

test('invalid header version is an error', () => {
  const r = validateOfx(fixture('bank-v1.ofx').replace('VERSION:102', 'VERSION:abc'));
  assert.ok(codes(r.errors).includes('INVALID_VERSION'));
});
