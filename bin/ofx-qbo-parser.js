#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseOfx, validateOfx, transactionsToCsv } from '../src/index.js';

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const HELP = `ofx-qbo-parser v${VERSION}
Parse and validate OFX, QBO and QFX bank and credit card files.

Usage:
  ofx-qbo-parser parse <file> [--format json|csv] [--statement <n>]
  ofx-qbo-parser validate <file> [--type ofx|qbo|qfx] [--format json|text]
  ofx-qbo-parser --help
  ofx-qbo-parser --version

Commands:
  parse      Print the statement as JSON (default) or its transactions as CSV
  validate   Check structure, dates, amounts and FITIDs; exit 1 if errors are found

Options:
  --format   Output format. parse: json (default) or csv. validate: text (default) or json
  --type     Treat the file as ofx, qbo or qfx (validate: qbo warns when INTU.BID is missing)
  --statement <n>  With parse, output only statement n (1-based) of a multi-account file
  -h, --help       Show this help
  -v, --version    Show the version

Use "-" as <file> to read from standard input.

Examples:
  npx ofx-qbo-parser parse statement.ofx
  npx ofx-qbo-parser parse export.qbo --format csv > transactions.csv
  npx ofx-qbo-parser validate download.qbo --type qbo
`;

function fail(message, code = 2) {
  process.stderr.write(`Error: ${message}\n`);
  process.exit(code);
}

function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '-v' || a === '--version') opts.version = true;
    else if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = (eq === -1 ? a.slice(2) : a.slice(2, eq)).toLowerCase();
      let val = eq === -1 ? undefined : a.slice(eq + 1);
      if (val === undefined) {
        val = argv[i + 1];
        if (val === undefined || (val.startsWith('-') && val !== '-')) fail(`--${key} needs a value`);
        i++;
      }
      opts[key] = val;
    } else opts._.push(a);
  }
  return opts;
}

function readInput(file) {
  try {
    return readFileSync(file === '-' ? 0 : file, 'utf8');
  } catch (e) {
    fail(`cannot read ${file === '-' ? 'stdin' : file}: ${e.code || e.message}`);
  }
}

function inferType(file) {
  const m = /\.(qbo|qfx|ofx)$/i.exec(file || '');
  return m ? m[1].toLowerCase() : undefined;
}

const opts = parseArgs(process.argv.slice(2));
if (opts.version) {
  process.stdout.write(`${VERSION}\n`);
  process.exit(0);
}
const [command, file] = opts._;
if (opts.help || !command) {
  process.stdout.write(HELP);
  process.exit(opts.help ? 0 : 2);
}
if (!['parse', 'validate'].includes(command)) fail(`unknown command "${command}". Run with --help.`);
if (!file) fail(`missing <file> for "${command}". Run with --help.`);

const input = readInput(file);
const type = (opts.type || (command === 'validate' ? inferType(file) : undefined));
if (opts.type && !['ofx', 'qbo', 'qfx'].includes(opts.type.toLowerCase())) fail(`--type must be ofx, qbo or qfx`);

if (command === 'parse') {
  const format = (opts.format || 'json').toLowerCase();
  if (!['json', 'csv'].includes(format)) fail('--format must be json or csv for parse');
  let result;
  try {
    result = parseOfx(input);
  } catch (e) {
    fail(e.message, 1);
  }
  if (opts.statement !== undefined) {
    const n = Number(opts.statement);
    const s = result.statements[n - 1];
    if (!s) fail(`statement ${opts.statement} not found (file has ${result.statements.length})`, 1);
    result = { ...result, ...s, statements: [s] };
  }
  if (format === 'csv') process.stdout.write(transactionsToCsv(result.transactions));
  else process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exit(0);
} else {
  const outFormat = (opts.format || 'text').toLowerCase();
  if (!['json', 'text'].includes(outFormat)) fail('--format must be json or text for validate');
  const result = validateOfx(input, type ? { format: type } : {});
  if (outFormat === 'json') {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    const lines = [];
    lines.push(result.valid ? 'VALID' : 'INVALID');
    lines.push(`version: ${result.stats.version ?? '-'}  statement: ${result.stats.statementType ?? '-'}  transactions: ${result.stats.transactionCount}  duplicate FITIDs: ${result.stats.duplicateFitIds.length}`);
    for (const e of result.errors) lines.push(`error   ${e.code}: ${e.message}`);
    for (const w of result.warnings) lines.push(`warning ${w.code}: ${w.message}`);
    process.stdout.write(`${lines.join('\n')}\n`);
  }
  process.exit(result.valid ? 0 : 1);
}
