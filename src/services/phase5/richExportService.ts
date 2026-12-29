import { strToU8, zipSync } from 'fflate';

import type { Clock } from '../../core/domain/clock';
import type { SqlDriver } from '../../core/ports/storage';
import { formatMinorToMajorString, getDefaultCurrencyMinorUnit } from '../../domain/money/money';
import type { AppLocale } from '../../i18n/formatDate';
import type { BudgetService } from '../budgetService';
import type { LedgerService } from '../ledgerService';
import type { IntegratedReportsService } from '../phase4/integratedReportsService';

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

type CellValue = string | number | null | undefined;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colIndexToLetter(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function buildWorksheetXml(rows: readonly (readonly CellValue[])[]): string {
  const rowXmlParts: string[] = [];
  for (let rIdx = 0; rIdx < rows.length; rIdx += 1) {
    const row = rows[rIdx]!;
    const rowNum = rIdx + 1;
    const cellParts: string[] = [];
    for (let cIdx = 0; cIdx < row.length; cIdx += 1) {
      const val = row[cIdx];
      if (val === null || val === undefined) continue;
      const ref = `${colIndexToLetter(cIdx)}${rowNum}`;
      const styleAttr = rIdx === 0 ? ' s="1"' : '';
      if (typeof val === 'number' && Number.isFinite(val)) {
        cellParts.push(`<c r="${ref}"${styleAttr}><v>${val}</v></c>`);
      } else {
        const text = escapeXml(String(val));
        cellParts.push(`<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${text}</t></is></c>`);
      }
    }
    rowXmlParts.push(`<row r="${rowNum}">${cellParts.join('')}</row>`);
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowXmlParts.join('')}</sheetData>
</worksheet>`;
}

/**
 * Pure TypeScript OpenXML SpreadsheetML (.xlsx) generator using `fflate` (zero external deps).
 * Produces valid multi-sheet Excel workbooks opening cleanly in Excel, LibreOffice, and Google Sheets.
 */
export function buildMultiSheetXlsxBytes(
  sheets: readonly { readonly name: string; readonly rows: readonly (readonly CellValue[])[] }[],
): Uint8Array {
  const files: Record<string, Uint8Array> = {};

  const overrideEntries = sheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('');

  files['[Content_Types].xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${overrideEntries}
</Types>`);

  files['_rels/.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`);

  const sheetDefs = sheets
    .map(
      (s, i) =>
        `<sheet name="${escapeXml(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
    )
    .join('');

  files['xl/workbook.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${sheetDefs}</sheets>
</workbook>`);

  const sheetRels = sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join('');

  files['xl/_rels/workbook.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheetRels}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`);

  files['xl/styles.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/></font>
  </fonts>
  <fills count="1"><fill><patternFill patternType="none"/></fill></fills>
  <borders count="1"><border/></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
  </cellXfs>
</styleSheet>`);

  for (let i = 0; i < sheets.length; i += 1) {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(buildWorksheetXml(sheets[i]!.rows));
  }

  return zipSync(files, { level: 6 });
}

function sanitizePdfAscii(text: string): string {
  // Standard PDF Type1 Helvetica supports WinAnsi/ASCII cleanly; transliterate/strip non-ASCII safely for the raw PDF fallback while the paired HTML carries full RTL Arabic glyphs.
  return text
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Pure TypeScript `%PDF-1.4` multi-page document builder (zero native or npm PDF dependencies).
 * Produces a spec-valid PDF with valid xref byte offsets and `%%EOF`.
 */
export function buildSimplePdfBytes(title: string, lines: readonly string[]): {
  readonly bytes: Uint8Array;
  readonly pageCount: number;
} {
  const linesPerPage = 44;
  const pages: string[][] = [];
  for (let i = 0; i < Math.max(1, lines.length); i += linesPerPage) {
    pages.push(lines.slice(i, i + linesPerPage));
  }

  const objects: string[] = [];
  // Obj 1: Catalog, Obj 2: Pages, Obj 3: Helvetica Font
  const pageObjIds: number[] = [];
  const baseObjId = 4;
  for (let p = 0; p < pages.length; p += 1) {
    pageObjIds.push(baseObjId + p * 2);
  }

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`,
  );
  objects.push(
    `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`,
  );

  for (let p = 0; p < pages.length; p += 1) {
    const pageObjId = baseObjId + p * 2;
    const contentObjId = pageObjId + 1;
    const streamCmds: string[] = ['BT'];
    streamCmds.push('/F1 14 Tf');
    streamCmds.push('48 760 Td');
    streamCmds.push(`(${sanitizePdfAscii(title)} - Page ${p + 1}/${pages.length}) Tj`);
    streamCmds.push('/F1 10 Tf');
    streamCmds.push('0 -24 Td');
    for (const line of pages[p]!) {
      streamCmds.push(`(${sanitizePdfAscii(line).slice(0, 96)}) Tj`);
      streamCmds.push('0 -15 Td');
    }
    streamCmds.push('ET');
    const streamStr = streamCmds.join('\n');
    const streamBytes = strToU8(streamStr);

    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${streamBytes.byteLength} >>\nstream\n${streamStr}\nendstream\nendobj\n`,
    );
  }

  const header = '%PDF-1.4\n';
  let body = header;
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(strToU8(body).byteLength);
    body += obj;
  }
  const xrefOffset = strToU8(body).byteLength;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    xref += `${String(offsets[i]!).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return {
    bytes: strToU8(body + xref + trailer),
    pageCount: pages.length,
  };
}

/**
 * Phase 5 Rich Export Suite:
 * 1. Multi-sheet Excel `.xlsx` (Accounts, Transactions, Budgets, Shifts, Payroll).
 * 2. Printable `%PDF-1.4` financial statement + RTL Arabic/English HTML statement.
 */
export class RichExportService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly ledger: LedgerService,
    private readonly budgets: BudgetService,
    private readonly reports: IntegratedReportsService,
    private readonly clock: Clock,
  ) {}

  async exportBookXlsx(bookId: string): Promise<XlsxExportResult> {
    const curRows = await this.driver.all<{ code: string; minor_unit: number }>(
      'SELECT code, minor_unit FROM currencies',
    );
    const minorMap = new Map(curRows.map((c) => [c.code, c.minor_unit]));

    // 1. Accounts sheet
    const activeAccounts = await this.ledger.listActiveAccounts(bookId);
    const accountRows: CellValue[][] = [
      ['ID', 'Name (EN)', 'Name (AR)', 'Class', 'Type', 'Liquidity', 'Currency', 'Balance'],
    ];
    for (const a of activeAccounts) {
      const bal = await this.ledger.getAccountNativeBalanceMinor(bookId, a.id);
      const mu = minorMap.get(a.currencyCode) ?? 2;
      accountRows.push([
        a.id,
        a.nameEn,
        a.nameAr,
        a.accountClass,
        a.subType,
        a.liquidityClass,
        a.currencyCode,
        formatMinorToMajorString(bal, mu),
      ]);
    }

    // 2. Transactions sheet
    const txnRowsDb = await this.driver.all<{
      id: string;
      local_date: string;
      kind: string;
      status: string;
      primary_currency: string;
      total_amount_minor: number;
      note: string | null;
    }>(
      `SELECT id, local_date, kind, status, primary_currency, total_amount_minor, note
       FROM financial_transactions
       WHERE book_id = ?
       ORDER BY local_date DESC, created_at_utc DESC
       LIMIT 10000`,
      [bookId],
    );
    const txnRows: CellValue[][] = [
      ['ID', 'Date', 'Kind', 'Status', 'Currency', 'Amount', 'Note'],
    ];
    for (const t of txnRowsDb) {
      const mu = minorMap.get(t.primary_currency) ?? 2;
      txnRows.push([
        t.id,
        t.local_date,
        t.kind,
        t.status,
        t.primary_currency,
        formatMinorToMajorString(t.total_amount_minor, mu),
        t.note ?? '',
      ]);
    }

    // 3. Budgets sheet
    const budgetStatuses = await this.budgets.listBudgetStatuses(bookId);
    const budgetRows: CellValue[][] = [
      ['ID', 'Name', 'Period', 'Currency', 'Limit', 'Spent', 'Remaining', 'Percent %'],
    ];
    for (const b of budgetStatuses) {
      const mu = minorMap.get(b.budget.currencyCode) ?? 2;
      budgetRows.push([
        b.budget.id,
        b.budget.nameEn,
        `${b.budget.startDate}..${b.budget.endDate}`,
        b.budget.currencyCode,
        formatMinorToMajorString(b.budget.limitMinor, mu),
        formatMinorToMajorString(b.spentMinor, mu),
        formatMinorToMajorString(b.remainingMinor, mu),
        b.percentUsed,
      ]);
    }

    // 4. Shifts sheet
    const shiftRowsDb = await this.driver.all<{
      id: string;
      local_date: string;
      job_title: string;
      status: string;
      planned_duration_min: number;
      planned_unpaid_break_min: number;
      planned_paid_break_min: number;
      actual_duration_min: number | null;
      note: string | null;
    }>(
      `SELECT s.id, s.local_date, j.title_en AS job_title, s.status,
              s.planned_duration_min, s.planned_unpaid_break_min, s.planned_paid_break_min,
              s.actual_duration_min, s.note
       FROM shifts s
       JOIN jobs j ON j.id = s.job_id
       WHERE s.book_id = ?
       ORDER BY s.local_date DESC`,
      [bookId],
    );
    const shiftRows: CellValue[][] = [
      ['ID', 'Date', 'Job', 'Status', 'Total Min', 'Unpaid Break Min', 'Paid Break Min', 'Paid Min', 'Note'],
    ];
    for (const s of shiftRowsDb) {
      const total = s.actual_duration_min ?? s.planned_duration_min;
      const paid = Math.max(0, total - s.planned_unpaid_break_min);
      shiftRows.push([
        s.id,
        s.local_date,
        s.job_title,
        s.status,
        total,
        s.planned_unpaid_break_min,
        s.planned_paid_break_min,
        paid,
        s.note ?? '',
      ]);
    }

    // 5. Payroll sheet
    const payrollRowsDb = await this.driver.all<{
      id: string;
      job_title: string;
      start_date: string;
      end_date: string;
      status: string;
      currency_code: string;
      gross_minor: number;
      net_payable_minor: number;
    }>(
      `SELECT pp.id, j.title_en AS job_title, pp.start_date, pp.end_date, pp.status,
              pp.currency_code, pp.earned_gross_minor AS gross_minor,
              COALESCE(pp.finalized_net_minor, pp.earned_net_minor) AS net_payable_minor
       FROM pay_periods pp
       JOIN jobs j ON j.id = pp.job_id
       WHERE pp.book_id = ?
       ORDER BY pp.start_date DESC`,
      [bookId],
    );
    const payrollRows: CellValue[][] = [
      ['ID', 'Job', 'Start Date', 'End Date', 'Status', 'Currency', 'Gross', 'Net Payable'],
    ];
    for (const p of payrollRowsDb) {
      const mu = minorMap.get(p.currency_code) ?? 2;
      payrollRows.push([
        p.id,
        p.job_title,
        p.start_date,
        p.end_date,
        p.status,
        p.currency_code,
        formatMinorToMajorString(p.gross_minor, mu),
        formatMinorToMajorString(p.net_payable_minor, mu),
      ]);
    }

    const sheets = [
      { name: 'Accounts', rows: accountRows },
      { name: 'Transactions', rows: txnRows },
      { name: 'Budgets', rows: budgetRows },
      { name: 'Shifts', rows: shiftRows },
      { name: 'Payroll', rows: payrollRows },
    ] as const;

    const bytes = buildMultiSheetXlsxBytes(sheets);
    const stamp = this.clock.nowIso().slice(0, 10);
    return {
      bytes,
      fileName: `shiftwallet_${bookId}_${stamp}.xlsx`,
      sheetNames: sheets.map((s) => s.name),
      rowCounts: {
        Accounts: accountRows.length - 1,
        Transactions: txnRows.length - 1,
        Budgets: budgetRows.length - 1,
        Shifts: shiftRows.length - 1,
        Payroll: payrollRows.length - 1,
      },
      exportedAtUtc: this.clock.nowIso(),
    };
  }

  async exportMonthlyStatementPdf(params: {
    readonly bookId: string;
    readonly startDate: string;
    readonly endDate: string;
    readonly locale?: AppLocale;
  }): Promise<PdfStatementResult> {
    const locale = params.locale ?? 'ar';
    const balances = await this.ledger.getBookBalancesSummary(params.bookId);
    const analytics = await this.reports.getMonthlySpendingAnalytics(
      params.bookId,
      params.startDate,
      params.endDate,
    );
    const txns = await this.ledger.queryLedgerRegister(params.bookId, {
      fromDate: params.startDate,
      toDate: params.endDate,
      limit: 500,
    });
    const cur = balances.bookCurrency;
    const mu = getDefaultCurrencyMinorUnit(cur);

    const fmt = (minor: number) => `${formatMinorToMajorString(minor, mu)} ${cur}`;

    // Build printable PDF lines
    const pdfLines: string[] = [
      `Period: ${params.startDate} to ${params.endDate} | Currency: ${cur}`,
      `Available Liquid: ${fmt(balances.availableLiquidMinor)} | Net Worth: ${fmt(balances.netWorthMinor)}`,
      `Period Income: ${fmt(analytics.grossIncomeMinor)} | Expense: ${fmt(analytics.grossExpenseMinor)} | Net: ${fmt(analytics.netFlowMinor)}`,
      '--------------------------------------------------------------------',
      'TOP SPENDING CATEGORIES:',
      ...analytics.expenseByParentCategory.slice(0, 12).map(
        (c) => `  - ${c.nameEn}: ${fmt(c.amountMinor)} (${(c.sharePercent ?? 0).toFixed(1)}%)`,
      ),
      '--------------------------------------------------------------------',
      `TRANSACTIONS (${txns.items.length}):`,
      ...txns.items.slice(0, 200).map(
        (t) =>
          `  ${t.localDate} | ${t.kind.padEnd(8)} | ${formatMinorToMajorString(t.totalAmountMinor, mu)} ${t.primaryCurrency} | ${t.categoryNameEn ?? '-'} | ${t.note ?? ''}`,
      ),
    ];

    const pdf = buildSimplePdfBytes(`ShiftWallet Statement ${params.startDate}..${params.endDate}`, pdfLines);

    // Build rich RTL Arabic / LTR English HTML statement
    const dir = locale === 'ar' ? 'rtl' : 'ltr';
    const title =
      locale === 'ar'
        ? `كشف حساب ShiftWallet (${params.startDate} إلى ${params.endDate})`
        : `ShiftWallet Financial Statement (${params.startDate} to ${params.endDate})`;

    const catHtmlRows = analytics.expenseByParentCategory
      .map(
        (c) =>
          `<tr><td>${escapeHtml(locale === 'ar' ? c.nameAr : c.nameEn)}</td><td dir="ltr">${escapeHtml(fmt(c.amountMinor))}</td><td>${(c.sharePercent ?? 0).toFixed(1)}%</td></tr>`,
      )
      .join('');

    const txnHtmlRows = txns.items
      .map(
        (t) =>
          `<tr><td dir="ltr">${escapeHtml(t.localDate)}</td><td>${escapeHtml(t.kind)}</td><td>${escapeHtml((locale === 'ar' ? t.categoryNameAr : t.categoryNameEn) ?? '-')}</td><td dir="ltr">${escapeHtml(formatMinorToMajorString(t.totalAmountMinor, mu))} ${escapeHtml(t.primaryCurrency)}</td><td>${escapeHtml(t.note ?? '')}</td></tr>`,
      )
      .join('');

    const html = `<!DOCTYPE html>
<html lang="${locale}" dir="${dir}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; padding: 24px; color: #111827; max-width: 900px; margin: auto; }
  h1 { color: #0F766E; border-bottom: 2px solid #0F766E; padding-bottom: 8px; }
  .kpi-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 16px 0; }
  .kpi { border: 1px solid #E5E7EB; border-radius: 10px; padding: 12px; background: #F9FAFB; }
  .kpi-label { font-size: 12px; color: #6B7280; }
  .kpi-val { font-size: 18px; font-weight: 700; margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
  th, td { border: 1px solid #E5E7EB; padding: 8px; text-align: start; }
  th { background: #F3F4F6; }
</style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <div class="kpi-grid">
    <div class="kpi"><div class="kpi-label">${locale === 'ar' ? 'السيولة المتاحة' : 'Available Liquid'}</div><div class="kpi-val" dir="ltr">${escapeHtml(fmt(balances.availableLiquidMinor))}</div></div>
    <div class="kpi"><div class="kpi-label">${locale === 'ar' ? 'دخل الفترة' : 'Period Income'}</div><div class="kpi-val" dir="ltr">${escapeHtml(fmt(analytics.grossIncomeMinor))}</div></div>
    <div class="kpi"><div class="kpi-label">${locale === 'ar' ? 'مصروف الفترة' : 'Period Expense'}</div><div class="kpi-val" dir="ltr">${escapeHtml(fmt(analytics.grossExpenseMinor))}</div></div>
  </div>
  <h2>${locale === 'ar' ? 'توزيع المصاريف حسب التصنيف' : 'Spending by Category'}</h2>
  <table><thead><tr><th>${locale === 'ar' ? 'التصنيف' : 'Category'}</th><th>${locale === 'ar' ? 'المبلغ' : 'Amount'}</th><th>${locale === 'ar' ? 'النسبة' : 'Share'}</th></tr></thead><tbody>${catHtmlRows}</tbody></table>
  <h2>${locale === 'ar' ? 'سجل المعاملات' : 'Transactions'} (${txns.items.length})</h2>
  <table><thead><tr><th>${locale === 'ar' ? 'التاريخ' : 'Date'}</th><th>${locale === 'ar' ? 'النوع' : 'Kind'}</th><th>${locale === 'ar' ? 'التصنيف' : 'Category'}</th><th>${locale === 'ar' ? 'المبلغ' : 'Amount'}</th><th>${locale === 'ar' ? 'ملاحظة' : 'Note'}</th></tr></thead><tbody>${txnHtmlRows}</tbody></table>
</body>
</html>`;

    return {
      pdfBytes: pdf.bytes,
      html,
      pdfFileName: `shiftwallet_statement_${params.startDate}_${params.endDate}.pdf`,
      htmlFileName: `shiftwallet_statement_${params.startDate}_${params.endDate}.html`,
      pageCount: pdf.pageCount,
      exportedAtUtc: this.clock.nowIso(),
    };
  }
}
