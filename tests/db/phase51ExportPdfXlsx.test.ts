import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';

import { renderStatementPdf } from '../../src/services/phase5/pdf/statementPdfRenderer';
import {
  buildStyledXlsxWorkbook,
  sanitizeSpreadsheetText,
  xlsxCurrencyCell,
  xlsxDateCell,
  xlsxPercentCell,
  xlsxWrapTextCell,
} from '../../src/services/phase5/xlsxBuilder';

describe('Phase 5.1 PDF & Excel Engines (E01–E09, E15)', () => {
  const scratchDir = path.join(os.tmpdir(), 'shiftwallet-p51-export-test');

  beforeAll(() => {
    fs.mkdirSync(scratchDir, { recursive: true });
  });

  afterAll(() => {
    fs.rmSync(scratchDir, { recursive: true, force: true });
  });

  it('E06–E09: renders searchable Arabic + mixed Latin/Numeric A4 PDF with Noto Sans Arabic', () => {
    const res = renderStatementPdf({
      bookName: 'الدفتر الشخصي — Personal',
      bookCurrency: 'EGP',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      balancesAsOfDate: '2026-12-31',
      isHistoricalBalanceSnapshot: true,
      generatedAtIso: '2026-12-30T10:00:00.000Z',
      language: 'ar',
      includeCharts: true,
      includeBudgets: true,
      includeWork: true,
      includeTransactions: true,
      hideBalances: false,
      hideSalaries: false,
      hidePrivateNotes: false,
      kpis: {
        incomeMinor: 900000,
        expenseMinor: 3000,
        netFlowMinor: 897000,
        availableLiquidMinor: 901000,
        netWorthMinor: 901000,
        receivablesMinor: 50000,
        liabilitiesMinor: 0,
        allocatedSavingsMinor: 100000,
        prevIncomeMinor: 600000,
        prevExpenseMinor: 4500,
      },
      foreignBalances: [{ currencyCode: 'KWD', totalMinor: 10500 }],
      categories: [
        {
          nameEn: 'Food & Drinks',
          nameAr: 'طعام ومشروبات',
          amountMinor: 2000,
          sharePercent: 66.7,
          children: [{ nameEn: 'Coffee', nameAr: 'قهوة ومشروبات', amountMinor: 1200 }],
        },
        { nameEn: 'Uncategorized', nameAr: 'غير مصنف', amountMinor: 1000, sharePercent: 33.3 },
      ],
      budgets: [
        {
          name: 'ميزانية الطعام',
          period: '2026-12-01..2026-12-31',
          currencyCode: 'EGP',
          limitMinor: 150000,
          spentMinor: 2000,
          remainingMinor: 148000,
          percentUsed: 1.3,
        },
      ],
      workJobs: [
        {
          jobTitle: 'كاشير (فرع المعادي)',
          currencyCode: 'EGP',
          shiftCount: 22,
          paidHours: 264,
          overtimeHours: 4.5,
          earnedNetMinor: 906667,
          receivedCashMinor: 900000,
          outstandingMinor: 6667,
          workCostMinor: 45000,
          netProfitMinor: 861667,
        },
      ],
      transactions: [
        {
          id: 'txn_1',
          localDate: '2026-12-29',
          kind: 'PAY_RECEIPT',
          status: 'POSTED',
          accountSummary: 'نقدي (Cash)',
          categoryEn: 'Salary',
          categoryAr: 'راتب',
          currencyCode: 'EGP',
          amountMinor: 900000,
          tags: ['راتب'],
          note: 'SALARY: كاشير — دفعة ديسمبر كاملة',
          splitSummary: null,
        },
        {
          id: 'txn_2',
          localDate: '2026-12-29',
          kind: 'TRANSFER',
          status: 'POSTED',
          accountSummary: 'نقدي → بنك أهلي',
          categoryEn: null,
          categoryAr: null,
          currencyCode: 'EGP',
          amountMinor: 1000,
          tags: [],
          note: 'تحويل بين الحسابات',
          splitSummary: null,
        },
        {
          id: 'txn_3',
          localDate: '2026-12-29',
          kind: 'EXPENSE',
          status: 'POSTED',
          accountSummary: 'نقدي (Cash)',
          categoryEn: 'Food & Drinks',
          categoryAr: 'طعام ومشروبات',
          currencyCode: 'EGP',
          amountMinor: 2000,
          tags: ['عمل', 'مواصلات'],
          note: 'مصروف مقسّم مع ملاحظة طويلة جدًا لاختبار التفاف النص التلقائي داخل الجدول دون قص أو تداخل بين الأعمدة في التقرير المالي',
          splitSummary: 'تقسيم: طعام 12.00 + مشروبات 8.00',
        },
      ],
    });

    expect(res.pageCount).toBeGreaterThanOrEqual(1);
    const pdfPath = path.join(scratchDir, 'statement_ar.pdf');
    fs.writeFileSync(pdfPath, res.bytes);
    if (process.env.SHIFTWALLET_VERIFY_OUT_DIR) {
      fs.mkdirSync(process.env.SHIFTWALLET_VERIFY_OUT_DIR, { recursive: true });
      fs.writeFileSync(path.join(process.env.SHIFTWALLET_VERIFY_OUT_DIR, 'statement_ar.pdf'), res.bytes);
    }

    // Independent verification via pypdf if available in test environment
    const out = execFileSync(
      'python3',
      [
        '-c',
        `
try:
  from pypdf import PdfReader
except ImportError:
  print("PYPDF_SKIPPED")
  raise SystemExit(0)
r = PdfReader(${JSON.stringify(pdfPath)})
txt = "\\n".join(p.extract_text() or "" for p in r.pages)
print("PAGES:", len(r.pages))
print(txt)
        `,
      ],
      { encoding: 'utf8' },
    );

    if (!out.includes('PYPDF_SKIPPED')) {
      expect(out).toContain('PAGES: 1');
      expect(out).toContain('SALARY');
      expect(out).toContain('9,000.00 EGP');
      // Verify Arabic Unicode letters extracted intact (no stripped Helvetica blanks!)
      expect(/[\u0621-\u064A]{3,}/.test(out)).toBe(true);
    }
  });

  it('E01–E05, E15: generates styled numeric Excel opening cleanly in openpyxl with zero warnings and neutralized formulas', () => {
    const bytes = buildStyledXlsxWorkbook([
      {
        name: 'Accounts',
        rtl: true,
        rows: [
          ['ID', 'Name', 'Currency', 'Balance', 'As Of Date', 'Share'],
          ['a1', 'نقدي (Cash)', 'EGP', xlsxCurrencyCell(900000, 2, 'income'), xlsxDateCell('2026-12-31'), xlsxPercentCell(0.667)],
          ['a2', 'محفظة دينار', 'KWD', xlsxCurrencyCell(10500, 3), xlsxDateCell('2026-12-31'), xlsxPercentCell(0.333)],
          ['a3', 'حساب ين', 'JPY', xlsxCurrencyCell(5000, 0), xlsxDateCell('2026-12-31'), xlsxPercentCell(0)],
          ['a4', '=SUM(A1:A2)', 'USD', xlsxCurrencyCell(25050, 2, 'expense'), xlsxDateCell('2026-12-31'), xlsxWrapTextCell('+CMD|calc')],
        ],
      },
    ]);

    expect(sanitizeSpreadsheetText('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(sanitizeSpreadsheetText('+1+1')).toBe("'+1+1");
    expect(sanitizeSpreadsheetText('@HYPERLINK("x")')).toBe("'@HYPERLINK(\"x\")");
    expect(sanitizeSpreadsheetText('مصروف مقسّم')).toBe('مصروف مقسّم');

    const xlsxPath = path.join(scratchDir, 'styled_test.xlsx');
    fs.writeFileSync(xlsxPath, bytes);
    if (process.env.SHIFTWALLET_VERIFY_OUT_DIR) {
      fs.mkdirSync(process.env.SHIFTWALLET_VERIFY_OUT_DIR, { recursive: true });
      fs.writeFileSync(path.join(process.env.SHIFTWALLET_VERIFY_OUT_DIR, 'styled_test.xlsx'), bytes);
    }

    const out = execFileSync(
      'python3',
      [
        '-c',
        `
try:
  import openpyxl
except ImportError:
  print("OPENPYXL_SKIPPED")
  raise SystemExit(0)
import warnings, datetime
with warnings.catch_warnings(record=True) as w:
    warnings.simplefilter("always")
    wb = openpyxl.load_workbook(${JSON.stringify(xlsxPath)})
    assert len(w) == 0, f"Unexpected openpyxl warnings: {[str(x.message) for x in w]}"
ws = wb["Accounts"]
assert ws.views.sheetView[0].rightToLeft is True
assert ws.freeze_panes == "A2"
assert ws.auto_filter.ref == "A1:F5"
assert ws["B2"].value == "نقدي (Cash)"
assert isinstance(ws["D2"].value, (int, float)) and abs(ws["D2"].value - 9000.0) < 1e-6
assert isinstance(ws["D3"].value, (int, float)) and abs(ws["D3"].value - 10.5) < 1e-6
assert isinstance(ws["D4"].value, (int, float)) and ws["D4"].value == 5000
assert isinstance(ws["E2"].value, (datetime.datetime, datetime.date))
assert ws["E2"].value.strftime("%Y-%m-%d") == "2026-12-31"
assert ws["B5"].value == "'=SUM(A1:A2)"
assert ws["F5"].value == "'+CMD|calc"
print("OPENPYXL_OK", round(sum(ws[f"D{r}"].value for r in range(2, 5)), 3))
        `,
      ],
      { encoding: 'utf8' },
    );
    if (!out.includes('OPENPYXL_SKIPPED')) {
      expect(out).toContain('OPENPYXL_OK 14010.5');
    }
  });
});
