/** OFX document version family. */
export type OfxVersion = '1.x' | '2.x';

/** Statement kind: bank (STMTRS) or credit card (CCSTMTRS). */
export type StatementType = 'bank' | 'credit_card';

/** File flavour, used to enable format-specific checks. */
export type OfxFormat = 'ofx' | 'qbo' | 'qfx';

export interface OfxHeaders {
  [key: string]: string;
}

export interface SignOnStatus {
  code: string | null;
  severity: string | null;
  message: string | null;
}

export interface SignOn {
  status: SignOnStatus | null;
  /** Server date as YYYY-MM-DD. */
  serverDate: string | null;
  /** Server date exactly as written in the file. */
  serverDateRaw: string | null;
  language: string | null;
  fi: { org: string | null; fid: string | null } | null;
  /** INTU.BID, the institution identifier used by QuickBooks Web Connect (.qbo). */
  intuBid: string | null;
}

export interface Account {
  bankId: string | null;
  accountId: string | null;
  /** CHECKING, SAVINGS, ... for bank accounts; CREDITCARD for credit card statements. */
  accountType: string | null;
}

export interface Transaction {
  /** TRNTYPE, e.g. DEBIT, CREDIT, CHECK, ATM, POS, FEE, INT. */
  type: string | null;
  /** Posting date as YYYY-MM-DD, or null if missing or invalid. */
  datePosted: string | null;
  /** DTPOSTED exactly as written in the file. */
  datePostedRaw: string | null;
  /** User-initiated date as YYYY-MM-DD, or null. */
  dateUser: string | null;
  dateUserRaw: string | null;
  /** TRNAMT as a number (negative = money out), or null if missing or non-numeric. */
  amount: number | null;
  amountRaw: string | null;
  fitId: string | null;
  name: string | null;
  memo: string | null;
  checkNum: string | null;
  refNum: string | null;
  sic: string | null;
}

export interface Balance {
  amount: number | null;
  /** As-of date as YYYY-MM-DD, or null. */
  asOf: string | null;
  asOfRaw: string | null;
}

export interface Statement {
  statementType: StatementType;
  currency: string | null;
  account: Account;
  dateStart: string | null;
  dateStartRaw: string | null;
  dateEnd: string | null;
  dateEndRaw: string | null;
  transactions: Transaction[];
  ledgerBalance: Balance | null;
  availableBalance: Balance | null;
}

export interface ParsedOfx {
  version: OfxVersion;
  headers: OfxHeaders;
  signOn: SignOn | null;
  /** Type of the first statement in the file. */
  statementType: StatementType | null;
  currency: string | null;
  account: Account | null;
  dateStart: string | null;
  dateEnd: string | null;
  /** Transactions from every statement in the file, in document order. */
  transactions: Transaction[];
  ledgerBalance: Balance | null;
  availableBalance: Balance | null;
  /** Every statement found in the file (multi-account files have more than one). */
  statements: Statement[];
}

export interface ValidationIssue {
  code: string;
  message: string;
  statement?: number;
  transaction?: number;
  fitId?: string | null;
  count?: number;
}

export interface ValidationStats {
  transactionCount: number;
  duplicateFitIds: string[];
  version: OfxVersion | null;
  statementType: StatementType | null;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  stats: ValidationStats;
}

export interface ValidateOptions {
  /** 'qbo' adds a warning when INTU.BID is missing. */
  format?: OfxFormat;
}

export interface ParsedOfxDate {
  raw: string;
  /** YYYY-MM-DD, or null when invalid. */
  date: string | null;
  /** ISO 8601 date or date-time (with offset when the file has one), or null when invalid. */
  iso: string | null;
  valid: boolean;
}

export interface CsvOptions {
  /** Column order: [transaction key, header label] pairs. */
  columns?: Array<[keyof Transaction, string]>;
  /** Line ending, default '\r\n' (RFC 4180). */
  eol?: string;
}

/** Parse an OFX 1.x (SGML) or OFX 2.x (XML) .ofx, .qbo or .qfx file. Throws on empty input or a missing <OFX> root. */
export function parseOfx(input: string): ParsedOfx;

/** Validate an OFX, QBO or QFX file. Never throws on malformed content. */
export function validateOfx(input: string, options?: ValidateOptions): ValidationResult;

/** Serialize transactions to RFC 4180 CSV. */
export function transactionsToCsv(transactions: Transaction[], options?: CsvOptions): string;

/** Parse an OFX date string. Returns null for null/undefined input. */
export function parseOfxDate(raw: string | null | undefined): ParsedOfxDate | null;

/** Decode XML/SGML entities (&amp;, &lt;, &gt;, &quot;, &apos;, numeric entities). */
export function decodeEntities(value: string): string;

declare const _default: {
  parseOfx: typeof parseOfx;
  validateOfx: typeof validateOfx;
  transactionsToCsv: typeof transactionsToCsv;
  parseOfxDate: typeof parseOfxDate;
  decodeEntities: typeof decodeEntities;
};
export default _default;
