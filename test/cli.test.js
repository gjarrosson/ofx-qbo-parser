import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const bin = fileURLToPath(new URL('../bin/ofx-qbo-parser.js', import.meta.url));
const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const run = (args, input) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', input });

test('CLI --help exits 0 and lists commands', () => {
  const r = run(['--help']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /parse <file>/);
  assert.match(r.stdout, /validate <file>/);
});

test('CLI --version prints package version', () => {
  const r = run(['--version']);
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), '0.1.0');
});

test('CLI parse outputs JSON', () => {
  const r = run(['parse', fixture('bank-v1.ofx')]);
  assert.equal(r.status, 0);
  const json = JSON.parse(r.stdout);
  assert.equal(json.transactions.length, 3);
  assert.equal(json.statementType, 'bank');
});

test('CLI parse --format csv outputs CSV', () => {
  const r = run(['parse', fixture('quickbooks.qbo'), '--format', 'csv']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^date,type,amount,name/);
  assert.equal(r.stdout.trim().split('\r\n').length, 3);
});

test('CLI parse reads stdin', () => {
  const r = run(['parse', '-'], readFileSync(fixture('bank-v2.ofx'), 'utf8'));
  assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout).version, '2.x');
});

test('CLI parse fails on non-OFX input with exit 1', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ofx-'));
  const f = join(dir, 'bad.ofx');
  writeFileSync(f, 'not ofx');
  const r = run(['parse', f]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Missing <OFX>/);
});

test('CLI validate exits 0 for valid files', () => {
  const r = run(['validate', fixture('card-v1.qfx')]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^VALID/);
});

test('CLI validate --format json and qbo check inferred from extension', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ofx-'));
  const f = join(dir, 'download.qbo');
  writeFileSync(f, readFileSync(fixture('bank-v1.ofx')));
  const r = run(['validate', f, '--format', 'json']);
  assert.equal(r.status, 0);
  const json = JSON.parse(r.stdout);
  assert.ok(json.warnings.some((w) => w.code === 'MISSING_INTU_BID'));
});

test('CLI validate exits 1 when errors are found', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ofx-'));
  const f = join(dir, 'bad.ofx');
  writeFileSync(f, readFileSync(fixture('bank-v1.ofx'), 'utf8').replace('<TRNAMT>-42.50', '<TRNAMT>oops'));
  const r = run(['validate', f]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /INVALID/);
  assert.match(r.stdout, /INVALID_TRNAMT/);
});

test('CLI usage errors exit 2', () => {
  assert.equal(run([]).status, 2);
  assert.equal(run(['frobnicate', 'x']).status, 2);
  assert.equal(run(['parse']).status, 2);
  assert.equal(run(['parse', '/nonexistent/file.ofx']).status, 2);
  assert.equal(run(['parse', fixture('bank-v1.ofx'), '--format', 'xml']).status, 2);
});
