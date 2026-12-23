# ofx-qbo-parser

Zero-dependency parser and validator for **OFX**, **QBO** (QuickBooks Web Connect) and **QFX** (Quicken) bank and credit card statement files. Works with OFX 1.x (SGML, unclosed leaf tags) and OFX 2.x (XML). Ships with TypeScript declarations and a small CLI.

- No runtime dependencies
- Node.js 18+
- ESM
- MIT licensed

## Install

```bash
npm install ofx-qbo-parser
```

Or run the CLI without installing:

```bash
npx ofx-qbo-parser --help
```

## Quick start

```js
import { readFileSync } from 'node:fs';
import { parseOfx, validateOfx, transactionsToCsv } from 'ofx-qbo-parser';

const input = readFileSync('statement.qbo', 'utf8');

const statement = parseOfx(input);
console.log(statement.statementType);      // 'bank' | 'credit_card'
console.log(statement.account.accountId);
console.log(statement.transactions.length);

const report = validateOfx(input, { format: 'qbo' });
if (!report.valid) console.error(report.errors);
console.log(report.stats.duplicateFitIds);

const csv = transactionsToCsv(statement.transactions);
```

### `parseOfx(input)`

Returns:

| Field | Description |
| --- | --- |
| `version` | `'1.x'` (SGML) or `'2.x'` (XML) |
| `headers` | OFX 1.x `KEY:VALUE` header lines, or the attributes of the `<?OFX ...?>` processing instruction in OFX 2.x |
| `signOn` | `{ status, serverDate, language, fi: { org, fid }, intuBid }`. `intuBid` is the `INTU.BID` value used by QuickBooks `.qbo` files |
| `statementType` | `'bank'` (`STMTRS`) or `'credit_card'` (`CCSTMTRS`) for the first statement |
| `currency` | `CURDEF` |
| `account` | `{ bankId, accountId, accountType }` |
| `dateStart`, `dateEnd` | Statement range as `YYYY-MM-DD` |
| `transactions` | `{ type, datePosted, datePostedRaw, dateUser, dateUserRaw, amount, amountRaw, fitId, name, memo, checkNum, refNum, sic }` |
| `ledgerBalance`, `availableBalance` | `{ amount, asOf, asOfRaw }` or `null` |
| `statements` | Every statement in the file, for multi-account downloads |

Dates are normalized to ISO `YYYY-MM-DD`. Time and timezone parts such as `20240105120000[-5:EST]` are kept in the matching `*Raw` field. Amounts are numbers, negative for money out. XML/SGML entities (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;`, numeric entities) are decoded. `parseOfx` throws when the input is empty or has no `<OFX>` root element.

### `validateOfx(input, options?)`

```js
const { valid, errors, warnings, stats } = validateOfx(input, { format: 'qbo' });
```

Never throws on malformed content. Returns:

```ts
{
  valid: boolean,            // true when there are no errors
  errors: ValidationIssue[],
  warnings: ValidationIssue[],
  stats: { transactionCount, duplicateFitIds, version, statementType }
}
```

Checks include:

- empty input and a missing `<OFX>` root (errors)
- header and `VERSION` sanity
- presence of a statement and of `BANKTRANLIST` (errors)
- `DTPOSTED` present and a valid OFX date on every `STMTTRN` (errors)
- `TRNAMT` present and numeric on every `STMTTRN` (errors)
- missing `FITID` (warning) and duplicate `FITID`s (warning, listed in `stats.duplicateFitIds`), since accounting importers use `FITID` to deduplicate transactions
- missing `INTU.BID` when `options.format` is `'qbo'` (warning)
- date range sanity: `DTSTART` after `DTEND` (error), transactions posted outside the statement range (warning)

### `transactionsToCsv(transactions)`

Serializes transactions to RFC 4180 CSV (CRLF line endings; fields containing commas, quotes or newlines are quoted, and quotes are doubled). Columns: `date, type, amount, name, memo, fitId, checkNum, refNum, sic, dateUser`.

### Other exports

- `parseOfxDate(raw)` returns `{ raw, date, iso, valid }` for a single OFX date string.
- `decodeEntities(text)` decodes XML/SGML entities.

## CLI

```bash
# JSON for the whole file
npx ofx-qbo-parser parse statement.ofx

# Transactions as CSV
npx ofx-qbo-parser parse export.qbo --format csv > transactions.csv

# Validation report (exit code 1 when errors are found)
npx ofx-qbo-parser validate download.qbo
npx ofx-qbo-parser validate download.qbo --type qbo --format json

# Read from stdin
cat statement.qfx | npx ofx-qbo-parser validate -
```

For `validate`, a `.qbo` extension turns on the `INTU.BID` check automatically; `--type ofx|qbo|qfx` sets it explicitly.

Exit codes: `0` success, `1` parse failure or validation errors, `2` usage error (missing file, unknown option).

## TypeScript

Types are included (`src/index.d.ts`).

```ts
import { parseOfx, type ParsedOfx, type Transaction, type ValidationResult } from 'ofx-qbo-parser';

const parsed: ParsedOfx = parseOfx(input);
const debits: Transaction[] = parsed.transactions.filter((t) => (t.amount ?? 0) < 0);
```

## Supported formats

| Format | Notes |
| --- | --- |
| `.ofx` | OFX 1.x SGML and OFX 2.x XML |
| `.qbo` | QuickBooks Web Connect (OFX plus `INTU.BID`) |
| `.qfx` | Quicken (OFX plus institution identifiers) |
| Bank statements | `BANKMSGSRSV1` / `STMTRS` |
| Credit card statements | `CREDITCARDMSGSRSV1` / `CCSTMTRS` |

## Development

```bash
npm test
```

The test suite uses the built-in `node:test` runner and needs no dependencies.

## Related tools

- [OFX, QFX and QBO viewer](https://www.extractivio.com/tools/ofx-viewer): open a `.ofx`, `.qfx` or `.qbo` file in your browser to inspect its accounts, transactions and balances, then download the rows as CSV. The file is read in the browser and not uploaded.
- [QBO file validator](https://www.extractivio.com/tools/qbo-validator): check a `.qbo`, `.qfx` or `.ofx` file for structural problems such as duplicate transaction IDs or bad dates before importing it, also in the browser.
- [Extractivio](https://www.extractivio.com): convert PDF bank and credit card statements into structured JSON, CSV, QBO or OFX through the web app, the [REST API](https://www.extractivio.com/docs), the CLI (`npx extractivio`), or the hosted [MCP server](https://www.extractivio.com/api/mcp) for AI agents.

## License

[MIT](./LICENSE) © Extractivio
