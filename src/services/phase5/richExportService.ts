import { strToU8, zipSync } from 'fflate';

import type { Clock } from '../../core/domain/clock';
import { addDaysToLocalDate, daysInMonth, formatLocalDate, parseLocalDate } from '../../core/domain/work/shiftTime';
import type { SqlDriver, SqlValue } from '../../core/ports/storage';
import { formatMinorToMajorString, getDefaultCurrencyMinorUnit } from '../../domain/money/money';
import type { AppLocale } from '../../i18n/formatDate';
import type { BudgetService } from '../budgetService';
import type { LedgerService } from '../ledgerService';
import type { IntegratedReportsService } from '../phase4/integratedReportsService';
import type { PayrollService } from '../work/payrollService';
import type { WorkCoreService } from '../work/workCoreService';
import type { CalendarIcsService } from './calendarIcsService';
import {
  renderStatementPdf,
  type PdfBudgetRow,
  type PdfCategoryRow,
  type PdfTransactionRow,
  type PdfWorkJobRow,
  type ReportLanguage,
} from './pdf/statementPdfRenderer';
import {
  buildStyledXlsxWorkbook,
  sanitizeSpreadsheetText,
  xlsxCurrencyCell,
  xlsxDateCell,
  xlsxDecimalCell,
  xlsxIntCell,
  xlsxPercentCell,
  xlsxWrapTextCell,
  type XlsxCellInput,
  type XlsxSheetSpec,
} from './xlsxBuilder';

export type ExportFormat = 'XLSX' | 'PDF' | 'CSV' | 'JSON' | 'HTML' | 'ICS';

export type ExportSectionKey =
  | 'summary'
  | 'accounts'
  | 'transactions'
  | 'reports'
  | 'budgets'
  | 'people'
  | 'obligations'
  | 'work'
  | 'overtime'
  | 'payroll'
  | 'leavesAndNotes';

export const ALL_EXPORT_SECTIONS: readonly ExportSectionKey[] = Object.freeze([
  'summary',
  'accounts',
  'transactions',
  'reports',
  'budgets',
  'people',
  'obligations',
  'work',
  'overtime',
  'payroll',
  'leavesAndNotes',
]);

export interface UnifiedExportRequest {
  readonly format: ExportFormat;
  readonly bookId: string;
  /** When true, exports every active book cleanly separated (strict zero cross-book mixing). */
  readonly allBooks?: boolean;
  readonly startDate?: string | null;
  readonly endDate?: string | null;
  readonly accountId?: string | null;
  readonly accountGroupId?: string | null;
  readonly categoryId?: string | null;
  readonly jobId?: string | null;
  readonly sections?: readonly ExportSectionKey[];
  readonly language?: ReportLanguage;
  readonly includeCharts?: boolean;
  readonly hideBalances?: boolean;
  readonly hideSalaries?: boolean;
  readonly hidePrivateNotes?: boolean;
}

export interface UnifiedExportResult {
  readonly format: ExportFormat;
  readonly bytes: Uint8Array;
  readonly textPreview?: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly sheetNames?: readonly string[];
  readonly rowCounts: Readonly<Record<string, number>>;
  readonly pageCount?: number;
  readonly exportedAtUtc: string;
  readonly isUnencryptedWarning: true;
}

export interface XlsxExportResult {
  readonly bytes: Uint8Array;
  readonly fileName: string;
  readonly sheetNames: readonly string[];
  readonly rowCounts: Readonly<Record<string, number>>;
  readonly exportedAtUtc: string;
}

export interface PdfStatementResult {
  readonly pdfBytes: Uint8Array;
  readonly html: string;
  readonly pdfFileName: string;
  readonly htmlFileName: string;
  readonly pageCount: number;
  readonly exportedAtUtc: string;
}

export interface RichExportOptionalDeps {
  readonly payroll?: PayrollService;
  readonly workCore?: WorkCoreService;
  readonly calendarIcs?: CalendarIcsService;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function slugifyFilePart(raw: string): string {
  const cleaned = raw
    .normalize('NFKC')
    .replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return cleaned || 'book';
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = typeof value === 'number' ? String(value) : sanitizeSpreadsheetText(String(value));
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsvWithBom(rows: readonly (readonly unknown[])[]): string {
  const lines = rows.map((row) => row.map(csvCell).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

function computePreviousPeriod(startDate: string, endDate: string): { start: string; end: string } {
  const s = parseLocalDate(startDate);
  const e = parseLocalDate(endDate);
  const isFullCalendarMonth = s.day === 1 && s.year === e.year && s.month === e.month && e.day === daysInMonth(s.year, s.month);
  if (isFullCalendarMonth) {
    const prevMonth = s.month === 1 ? 12 : s.month - 1;
    const prevYear = s.month === 1 ? s.year - 1 : s.year;
    return {
      start: formatLocalDate(prevYear, prevMonth, 1),
      end: formatLocalDate(prevYear, prevMonth, daysInMonth(prevYear, prevMonth)),
    };
  }
  const spanDays = Math.max(
    1,
    Math.round((Date.UTC(e.year, e.month - 1, e.day) - Date.UTC(s.year, s.month - 1, s.day)) / 86_400_000) + 1,
  );
  const prevEnd = addDaysToLocalDate(startDate, -1);
  const prevStart = addDaysToLocalDate(prevEnd, -(spanDays - 1));
  return { start: prevStart, end: prevEnd };
}

/**
 * Legacy helper preserved for backward compatibility with existing Phase 5 tests; now backed
 * by the upgraded styled OpenXML builder (`xlsxBuilder.ts`).
 */
export function buildMultiSheetXlsxBytes(
  sheets: readonly { readonly name: string; readonly rows: readonly (readonly (string | number | null | undefined)[])[] }[],
): Uint8Array {
  return buildStyledXlsxWorkbook(
    sheets.map((s) => ({
      name: s.name,
      rows: s.rows,
      freezeHeader: true,
      autoFilter: true,
    })),
  );
}

/**
 * Phase 5 & 5.1 Rich Export Suite & Unified Export Center Engine:
 * - Numeric styled `.xlsx` (real numbers, Excel serial dates, valid default style, AutoFilter,
 *   Freeze Panes, RTL, Formula Injection protection, single-row Transactions + separate
 *   Transaction Details, live Payroll summaries, optional rich sheets).
 * - Unicode Arabic/English/Bilingual A4 `.pdf` powered by embedded Noto Sans & Noto Sans Arabic
 *   with full Arabic shaping, BiDi, `/ToUnicode` searchability, vector charts, and historical
 *   period-end balances (`asOfDate`).
 * - Unified Export Center supporting `XLSX | PDF | CSV | JSON | HTML | ICS` with strict book
 *   isolation, currency isolation, privacy redaction, and zero financial writes (read-only).
 */
export class RichExportService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly ledger: LedgerService,
    private readonly budgets: BudgetService,
    private readonly reports: IntegratedReportsService,
    private readonly clock: Clock,
    private readonly deps?: RichExportOptionalDeps,
  ) {}

  private async hasTable(tableName: string): Promise<boolean> {
    const row = await this.driver.get<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      [tableName],
    );
    return row !== undefined;
  }

  private async getBookMeta(bookId: string): Promise<{ id: string; name: string; currency: string }> {
    const row = await this.driver.get<{ id: string; name: string; reporting_currency: string }>(
      'SELECT id, name, reporting_currency FROM books WHERE id = ?',
      [bookId],
    );
    return {
      id: bookId,
      name: row?.name ?? bookId,
      currency: row?.reporting_currency ?? 'EGP',
    };
  }

  private async buildBookSheets(params: {
    readonly bookId: string;
    readonly startDate?: string | null;
    readonly endDate?: string | null;
    readonly accountId?: string | null;
    readonly accountGroupId?: string | null;
    readonly categoryId?: string | null;
    readonly jobId?: string | null;
    readonly sections: ReadonlySet<ExportSectionKey>;
    readonly language: ReportLanguage;
    readonly hideBalances: boolean;
    readonly hideSalaries: boolean;
    readonly hidePrivateNotes: boolean;
    readonly sheetPrefix?: string;
  }): Promise<{ readonly sheets: XlsxSheetSpec[]; readonly rowCounts: Record<string, number> }> {
    const rtl = params.language === 'ar';
    const prefix = params.sheetPrefix ? `${params.sheetPrefix}_` : '';
    const sheets: XlsxSheetSpec[] = [];
    const rowCounts: Record<string, number> = {};
    const book = await this.getBookMeta(params.bookId);

    const curRows = await this.driver.all<{ code: string; minor_unit: number }>(
      'SELECT code, minor_unit FROM currencies',
    );
    const minorMap = new Map(curRows.map((c) => [c.code, c.minor_unit]));
    const muOf = (code: string) => minorMap.get(code) ?? getDefaultCurrencyMinorUnit(code);
    const today = this.clock.nowIso().slice(0, 10);
    const balanceAsOf = params.endDate && params.endDate < today ? params.endDate : today;
    const isHistorical = balanceAsOf < today;

    // Fetch group lookup for Accounts
    const hasGroups = await this.hasTable('account_groups');
    const groupRows = hasGroups
      ? await this.driver.all<{ id: string; name_en: string; name_ar: string; sort_order: number }>(
          'SELECT id, name_en, name_ar, sort_order FROM account_groups WHERE book_id = ? ORDER BY sort_order ASC',
          [params.bookId],
        )
      : [];
    const groupNameMap = new Map(
      groupRows.map((g) => [g.id, params.language === 'ar' ? g.name_ar : g.name_en]),
    );

    const balances = await this.ledger.getBookBalancesSummary(
      params.bookId,
      isHistorical ? balanceAsOf : undefined,
    );
    const rangeStart = params.startDate ?? '2000-01-01';
    const rangeEnd = params.endDate ?? '2099-12-31';
    const analytics = await this.reports.getMonthlySpendingAnalytics(params.bookId, rangeStart, rangeEnd);

    // 0. Summary Sheet (optional)
    if (params.sections.has('summary')) {
      const bookMu = muOf(book.currency);
      const summaryRows: XlsxCellInput[][] = [
        ['Metric', 'Value', 'Currency', 'Reference Date / Scope'],
        ['Book', book.name, book.currency, params.bookId],
        ['Period Start', params.startDate ? xlsxDateCell(params.startDate) : 'All Time', '', ''],
        ['Period End', params.endDate ? xlsxDateCell(params.endDate) : 'All Time', '', ''],
        ['Balance As Of', xlsxDateCell(balanceAsOf), '', isHistorical ? 'Historical Period-End Snapshot' : 'Current'],
        ['Period Income', params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(analytics.grossIncomeMinor, bookMu, 'income'), book.currency, `${rangeStart}..${rangeEnd}`],
        ['Period Expense', params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(analytics.grossExpenseMinor, bookMu, 'expense'), book.currency, `${rangeStart}..${rangeEnd}`],
        ['Net Cash Flow', params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(analytics.netFlowMinor, bookMu), book.currency, `${rangeStart}..${rangeEnd}`],
        ['Available Liquid', params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(balances.availableLiquidMinor, bookMu), book.currency, balanceAsOf],
        ['Allocated Savings', params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(balances.allocatedSavingsMinor, bookMu), book.currency, balanceAsOf],
        ['Receivables', params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(balances.receivablesMinor, bookMu), book.currency, balanceAsOf],
        ['Liabilities', params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(balances.liabilitiesMinor, bookMu), book.currency, balanceAsOf],
        ['Net Worth', params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(balances.netWorthMinor, bookMu), book.currency, balanceAsOf],
      ];
      for (const fb of balances.foreignBalances) {
        summaryRows.push([
          `Isolated Foreign Balance (${fb.currencyCode})`,
          params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(fb.totalMinor, muOf(fb.currencyCode)),
          fb.currencyCode,
          `Excluded from ${book.currency} totals`,
        ]);
      }
      const name = `${prefix}Summary`;
      sheets.push({ name, rows: summaryRows, rtl });
      rowCounts[name] = summaryRows.length - 1;
    }

    // 1. Accounts Sheet (with Group, Type, Currency, Numeric Balance, Reference Date, Status, Liquidity)
    const activeAccounts = await this.ledger.listActiveAccounts(params.bookId);
    const allAccountsDb = await this.driver.all<{
      id: string;
      name_en: string;
      name_ar: string;
      account_class: string;
      sub_type: string;
      liquidity_class: string;
      currency_code: string;
      group_id: string | null;
      archived_at_utc: string | null;
    }>(
      `SELECT id, name_en, name_ar, account_class, sub_type, liquidity_class, currency_code,
              ${hasGroups ? 'group_id' : 'NULL AS group_id'}, archived_at_utc
       FROM accounts
       WHERE book_id = ? AND system_role IS NULL
       ORDER BY name_en ASC`,
      [params.bookId],
    );
    const accountNameById = new Map(
      allAccountsDb.map((a) => [a.id, params.language === 'ar' ? a.name_ar : a.name_en]),
    );

    if (params.sections.has('accounts')) {
      const filteredAccounts = allAccountsDb.filter((a) => {
        if (params.accountId && a.id !== params.accountId) return false;
        if (params.accountGroupId && a.group_id !== params.accountGroupId) return false;
        return true;
      });
      const accountRows: XlsxCellInput[][] = [
        [
          'ID',
          'Group',
          'Name (EN)',
          'Name (AR)',
          'Class',
          'Type',
          'Liquidity',
          'Currency',
          'Balance',
          'Balance As Of',
          'Status',
        ],
      ];
      for (const a of filteredAccounts) {
        const bal = await this.ledger.getAccountNativeBalanceMinor(
          params.bookId,
          a.id,
          isHistorical ? balanceAsOf : undefined,
        );
        const mu = muOf(a.currency_code);
        accountRows.push([
          a.id,
          a.group_id ? (groupNameMap.get(a.group_id) ?? '') : '',
          a.name_en,
          a.name_ar,
          a.account_class,
          a.sub_type,
          a.liquidity_class,
          a.currency_code,
          params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(bal, mu),
          xlsxDateCell(balanceAsOf),
          a.archived_at_utc ? 'ARCHIVED' : 'ACTIVE',
        ]);
      }
      const name = `${prefix}Accounts`;
      sheets.push({ name, rows: accountRows, rtl });
      rowCounts[name] = accountRows.length - 1;
    }

    // 2. Transactions Sheet (1 row per transaction) + Transaction Details Sheet (split/posting legs)
    if (params.sections.has('transactions')) {
      const whereParts: string[] = ['ft.book_id = ?'];
      const sqlParams: SqlValue[] = [params.bookId];
      if (params.startDate) {
        whereParts.push('ft.local_date >= ?');
        sqlParams.push(params.startDate);
      }
      if (params.endDate) {
        whereParts.push('ft.local_date <= ?');
        sqlParams.push(params.endDate);
      }
      if (params.accountId) {
        whereParts.push(
          'EXISTS (SELECT 1 FROM journal_entries je2 JOIN journal_postings jp2 ON jp2.entry_id = je2.id WHERE je2.transaction_id = ft.id AND jp2.account_id = ?)',
        );
        sqlParams.push(params.accountId);
      }
      if (params.accountGroupId && hasGroups) {
        whereParts.push(
          'EXISTS (SELECT 1 FROM journal_entries je2 JOIN journal_postings jp2 ON jp2.entry_id = je2.id JOIN accounts a2 ON a2.id = jp2.account_id WHERE je2.transaction_id = ft.id AND a2.group_id = ?)',
        );
        sqlParams.push(params.accountGroupId);
      }
      if (params.categoryId) {
        whereParts.push(
          'EXISTS (SELECT 1 FROM journal_entries je2 JOIN journal_postings jp2 ON jp2.entry_id = je2.id LEFT JOIN categories c2 ON c2.id = jp2.category_id WHERE je2.transaction_id = ft.id AND (jp2.category_id = ? OR c2.parent_id = ?))',
        );
        sqlParams.push(params.categoryId, params.categoryId);
      }

      const txnDbRows = await this.driver.all<{
        id: string;
        local_date: string;
        created_at_utc: string;
        kind: string;
        status: string;
        primary_currency: string;
        total_amount_minor: number;
        note: string | null;
        reversal_of_id: string | null;
        refund_of_id: string | null;
      }>(
        `SELECT ft.id, ft.local_date, ft.created_at_utc, ft.kind, ft.status,
                ft.primary_currency, ft.total_amount_minor, ft.note,
                ft.reversal_of_id, ft.refund_of_id
         FROM financial_transactions ft
         WHERE ${whereParts.join(' AND ')}
         ORDER BY ft.local_date DESC, ft.created_at_utc DESC
         LIMIT 25000`,
        sqlParams,
      );

      // Batch-load postings, categories, tags, and people for all exported transactions in O(1) queries
      const postingsDb = await this.driver.all<{
        transaction_id: string;
        account_id: string;
        account_name: string;
        system_role: string | null;
        currency_code: string;
        native_amount_minor: number;
        book_amount_minor: number;
        fx_rate_decimal: string;
        category_id: string | null;
        cat_en: string | null;
        cat_ar: string | null;
        parent_en: string | null;
        parent_ar: string | null;
        person_name: string | null;
        memo: string | null;
      }>(
        `SELECT je.transaction_id, jp.account_id,
                ${params.language === 'ar' ? 'a.name_ar' : 'a.name_en'} AS account_name,
                a.system_role, jp.currency_code, jp.native_amount_minor, jp.book_amount_minor,
                jp.fx_rate_decimal, jp.category_id,
                c.name_en AS cat_en, c.name_ar AS cat_ar,
                pc.name_en AS parent_en, pc.name_ar AS parent_ar,
                p.name AS person_name, jp.memo
         FROM journal_postings jp
         JOIN journal_entries je ON je.id = jp.entry_id
         JOIN accounts a ON a.id = jp.account_id
         LEFT JOIN categories c ON c.id = jp.category_id
         LEFT JOIN categories pc ON pc.id = c.parent_id
         LEFT JOIN people p ON p.id = jp.person_id
         WHERE je.book_id = ?`,
        [params.bookId],
      );

      const postingsByTxn = new Map<string, typeof postingsDb>();
      for (const p of postingsDb) {
        const list = postingsByTxn.get(p.transaction_id);
        if (list) list.push(p);
        else postingsByTxn.set(p.transaction_id, [p]);
      }

      const tagRowsDb = await this.driver.all<{ transaction_id: string; name_en: string; name_ar: string }>(
        `SELECT tt.transaction_id, t.name_en, t.name_ar
         FROM transaction_tags tt
         JOIN tags t ON t.id = tt.tag_id
         WHERE t.book_id = ?`,
        [params.bookId],
      );
      const tagsByTxn = new Map<string, string[]>();
      for (const tr of tagRowsDb) {
        const list = tagsByTxn.get(tr.transaction_id);
        const label = params.language === 'ar' ? tr.name_ar : tr.name_en;
        if (list) list.push(label);
        else tagsByTxn.set(tr.transaction_id, [label]);
      }

      const txnRows: XlsxCellInput[][] = [
        [
          'ID',
          'Date',
          'Timestamp (UTC)',
          'Kind',
          'Status',
          'Source Account',
          'Destination Account',
          'Parent Category',
          'Subcategory',
          'Tags',
          'Currency',
          'Amount',
          'FX Rate',
          'Person',
          'Reverses Txn ID',
          'Notes',
        ],
      ];

      const detailRows: XlsxCellInput[][] = [
        [
          'Transaction ID',
          'Date',
          'Kind',
          'Account',
          'Role',
          'Category',
          'Currency',
          'Native Amount',
          'Book Amount',
          'FX Rate',
          'Memo',
        ],
      ];

      const bookMu = muOf(book.currency);
      for (const t of txnDbRows) {
        const legs = postingsByTxn.get(t.id) ?? [];
        const userLegs = legs.filter((l) => l.system_role === null);
        const sourceLeg = userLegs.find((l) => l.native_amount_minor < 0) ?? userLegs[0] ?? null;
        const destLeg =
          userLegs.find((l) => l.native_amount_minor > 0 && l !== sourceLeg) ??
          (t.kind === 'INCOME' || t.kind === 'PAY_RECEIPT' || t.kind === 'OPENING'
            ? userLegs.find((l) => l.native_amount_minor > 0) ?? null
            : null);

        const catLeg = legs.find((l) => l.category_id !== null);
        const parentCat = catLeg
          ? params.language === 'ar'
            ? (catLeg.parent_ar ?? catLeg.cat_ar ?? '')
            : (catLeg.parent_en ?? catLeg.cat_en ?? '')
          : '';
        const subCat =
          catLeg && (catLeg.parent_en || catLeg.parent_ar)
            ? params.language === 'ar'
              ? (catLeg.cat_ar ?? '')
              : (catLeg.cat_en ?? '')
            : '';
        const person = legs.find((l) => l.person_name)?.person_name ?? '';
        const fxRate = legs.find((l) => l.fx_rate_decimal && l.fx_rate_decimal !== '1')?.fx_rate_decimal ?? '1';
        const tags = (tagsByTxn.get(t.id) ?? []).join(', ');
        const mu = muOf(t.primary_currency);
        const tone =
          t.kind === 'EXPENSE' ? 'expense' : t.kind === 'INCOME' || t.kind === 'PAY_RECEIPT' ? 'income' : 'default';

        txnRows.push([
          t.id,
          xlsxDateCell(t.local_date),
          t.created_at_utc.slice(0, 19).replace('T', ' '),
          t.kind,
          t.status,
          sourceLeg?.account_name ?? '',
          destLeg?.account_name ?? '',
          parentCat,
          subCat,
          tags,
          t.primary_currency,
          params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(t.total_amount_minor, mu, tone),
          Number(fxRate) || 1,
          person,
          t.reversal_of_id ?? t.refund_of_id ?? '',
          xlsxWrapTextCell(params.hidePrivateNotes ? '' : (t.note ?? '')),
        ]);

        // Only populate Transaction Details rows for multi-leg splits/transfers/FX or detailed audit
        for (const leg of legs) {
          detailRows.push([
            t.id,
            xlsxDateCell(t.local_date),
            t.kind,
            leg.account_name,
            leg.system_role ?? 'USER',
            params.language === 'ar' ? (leg.cat_ar ?? '') : (leg.cat_en ?? ''),
            leg.currency_code,
            params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(leg.native_amount_minor, muOf(leg.currency_code)),
            params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(leg.book_amount_minor, bookMu),
            Number(leg.fx_rate_decimal) || 1,
            xlsxWrapTextCell(params.hidePrivateNotes ? '' : (leg.memo ?? '')),
          ]);
        }
      }

      const txnName = `${prefix}Transactions`;
      sheets.push({ name: txnName, rows: txnRows, rtl });
      rowCounts[txnName] = txnRows.length - 1;

      if (detailRows.length > 1) {
        const detName = `${prefix}Transaction Details`;
        sheets.push({ name: detName, rows: detailRows, rtl });
        rowCounts[detName] = detailRows.length - 1;
      }
    }

    // 3. Spending Analysis Sheet (optional via reports section)
    if (params.sections.has('reports')) {
      const bookMu = muOf(book.currency);
      const spRows: XlsxCellInput[][] = [
        ['Category (EN)', 'Category (AR)', 'Currency', 'Net Spent', 'Share %'],
      ];
      for (const c of analytics.expenseByParentCategory) {
        spRows.push([
          c.nameEn,
          c.nameAr,
          book.currency,
          params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(c.amountMinor, bookMu, 'expense'),
          c.sharePercent !== null ? xlsxPercentCell(c.sharePercent / 100) : '',
        ]);
      }
      const name = `${prefix}Spending Analysis`;
      sheets.push({ name, rows: spRows, rtl });
      rowCounts[name] = spRows.length - 1;
    }

    // 4. Budgets Sheet
    if (params.sections.has('budgets')) {
      const budgetStatuses = await this.budgets.listBudgetStatuses(params.bookId);
      const budgetRows: XlsxCellInput[][] = [
        ['ID', 'Name', 'Start Date', 'End Date', 'Currency', 'Limit', 'Spent', 'Remaining', 'Percent Used'],
      ];
      for (const b of budgetStatuses) {
        const mu = muOf(b.budget.currencyCode);
        budgetRows.push([
          b.budget.id,
          params.language === 'ar' ? b.budget.nameAr : b.budget.nameEn,
          xlsxDateCell(b.budget.startDate),
          xlsxDateCell(b.budget.endDate),
          b.budget.currencyCode,
          params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(b.budget.limitMinor, mu),
          params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(b.spentMinor, mu, 'expense'),
          params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(b.remainingMinor, mu),
          xlsxPercentCell(b.percentUsed / 100),
        ]);
      }
      const name = `${prefix}Budgets`;
      sheets.push({ name, rows: budgetRows, rtl });
      rowCounts[name] = budgetRows.length - 1;
    }

    // 5. People & Debts Sheet (optional)
    if (params.sections.has('people')) {
      const peopleRowsDb = await this.driver.all<{
        id: string;
        name: string;
        role_hint: string | null;
        archived_at_utc: string | null;
      }>('SELECT id, name, role_hint, archived_at_utc FROM people WHERE book_id = ? ORDER BY name ASC', [
        params.bookId,
      ]);
      const pRows: XlsxCellInput[][] = [['ID', 'Person', 'Role Hint', 'Status']];
      for (const p of peopleRowsDb) {
        pRows.push([
          p.id,
          p.name,
          params.hidePrivateNotes ? '' : (p.role_hint ?? ''),
          p.archived_at_utc ? 'ARCHIVED' : 'ACTIVE',
        ]);
      }
      if (pRows.length > 1) {
        const name = `${prefix}People & Debts`;
        sheets.push({ name, rows: pRows, rtl });
        rowCounts[name] = pRows.length - 1;
      }
    }

    // 6. Obligations (Gameya, Installments, Savings Goals)
    if (params.sections.has('obligations')) {
      const obRows: XlsxCellInput[][] = [
        ['Type', 'ID', 'Title', 'Status', 'Currency', 'Amount / Target', 'Secondary Value'],
      ];
      if (await this.hasTable('savings_circles')) {
        const gs = await this.driver.all<{
          id: string;
          name_en: string;
          name_ar: string;
          status: string;
          currency_code: string;
          installment_minor: number;
          total_installments: number;
        }>(
          'SELECT id, name_en, name_ar, status, currency_code, installment_minor, total_installments FROM savings_circles WHERE book_id = ?',
          [params.bookId],
        );
        for (const g of gs) {
          obRows.push([
            'GAMEYA',
            g.id,
            params.language === 'ar' ? g.name_ar : g.name_en,
            g.status,
            g.currency_code,
            params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(g.installment_minor, muOf(g.currency_code)),
            `${g.total_installments} turns`,
          ]);
        }
      }
      if (await this.hasTable('installment_plans')) {
        const ips = await this.driver.all<{
          id: string;
          name_en: string;
          name_ar: string;
          status: string;
          currency_code: string;
          principal_minor: number;
          total_installments: number;
        }>(
          'SELECT id, name_en, name_ar, status, currency_code, principal_minor, total_installments FROM installment_plans WHERE book_id = ?',
          [params.bookId],
        );
        for (const ip of ips) {
          obRows.push([
            'INSTALLMENT',
            ip.id,
            params.language === 'ar' ? ip.name_ar : ip.name_en,
            ip.status,
            ip.currency_code,
            params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(ip.principal_minor, muOf(ip.currency_code)),
            `${ip.total_installments} installments`,
          ]);
        }
      }
      if (await this.hasTable('savings_goals')) {
        const sgs = await this.driver.all<{
          id: string;
          name_en: string;
          name_ar: string;
          status: string;
          currency_code: string;
          target_minor: number;
        }>('SELECT id, name_en, name_ar, status, currency_code, target_minor FROM savings_goals WHERE book_id = ?', [
          params.bookId,
        ]);
        for (const g of sgs) {
          obRows.push([
            'SAVINGS_GOAL',
            g.id,
            params.language === 'ar' ? g.name_ar : g.name_en,
            g.status,
            g.currency_code,
            params.hideBalances ? 'HIDDEN' : xlsxCurrencyCell(g.target_minor, muOf(g.currency_code)),
            '',
          ]);
        }
      }
      if (obRows.length > 1) {
        const name = `${prefix}Obligations & Goals`;
        sheets.push({ name, rows: obRows, rtl });
        rowCounts[name] = obRows.length - 1;
      }
    }

    // 7. Shifts Sheet (complete duration, paid/unpaid breaks, actual work, paid hours, OT, day kind, notes)
    const hasOtTable = await this.hasTable('shift_overtime_entries');
    if (params.sections.has('work')) {
      const shWhere: string[] = ['s.book_id = ?'];
      const shParams: SqlValue[] = [params.bookId];
      if (params.startDate) {
        shWhere.push('s.local_date >= ?');
        shParams.push(params.startDate);
      }
      if (params.endDate) {
        shWhere.push('s.local_date <= ?');
        shParams.push(params.endDate);
      }
      if (params.jobId) {
        shWhere.push('s.job_id = ?');
        shParams.push(params.jobId);
      }
      const shiftRowsDb = await this.driver.all<{
        id: string;
        local_date: string;
        planned_start_utc: string;
        planned_end_utc: string;
        job_title: string;
        status: string;
        planned_duration_min: number;
        planned_unpaid_break_min: number;
        planned_paid_break_min: number;
        actual_duration_min: number | null;
        actual_unpaid_break_min: number | null;
        actual_paid_break_min: number | null;
        is_holiday: number;
        note: string | null;
      }>(
        `SELECT s.id, s.local_date, s.planned_start_utc, s.planned_end_utc,
                ${params.language === 'ar' ? 'j.title_ar' : 'j.title_en'} AS job_title,
                s.status, s.planned_duration_min, s.planned_unpaid_break_min, s.planned_paid_break_min,
                s.actual_duration_min, s.actual_unpaid_break_min, s.actual_paid_break_min,
                s.is_holiday, s.note
         FROM shifts s
         JOIN jobs j ON j.id = s.job_id
         WHERE ${shWhere.join(' AND ')}
         ORDER BY s.local_date DESC`,
        shParams,
      );

      // Optional OT totals per shift if schema v8 table exists
      const otByShift = new Map<string, { minutes: number; labels: string[] }>();
      if (hasOtTable) {
        const otRows = await this.driver.all<{
          shift_id: string | null;
          duration_min: number;
          break_min: number;
          pricing_mode: string;
          multiplier_bps: number | null;
        }>('SELECT shift_id, duration_min, break_min, pricing_mode, multiplier_bps FROM shift_overtime_entries WHERE book_id = ?', [
          params.bookId,
        ]);
        for (const r of otRows) {
          if (!r.shift_id) continue;
          const netMin = Math.max(0, r.duration_min - r.break_min);
          const cur = otByShift.get(r.shift_id) ?? { minutes: 0, labels: [] };
          cur.minutes += netMin;
          if (r.multiplier_bps) cur.labels.push(`×${(r.multiplier_bps / 10000).toFixed(2).replace(/\.?0+$/, '')}`);
          else cur.labels.push(r.pricing_mode);
          otByShift.set(r.shift_id, cur);
        }
      }

      const shiftRows: XlsxCellInput[][] = [
        [
          'ID',
          'Date',
          'Job',
          'Day Type',
          'Status',
          'Start (UTC)',
          'End (UTC)',
          'Total Min',
          'Unpaid Break Min',
          'Paid Break Min',
          'Actual Work Hours',
          'Paid Hours',
          'Overtime Hours',
          'Overtime Rule',
          'Note',
        ],
      ];
      for (const s of shiftRowsDb) {
        const totalMin = s.actual_duration_min ?? s.planned_duration_min;
        const unpaidMin = s.actual_unpaid_break_min ?? s.planned_unpaid_break_min;
        const paidBreakMin = s.actual_paid_break_min ?? s.planned_paid_break_min;
        const actualWorkMin = Math.max(0, totalMin - unpaidMin - paidBreakMin);
        const paidMin = Math.max(0, totalMin - unpaidMin);
        const ot = otByShift.get(s.id);
        shiftRows.push([
          s.id,
          xlsxDateCell(s.local_date),
          s.job_title,
          s.is_holiday === 1 ? 'HOLIDAY / REST WORK' : 'REGULAR',
          s.status,
          s.planned_start_utc.slice(0, 16).replace('T', ' '),
          s.planned_end_utc.slice(0, 16).replace('T', ' '),
          xlsxIntCell(totalMin),
          xlsxIntCell(unpaidMin),
          xlsxIntCell(paidBreakMin),
          xlsxDecimalCell(Number((actualWorkMin / 60).toFixed(2))),
          xlsxDecimalCell(Number((paidMin / 60).toFixed(2))),
          xlsxDecimalCell(Number(((ot?.minutes ?? 0) / 60).toFixed(2))),
          ot?.labels.join(', ') ?? '',
          xlsxWrapTextCell(params.hidePrivateNotes ? '' : (s.note ?? '')),
        ]);
      }
      const name = `${prefix}Shifts`;
      sheets.push({ name, rows: shiftRows, rtl });
      rowCounts[name] = shiftRows.length - 1;
    }

    // 8. Overtime & Premiums Sheet (if schema v8 table exists & section enabled)
    if (params.sections.has('overtime') && hasOtTable) {
      const otRowsDb = await this.driver.all<{
        id: string;
        local_date: string;
        job_title: string;
        shift_id: string | null;
        duration_min: number;
        break_min: number;
        pricing_mode: string;
        multiplier_bps: number | null;
        fixed_rate_minor: number | null;
        fixed_amount_minor: number | null;
        currency_code: string;
        note: string | null;
      }>(
        `SELECT o.id, o.local_date, ${params.language === 'ar' ? 'j.title_ar' : 'j.title_en'} AS job_title,
                o.shift_id, o.duration_min, o.break_min, o.pricing_mode, o.multiplier_bps,
                o.fixed_rate_minor, o.fixed_amount_minor, j.currency_code, o.note
         FROM shift_overtime_entries o
         JOIN jobs j ON j.id = o.job_id
         WHERE o.book_id = ?
         ORDER BY o.local_date DESC`,
        [params.bookId],
      );
      if (otRowsDb.length > 0) {
        const otRows: XlsxCellInput[][] = [
          ['ID', 'Date', 'Job', 'Shift ID', 'Net OT Hours', 'Pricing Mode', 'Multiplier', 'Fixed Rate / Amount', 'Currency', 'Note'],
        ];
        for (const o of otRowsDb) {
          const mu = muOf(o.currency_code);
          const netHours = Number((Math.max(0, o.duration_min - o.break_min) / 60).toFixed(2));
          const fixedVal = o.fixed_amount_minor ?? o.fixed_rate_minor;
          otRows.push([
            o.id,
            xlsxDateCell(o.local_date),
            o.job_title,
            o.shift_id ?? '',
            xlsxDecimalCell(netHours),
            o.pricing_mode,
            o.multiplier_bps ? xlsxDecimalCell(o.multiplier_bps / 10000) : '',
            params.hideSalaries ? 'HIDDEN' : fixedVal !== null ? xlsxCurrencyCell(fixedVal, mu) : '',
            o.currency_code,
            xlsxWrapTextCell(params.hidePrivateNotes ? '' : (o.note ?? '')),
          ]);
        }
        const name = `${prefix}Overtime & Premiums`;
        sheets.push({ name, rows: otRows, rtl });
        rowCounts[name] = otRows.length - 1;
      }
    }

    // 9. Payroll Sheet — uses live PayrollService summary so OPEN periods NEVER show fake 0.00 (B-033!)
    if (params.sections.has('payroll')) {
      const ppWhere: string[] = ['pp.book_id = ?'];
      const ppParams: SqlValue[] = [params.bookId];
      if (params.jobId) {
        ppWhere.push('pp.job_id = ?');
        ppParams.push(params.jobId);
      }
      const payrollRowsDb = await this.driver.all<{
        id: string;
        job_id: string;
        job_title: string;
        start_date: string;
        end_date: string;
        status: string;
        currency_code: string;
        gross_minor: number;
        net_payable_minor: number;
      }>(
        `SELECT pp.id, pp.job_id, ${params.language === 'ar' ? 'j.title_ar' : 'j.title_en'} AS job_title,
                pp.start_date, pp.end_date, pp.status, pp.currency_code,
                pp.earned_gross_minor AS gross_minor,
                COALESCE(pp.finalized_net_minor, pp.earned_net_minor) AS net_payable_minor
         FROM pay_periods pp
         JOIN jobs j ON j.id = pp.job_id
         WHERE ${ppWhere.join(' AND ')}
         ORDER BY pp.start_date DESC`,
        ppParams,
      );

      const payrollRows: XlsxCellInput[][] = [
        [
          'ID',
          'Job',
          'Start Date',
          'End Date',
          'Status',
          'Currency',
          'Base Pay',
          'Overtime Pay',
          'Holiday / Modifiers',
          'Allowances & Bonuses',
          'Deductions',
          'Gross',
          'Net Payable',
          'Received Cash',
          'Outstanding Due',
        ],
      ];

      for (const p of payrollRowsDb) {
        const mu = muOf(p.currency_code);
        let basePay = 0;
        let otPay = 0;
        let modPay = 0;
        let allowBonus = 0;
        let ded = 0;
        let gross = p.gross_minor;
        let payable = p.net_payable_minor;
        let received = 0;
        let outstanding = Math.max(0, payable - received);

        if (this.deps?.payroll) {
          const live = await this.deps.payroll.calculatePayPeriodSummary(p.id);
          const e = live.calculation.earned;
          basePay = e.basePayMinor;
          otPay = e.overtimePayMinor;
          modPay = e.modifierPayMinor + e.holidayExtraPayMinor + e.restDayExtraPayMinor;
          allowBonus = e.ruleAllowancesMinor + e.manualAllowancesMinor + e.bonusesMinor;
          ded = e.deductionsMinor;
          gross = e.grossMinor;
          payable = live.calculation.payableNetMinor;
          received = live.calculation.receivedMinor;
          outstanding = live.calculation.outstandingMinor;
        } else {
          const allocRow = await this.driver.get<{ total: number }>(
            'SELECT COALESCE(SUM(allocated_minor), 0) AS total FROM pay_allocations WHERE pay_period_id = ?',
            [p.id],
          );
          received = allocRow?.total ?? 0;
          outstanding = Math.max(0, payable - received);
        }

        const c = (val: number, tone: 'default' | 'income' | 'expense' = 'default'): XlsxCellInput =>
          params.hideSalaries ? 'HIDDEN' : xlsxCurrencyCell(val, mu, tone);

        payrollRows.push([
          p.id,
          p.job_title,
          xlsxDateCell(p.start_date),
          xlsxDateCell(p.end_date),
          p.status,
          p.currency_code,
          c(basePay),
          c(otPay, otPay > 0 ? 'income' : 'default'),
          c(modPay, modPay > 0 ? 'income' : 'default'),
          c(allowBonus),
          c(ded, ded > 0 ? 'expense' : 'default'),
          c(gross),
          c(payable, 'income'),
          c(received, 'income'),
          c(outstanding),
        ]);
      }
      const name = `${prefix}Payroll`;
      sheets.push({ name, rows: payrollRows, rtl });
      rowCounts[name] = payrollRows.length - 1;
    }

    // 10. Leaves & Daily Notes Sheet
    if (params.sections.has('leavesAndNotes')) {
      const lnRows: XlsxCellInput[][] = [['Type', 'Date', 'Job', 'Category / Status', 'Hours', 'Paid?', 'Note']];
      const leaveRowsDb = await this.driver.all<{
        local_date: string;
        job_title: string;
        leave_name: string;
        status: string;
        minutes: number;
        is_paid: number;
        note: string | null;
      }>(
        `SELECT le.local_date, ${params.language === 'ar' ? 'j.title_ar' : 'j.title_en'} AS job_title,
                ${params.language === 'ar' ? 'lt.name_ar' : 'lt.name_en'} AS leave_name,
                le.status, le.minutes, lt.is_paid, le.note
         FROM leave_events le
         JOIN leave_types lt ON lt.id = le.leave_type_id
         JOIN jobs j ON j.id = le.job_id
         WHERE le.book_id = ?
         ORDER BY le.local_date DESC`,
        [params.bookId],
      );
      for (const lv of leaveRowsDb) {
        lnRows.push([
          'LEAVE',
          xlsxDateCell(lv.local_date),
          lv.job_title,
          `${lv.leave_name} (${lv.status})`,
          xlsxDecimalCell(Number((lv.minutes / 60).toFixed(2))),
          lv.is_paid === 1 ? 'YES' : 'NO',
          xlsxWrapTextCell(params.hidePrivateNotes ? '' : (lv.note ?? '')),
        ]);
      }
      if (await this.hasTable('work_day_notes')) {
        const noteRowsDb = await this.driver.all<{
          local_date: string;
          job_title: string;
          note: string;
        }>(
          `SELECT n.local_date, ${params.language === 'ar' ? 'j.title_ar' : 'j.title_en'} AS job_title, n.note
           FROM work_day_notes n
           JOIN jobs j ON j.id = n.job_id
           WHERE n.book_id = ?
           ORDER BY n.local_date DESC`,
          [params.bookId],
        );
        for (const n of noteRowsDb) {
          lnRows.push([
            'DAY_NOTE',
            xlsxDateCell(n.local_date),
            n.job_title,
            'NOTE',
            '',
            '',
            xlsxWrapTextCell(params.hidePrivateNotes ? '' : n.note),
          ]);
        }
      }
      if (lnRows.length > 1) {
        const name = `${prefix}Leaves & Notes`;
        sheets.push({ name, rows: lnRows, rtl });
        rowCounts[name] = lnRows.length - 1;
      }
    }

    // Keep unused activeAccounts/accountNameById referenced cleanly if needed later
    void activeAccounts;
    void accountNameById;

    return { sheets, rowCounts };
  }

  /**
   * Backward-compatible 5-sheet (+ Transaction Details when present) numeric Excel export.
   */
  async exportBookXlsx(bookId: string, language: ReportLanguage = 'en'): Promise<XlsxExportResult> {
    const coreSections = new Set<ExportSectionKey>([
      'accounts',
      'transactions',
      'budgets',
      'work',
      'payroll',
    ]);
    const book = await this.getBookMeta(bookId);
    const { sheets, rowCounts } = await this.buildBookSheets({
      bookId,
      sections: coreSections,
      language,
      hideBalances: false,
      hideSalaries: false,
      hidePrivateNotes: false,
    });

    const bytes = buildStyledXlsxWorkbook(sheets);
    const stamp = this.clock.nowIso().slice(0, 10);
    const slug = slugifyFilePart(book.name);
    return {
      bytes,
      fileName: `ShiftWallet_${slug}_${stamp}.xlsx`,
      sheetNames: sheets.map((s) => s.name),
      rowCounts,
      exportedAtUtc: this.clock.nowIso(),
    };
  }

  /**
   * Backward-compatible + upgraded Arabic/English/Bilingual A4 Unicode PDF & HTML statement.
   */
  async exportMonthlyStatementPdf(params: {
    readonly bookId: string;
    readonly startDate: string;
    readonly endDate: string;
    readonly locale?: AppLocale | ReportLanguage;
    readonly accountId?: string | null;
    readonly categoryId?: string | null;
    readonly jobId?: string | null;
    readonly includeCharts?: boolean;
    readonly includeBudgets?: boolean;
    readonly includeWork?: boolean;
    readonly includeTransactions?: boolean;
    readonly hideBalances?: boolean;
    readonly hideSalaries?: boolean;
    readonly hidePrivateNotes?: boolean;
  }): Promise<PdfStatementResult> {
    const language: ReportLanguage = params.locale ?? 'ar';
    const book = await this.getBookMeta(params.bookId);
    const today = this.clock.nowIso().slice(0, 10);
    const isHistorical = params.endDate < today;
    const balancesAsOf = isHistorical ? params.endDate : today;

    const balances = await this.ledger.getBookBalancesSummary(
      params.bookId,
      isHistorical ? balancesAsOf : undefined,
    );
    const analytics = await this.reports.getMonthlySpendingAnalytics(
      params.bookId,
      params.startDate,
      params.endDate,
    );
    const prevRange = computePreviousPeriod(params.startDate, params.endDate);
    const prevAnalytics = await this.reports.getMonthlySpendingAnalytics(
      params.bookId,
      prevRange.start,
      prevRange.end,
    );
    const txns = await this.ledger.queryLedgerRegister(params.bookId, {
      fromDate: params.startDate,
      toDate: params.endDate,
      accountId: params.accountId ?? undefined,
      categoryId: params.categoryId ?? undefined,
      limit: 500,
    });

    const cur = balances.bookCurrency;
    const mu = getDefaultCurrencyMinorUnit(cur);
    const fmt = (minor: number) => `${formatMinorToMajorString(minor, mu)} ${cur}`;

    // Build account transfer summary per transaction from postings
    const postingRows = await this.driver.all<{
      transaction_id: string;
      name_en: string;
      name_ar: string;
      system_role: string | null;
      native_amount_minor: number;
      cat_en: string | null;
      cat_ar: string | null;
    }>(
      `SELECT je.transaction_id, a.name_en, a.name_ar, a.system_role, jp.native_amount_minor,
              c.name_en AS cat_en, c.name_ar AS cat_ar
       FROM journal_postings jp
       JOIN journal_entries je ON je.id = jp.entry_id
       JOIN accounts a ON a.id = jp.account_id
       LEFT JOIN categories c ON c.id = jp.category_id
       WHERE je.book_id = ? AND je.entry_date >= ? AND je.entry_date <= ?`,
      [params.bookId, params.startDate, params.endDate],
    );
    const legsByTxn = new Map<string, typeof postingRows>();
    for (const r of postingRows) {
      const list = legsByTxn.get(r.transaction_id);
      if (list) list.push(r);
      else legsByTxn.set(r.transaction_id, [r]);
    }

    const pdfTxns: PdfTransactionRow[] = txns.items.map((t) => {
      const legs = legsByTxn.get(t.id) ?? [];
      const userLegs = legs.filter((l) => l.system_role === null);
      const pickName = (l: { name_en: string; name_ar: string }) =>
        language === 'en' ? l.name_en : l.name_ar;
      let accountSummary = '';
      if (userLegs.length >= 2) {
        const src = userLegs.find((l) => l.native_amount_minor < 0) ?? userLegs[0]!;
        const dst = userLegs.find((l) => l.native_amount_minor > 0 && l !== src) ?? userLegs[1]!;
        accountSummary =
          language === 'en' ? `${pickName(src)} -> ${pickName(dst)}` : `${pickName(src)} إلى ${pickName(dst)}`;
      } else if (userLegs.length === 1) {
        accountSummary = pickName(userLegs[0]!);
      }

      const catLegs = legs.filter((l) => l.cat_en || l.cat_ar);
      const splitSummary =
        catLegs.length > 1
          ? catLegs
              .map(
                (cl) =>
                  `${language === 'en' ? (cl.cat_en ?? '') : (cl.cat_ar ?? cl.cat_en ?? '')} ${formatMinorToMajorString(Math.abs(cl.native_amount_minor), mu)}`,
              )
              .join(' + ')
          : null;

      return {
        id: t.id,
        localDate: t.localDate,
        kind: t.kind,
        status: t.status,
        accountSummary,
        categoryEn: t.categoryNameEn,
        categoryAr: t.categoryNameAr,
        currencyCode: t.primaryCurrency,
        amountMinor: t.totalAmountMinor,
        tags: t.tags.map((tg) => (language === 'en' ? tg.nameEn : tg.nameAr)),
        note: t.note,
        splitSummary,
      };
    });

    const pdfCategories: PdfCategoryRow[] = analytics.expenseByParentCategory.map((c) => ({
      nameEn: c.nameEn,
      nameAr: c.nameAr,
      amountMinor: c.amountMinor,
      sharePercent: c.sharePercent,
      children: c.children.map((ch) => ({
        nameEn: ch.nameEn,
        nameAr: ch.nameAr,
        amountMinor: ch.amountMinor,
      })),
    }));

    const budgetStatuses =
      params.includeBudgets !== false ? await this.budgets.listBudgetStatuses(params.bookId) : [];
    const pdfBudgets: PdfBudgetRow[] = budgetStatuses.map((b) => ({
      name: language === 'en' ? b.budget.nameEn : b.budget.nameAr,
      period: `${b.budget.startDate}..${b.budget.endDate}`,
      currencyCode: b.budget.currencyCode,
      limitMinor: b.budget.limitMinor,
      spentMinor: b.spentMinor,
      remainingMinor: b.remainingMinor,
      percentUsed: b.percentUsed,
    }));

    const pdfWorkJobs: PdfWorkJobRow[] = [];
    if (params.includeWork !== false) {
      const integrated = await this.reports.getIntegratedReport(
        params.bookId,
        params.startDate,
        params.endDate,
      );
      for (const jr of integrated.jobReports) {
        if (params.jobId && jr.jobId !== params.jobId) continue;
        const scRow = await this.driver.get<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM shifts
           WHERE book_id = ? AND job_id = ? AND status != 'CANCELLED'
             AND local_date >= ? AND local_date <= ?`,
          [params.bookId, jr.jobId, params.startDate, params.endDate],
        );
        pdfWorkJobs.push({
          jobTitle: language === 'en' ? jr.jobTitleEn : jr.jobTitleAr,
          currencyCode: jr.currencyCode,
          shiftCount: scRow?.cnt ?? 0,
          paidHours: Number((jr.completedPaidMinutes / 60).toFixed(2)),
          overtimeHours: 0,
          earnedNetMinor: jr.earnedNetMinor,
          receivedCashMinor: jr.receivedCashMinor,
          outstandingMinor: Math.max(0, jr.earnedNetMinor - jr.receivedCashMinor),
          workCostMinor: jr.netWorkCostMinor,
          netProfitMinor: jr.trueNetWorkProfitMinor,
        });
      }
    }

    const generatedAtIso = this.clock.nowIso();
    const pdf = renderStatementPdf({
      bookName: book.name,
      bookCurrency: cur,
      startDate: params.startDate,
      endDate: params.endDate,
      balancesAsOfDate: balancesAsOf,
      isHistoricalBalanceSnapshot: isHistorical,
      generatedAtIso,
      language,
      includeCharts: params.includeCharts !== false,
      includeBudgets: params.includeBudgets !== false,
      includeWork: params.includeWork !== false,
      includeTransactions: params.includeTransactions !== false,
      hideBalances: params.hideBalances === true,
      hideSalaries: params.hideSalaries === true,
      hidePrivateNotes: params.hidePrivateNotes === true,
      kpis: {
        incomeMinor: analytics.grossIncomeMinor,
        expenseMinor: analytics.grossExpenseMinor,
        netFlowMinor: analytics.netFlowMinor,
        availableLiquidMinor: balances.availableLiquidMinor,
        netWorthMinor: balances.netWorthMinor,
        receivablesMinor: balances.receivablesMinor,
        liabilitiesMinor: balances.liabilitiesMinor,
        allocatedSavingsMinor: balances.allocatedSavingsMinor,
        prevIncomeMinor: prevAnalytics.grossIncomeMinor,
        prevExpenseMinor: prevAnalytics.grossExpenseMinor,
      },
      foreignBalances: balances.foreignBalances.map((fb) => ({
        currencyCode: fb.currencyCode,
        totalMinor: fb.totalMinor,
      })),
      categories: pdfCategories,
      budgets: pdfBudgets,
      workJobs: pdfWorkJobs,
      transactions: pdfTxns,
    });

    // Companion RTL Arabic / LTR English HTML statement
    const dir = language === 'en' ? 'ltr' : 'rtl';
    const title =
      language === 'en'
        ? `ShiftWallet Statement — ${book.name} (${params.startDate} to ${params.endDate})`
        : `كشف حساب ShiftWallet — ${book.name} (${params.startDate} إلى ${params.endDate})`;

    const catHtmlRows = analytics.expenseByParentCategory
      .map(
        (c) =>
          `<tr><td>${escapeHtml(language === 'en' ? c.nameEn : c.nameAr)}</td><td dir="ltr">${escapeHtml(params.hideBalances ? '••••' : fmt(c.amountMinor))}</td><td>${(c.sharePercent ?? 0).toFixed(1)}%</td></tr>`,
      )
      .join('');

    const txnHtmlRows = pdfTxns
      .map(
        (t) =>
          `<tr><td dir="ltr">${escapeHtml(t.localDate)}</td><td>${escapeHtml(t.kind)}</td><td>${escapeHtml(t.accountSummary || '-')}</td><td>${escapeHtml((language === 'en' ? t.categoryEn : t.categoryAr) ?? '-')}</td><td dir="ltr">${escapeHtml(params.hideBalances ? '••••' : `${formatMinorToMajorString(t.amountMinor, getDefaultCurrencyMinorUnit(t.currencyCode))} ${t.currencyCode}`)}</td><td>${escapeHtml(params.hidePrivateNotes ? '' : (t.note ?? ''))}</td></tr>`,
      )
      .join('');

    const html = `<!DOCTYPE html>
<html lang="${language === 'en' ? 'en' : 'ar'}" dir="${dir}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; padding: 24px; color: #111827; max-width: 960px; margin: auto; }
  h1 { color: #0F766E; border-bottom: 2px solid #0F766E; padding-bottom: 8px; }
  .meta { color: #475569; font-size: 13px; margin-bottom: 14px; }
  .kpi-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 16px 0; }
  .kpi { border: 1px solid #E5E7EB; border-radius: 10px; padding: 12px; background: #F9FAFB; }
  .kpi-label { font-size: 12px; color: #6B7280; }
  .kpi-val { font-size: 18px; font-weight: 700; margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
  th, td { border: 1px solid #E5E7EB; padding: 8px; text-align: start; }
  th { background: #0F766E; color: #FFFFFF; }
</style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <div class="meta">${escapeHtml(language === 'en' ? `Balances as of ${balancesAsOf}` : `مرجعية الأرصدة: ${balancesAsOf}`)}</div>
  <div class="kpi-grid">
    <div class="kpi"><div class="kpi-label">${language === 'en' ? 'Available Liquid' : 'السيولة المتاحة'}</div><div class="kpi-val" dir="ltr">${escapeHtml(params.hideBalances ? '••••' : fmt(balances.availableLiquidMinor))}</div></div>
    <div class="kpi"><div class="kpi-label">${language === 'en' ? 'Period Income' : 'دخل الفترة'}</div><div class="kpi-val" dir="ltr">${escapeHtml(params.hideBalances ? '••••' : fmt(analytics.grossIncomeMinor))}</div></div>
    <div class="kpi"><div class="kpi-label">${language === 'en' ? 'Period Expense' : 'مصروف الفترة'}</div><div class="kpi-val" dir="ltr">${escapeHtml(params.hideBalances ? '••••' : fmt(analytics.grossExpenseMinor))}</div></div>
  </div>
  <h2>${language === 'en' ? 'Spending by Category' : 'توزيع المصاريف حسب التصنيف'}</h2>
  <table><thead><tr><th>${language === 'en' ? 'Category' : 'التصنيف'}</th><th>${language === 'en' ? 'Amount' : 'المبلغ'}</th><th>${language === 'en' ? 'Share' : 'النسبة'}</th></tr></thead><tbody>${catHtmlRows}</tbody></table>
  <h2>${language === 'en' ? 'Transactions' : 'سجل المعاملات'} (${pdfTxns.length})</h2>
  <table><thead><tr><th>${language === 'en' ? 'Date' : 'التاريخ'}</th><th>${language === 'en' ? 'Kind' : 'النوع'}</th><th>${language === 'en' ? 'Account' : 'الحساب'}</th><th>${language === 'en' ? 'Category' : 'التصنيف'}</th><th>${language === 'en' ? 'Amount' : 'المبلغ'}</th><th>${language === 'en' ? 'Note' : 'ملاحظة'}</th></tr></thead><tbody>${txnHtmlRows}</tbody></table>
</body>
</html>`;

    const slug = slugifyFilePart(book.name);
    const periodTag = `${params.startDate}_${params.endDate}`;
    return {
      pdfBytes: pdf.bytes,
      html,
      pdfFileName: `ShiftWallet_${slug}_${periodTag}.pdf`,
      htmlFileName: `ShiftWallet_${slug}_${periodTag}.html`,
      pageCount: pdf.pageCount,
      exportedAtUtc: generatedAtIso,
    };
  }

  /**
   * Unified Export Center entry point (Section 6: XLSX, PDF, CSV, JSON, HTML, ICS).
   * Strictly Read-Only financially — creates zero ledger entries or DB mutations!
   */
  async exportUnified(request: UnifiedExportRequest): Promise<UnifiedExportResult> {
    const language: ReportLanguage = request.language ?? 'ar';
    const sections = new Set<ExportSectionKey>(
      request.sections && request.sections.length > 0 ? request.sections : ALL_EXPORT_SECTIONS,
    );
    const hideBalances = request.hideBalances === true;
    const hideSalaries = request.hideSalaries === true;
    const hidePrivateNotes = request.hidePrivateNotes === true;
    const nowIso = this.clock.nowIso();
    const today = nowIso.slice(0, 10);
    const startDate = request.startDate ?? `${today.slice(0, 7)}-01`;
    const endDate =
      request.endDate ??
      formatLocalDate(
        Number(today.slice(0, 4)),
        Number(today.slice(5, 7)),
        daysInMonth(Number(today.slice(0, 4)), Number(today.slice(5, 7))),
      );

    const bookMeta = await this.getBookMeta(request.bookId);
    const bookSlug = request.allBooks ? 'AllBooks' : slugifyFilePart(bookMeta.name);
    const periodTag = request.startDate || request.endDate ? `${startDate}_${endDate}` : today;

    if (request.format === 'PDF' || request.format === 'HTML') {
      const res = await this.exportMonthlyStatementPdf({
        bookId: request.bookId,
        startDate,
        endDate,
        locale: language,
        accountId: request.accountId,
        categoryId: request.categoryId,
        jobId: request.jobId,
        includeCharts: request.includeCharts !== false && sections.has('reports'),
        includeBudgets: sections.has('budgets'),
        includeWork: sections.has('work') || sections.has('payroll'),
        includeTransactions: sections.has('transactions'),
        hideBalances,
        hideSalaries,
        hidePrivateNotes,
      });
      if (request.format === 'PDF') {
        return {
          format: 'PDF',
          bytes: res.pdfBytes,
          fileName: `ShiftWallet_${bookSlug}_${periodTag}.pdf`,
          mimeType: 'application/pdf',
          rowCounts: { Pages: res.pageCount },
          pageCount: res.pageCount,
          exportedAtUtc: nowIso,
          isUnencryptedWarning: true,
        };
      }
      return {
        format: 'HTML',
        bytes: strToU8(res.html),
        textPreview: res.html.slice(0, 600),
        fileName: `ShiftWallet_${bookSlug}_${periodTag}.html`,
        mimeType: 'text/html',
        rowCounts: { Pages: res.pageCount },
        exportedAtUtc: nowIso,
        isUnencryptedWarning: true,
      };
    }

    if (request.format === 'ICS') {
      if (!this.deps?.calendarIcs) {
        throw new Error('CalendarIcsService is not wired into RichExportService');
      }
      const ics = await this.deps.calendarIcs.exportShiftsToIcs({
        bookId: request.bookId,
        jobId: request.jobId ?? undefined,
        startDate,
        endDate,
      });
      return {
        format: 'ICS',
        bytes: strToU8(ics.icsText),
        textPreview: ics.icsText.slice(0, 600),
        fileName: `ShiftWallet_${bookSlug}_Schedule_${periodTag}.ics`,
        mimeType: 'text/calendar',
        rowCounts: { Events: ics.eventCount },
        exportedAtUtc: nowIso,
        isUnencryptedWarning: true,
      };
    }

    // Collect books (strictly isolated per book!)
    const targetBooks = request.allBooks
      ? await this.driver.all<{ id: string; name: string }>(
          'SELECT id, name FROM books WHERE archived_at_utc IS NULL ORDER BY created_at_utc ASC',
        )
      : [{ id: bookMeta.id, name: bookMeta.name }];

    const allSheets: XlsxSheetSpec[] = [];
    const allCounts: Record<string, number> = {};
    for (const bk of targetBooks) {
      const prefix = targetBooks.length > 1 ? slugifyFilePart(bk.name).slice(0, 10) : undefined;
      const { sheets, rowCounts } = await this.buildBookSheets({
        bookId: bk.id,
        startDate: request.startDate,
        endDate: request.endDate,
        accountId: request.accountId,
        accountGroupId: request.accountGroupId,
        categoryId: request.categoryId,
        jobId: request.jobId,
        sections,
        language,
        hideBalances,
        hideSalaries,
        hidePrivateNotes,
        sheetPrefix: prefix,
      });
      allSheets.push(...sheets);
      Object.assign(allCounts, rowCounts);
    }

    if (request.format === 'XLSX') {
      const bytes = buildStyledXlsxWorkbook(allSheets);
      return {
        format: 'XLSX',
        bytes,
        fileName: `ShiftWallet_${bookSlug}_${periodTag}.xlsx`,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        sheetNames: allSheets.map((s) => s.name),
        rowCounts: allCounts,
        exportedAtUtc: nowIso,
        isUnencryptedWarning: true,
      };
    }

    if (request.format === 'CSV') {
      // Single selected table => direct UTF-8 BOM CSV; multiple tables => clean ZIP bundle of CSV files
      const unwrapRow = (row: readonly XlsxCellInput[]) =>
        row.map((c) => (c && typeof c === 'object' ? c.value : c ?? ''));
      if (allSheets.length === 1) {
        const csvStr = buildCsvWithBom(allSheets[0]!.rows.map(unwrapRow));
        return {
          format: 'CSV',
          bytes: strToU8(csvStr),
          textPreview: csvStr.slice(0, 600),
          fileName: `ShiftWallet_${bookSlug}_${slugifyFilePart(allSheets[0]!.name)}_${periodTag}.csv`,
          mimeType: 'text/csv',
          sheetNames: [allSheets[0]!.name],
          rowCounts: allCounts,
          exportedAtUtc: nowIso,
          isUnencryptedWarning: true,
        };
      }
      const csvFiles: Record<string, Uint8Array> = {};
      for (const sh of allSheets) {
        csvFiles[`${slugifyFilePart(sh.name)}.csv`] = strToU8(
          buildCsvWithBom(sh.rows.map(unwrapRow)),
        );
      }
      return {
        format: 'CSV',
        bytes: zipSync(csvFiles, { level: 6 }),
        fileName: `ShiftWallet_${bookSlug}_CSV_${periodTag}.zip`,
        mimeType: 'application/zip',
        sheetNames: allSheets.map((s) => s.name),
        rowCounts: allCounts,
        exportedAtUtc: nowIso,
        isUnencryptedWarning: true,
      };
    }

    // JSON structured export (books strictly separated, privacy flags respected)
    const unwrapVal = (c: XlsxCellInput) => (c && typeof c === 'object' ? c.value : c ?? null);
    const jsonPayload = {
      schema: 'shiftwallet-export-v2',
      exportedAtUtc: nowIso,
      unencryptedNotice: 'Local unencrypted read-only export. Use .swbak for encrypted backups.',
      filters: {
        book: request.allBooks ? 'ALL_BOOKS_ISOLATED' : bookMeta.name,
        startDate: request.startDate ?? null,
        endDate: request.endDate ?? null,
        hideBalances,
        hideSalaries,
        hidePrivateNotes,
      },
      sheets: Object.fromEntries(
        allSheets.map((sh) => {
          const headers = (sh.rows[0] ?? []).map((h) => String(unwrapVal(h) ?? 'col'));
          const records = sh.rows.slice(1).map((r) => {
            const obj: Record<string, unknown> = {};
            for (let i = 0; i < headers.length; i += 1) {
              obj[headers[i]!] = unwrapVal(r[i]);
            }
            return obj;
          });
          return [sh.name, records];
        }),
      ),
    };
    const jsonStr = JSON.stringify(jsonPayload, null, 2);
    return {
      format: 'JSON',
      bytes: strToU8(jsonStr),
      textPreview: jsonStr.slice(0, 600),
      fileName: `ShiftWallet_${bookSlug}_${periodTag}.json`,
      mimeType: 'application/json',
      sheetNames: allSheets.map((s) => s.name),
      rowCounts: allCounts,
      exportedAtUtc: nowIso,
      isUnencryptedWarning: true,
    };
  }
}
