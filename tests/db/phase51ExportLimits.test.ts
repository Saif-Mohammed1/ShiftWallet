import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';

import { FixedClock } from '../../src/core/domain/clock';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../src/data/db/migrator';
import { MIGRATIONS } from '../../src/data/migrations';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { BudgetService } from '../../src/services/budgetService';
import { LedgerService } from '../../src/services/ledgerService';
import { GameyaService } from '../../src/services/phase4/gameyaService';
import { IntegratedReportsService } from '../../src/services/phase4/integratedReportsService';
import { ObligationsAndGoalsService } from '../../src/services/phase4/obligationsAndGoalsService';
import { honestDeniedNotificationPort, ReminderService } from '../../src/services/phase4/reminderService';
import { ScheduleService } from '../../src/services/phase4/scheduleService';
import { WorkExpenseService } from '../../src/services/phase4/workExpenseService';
import { BookService } from '../../src/services/phase5/bookService';
import { renderStatementPdf } from '../../src/services/phase5/pdf/statementPdfRenderer';
import { RichExportService, uniqueBookSheetPrefix } from '../../src/services/phase5/richExportService';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';

/**
 * Phase 5.1 export audit fixes D-08 / D-09 / D-10 (synthetic data only):
 * - D-08: no silent truncation (XLSX 25,000 cap, PDF 500 cap, PDF categories 14 /
 *   children 4 / budgets 20) — exports are complete with shown/total accounting.
 * - D-09: period filter applies to overtime/payroll/leaves/notes/budgets/people/
 *   obligations, with each section's scope stated in the file and the result.
 * - D-10: all-books CSV/JSON/XLSX cannot lose a book to a sheet-name collision.
 */
describe('Phase 5.1 Export Limits, Period Scopes & All-Books Collisions (D-08/D-09/D-10)', () => {
  let dir: string;
  let clock: FixedClock;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sw-p51-export-limits-'));
    clock = new FixedClock('2026-12-15T10:00:00.000Z');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  async function createHarness() {
    const driver = new BetterSqlite3Driver({ path: join(dir, 'export-limits.db') });
    const ids = new SequentialIdGenerator('p51x');
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, 'SYNTHETIC', () => clock.nowIso(), 'export-limits-suite');

    const ledger = new LedgerService(driver, clock, ids);
    const budgets = new BudgetService(driver, clock, ids);
    const workCore = new WorkCoreService(driver, clock, ids);
    const payroll = new PayrollService(driver, workCore, ledger, clock, ids);
    const schedules = new ScheduleService(driver, ledger, clock, ids);
    const gameya = new GameyaService(driver, ledger, clock, ids);
    const obligations = new ObligationsAndGoalsService(driver, ledger, clock, ids);
    const workExpenses = new WorkExpenseService(driver, workCore, payroll, clock, ids);
    const reminders = new ReminderService(driver, honestDeniedNotificationPort, clock, ids);
    const reports = new IntegratedReportsService(
      driver,
      ledger,
      workCore,
      payroll,
      workExpenses,
      schedules,
      gameya,
      obligations,
      reminders,
    );
    const books = new BookService(driver, clock, ids);
    const richExporter = new RichExportService(driver, ledger, budgets, reports, clock);

    const defaultBook = await ledger.bootstrapBook();
    await ledger.applyMoneyManagerSeedPack(defaultBook.id, 'EGP', { includeStarterAccounts: false });
    return { driver, ledger, budgets, workCore, books, richExporter, defaultBook };
  }

  /** Bulk-insert synthetic POSTED transactions (no postings needed for export rows). */
  async function seedTransactions(
    driver: BetterSqlite3Driver,
    bookId: string,
    count: number,
    localDate: string,
    idPrefix: string,
  ): Promise<void> {
    await driver.transaction(async (tx) => {
      for (let i = 0; i < count; i += 1) {
        await tx.run(
          `INSERT INTO financial_transactions
             (id, book_id, kind, status, local_date, occurred_at_utc, timezone,
              primary_currency, total_amount_minor, note, created_at_utc)
           VALUES (?, ?, 'EXPENSE', 'POSTED', ?, ?, 'Africa/Cairo', 'EGP', 100, ?, ?)`,
          [
            `${idPrefix}_${i}`,
            bookId,
            localDate,
            `${localDate}T10:00:00.000Z`,
            `synthetic ${idPrefix} ${i}`,
            `${localDate}T10:00:00.000Z`,
          ],
        );
      }
    });
  }

  it('D-08: XLSX transactions export is complete beyond the old 25,000 cap, with shown/total accounting', async () => {
    const h = await createHarness();
    try {
      await seedTransactions(h.driver, h.defaultBook.id, 25_005, '2026-12-10', 'bulk');
      const res = await h.richExporter.exportUnified({
        format: 'XLSX',
        bookId: h.defaultBook.id,
        sections: ['summary', 'transactions'],
        language: 'en',
      });
      expect(res.rowCounts.Transactions).toBe(25_005);
      expect(res.warnings).toEqual([]);
      const entry = res.completeness.find((c) => c.section === 'transactions');
      expect(entry).toMatchObject({ shown: 25_005, total: 25_005, truncated: false });
      expect(res.sectionScopes.transactions).toContain('no row cap');
    } finally {
      await h.driver.close();
    }
  }, 120_000);

  it('D-08: PDF/HTML statement pages past the old 500 cap and reports shown/total for transactions and budgets', async () => {
    const h = await createHarness();
    try {
      await seedTransactions(h.driver, h.defaultBook.id, 1_205, '2026-12-10', 'pdfbulk');
      for (let i = 0; i < 25; i += 1) {
        await h.budgets.createBudget({
          bookId: h.defaultBook.id,
          nameEn: `Budget ${i}`,
          nameAr: `ميزانية ${i}`,
          periodKind: 'MONTHLY',
          startDate: '2026-12-01',
          endDate: '2026-12-31',
          limitMinor: 100_000,
          currencyCode: 'EGP',
        });
      }
      for (let i = 0; i < 3; i += 1) {
        await h.budgets.createBudget({
          bookId: h.defaultBook.id,
          nameEn: `Old Budget ${i}`,
          nameAr: `ميزانية قديمة ${i}`,
          periodKind: 'MONTHLY',
          startDate: '2025-01-01',
          endDate: '2025-01-31',
          limitMinor: 100_000,
          currencyCode: 'EGP',
        });
      }
      const pdf = await h.richExporter.exportMonthlyStatementPdf({
        bookId: h.defaultBook.id,
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        locale: 'en',
      });
      expect(pdf.transactionsShown).toBe(1_205);
      expect(pdf.transactionsTotal).toBe(1_205);
      expect(pdf.budgetsShown).toBe(25); // > old PDF cap of 20, period-overlapping only
      expect(pdf.budgetsTotal).toBe(28);
      expect(pdf.warnings).toEqual([]);
      expect(pdf.html).toContain('(1205/1205)');
      expect(pdf.html).toContain('Budgets overlapping period: 25 of 28');
      expect(pdf.pageCount).toBeGreaterThan(1);
    } finally {
      await h.driver.close();
    }
  }, 120_000);

  it('D-08: PDF renderer renders all categories/children/budgets and warns explicitly if transactions are truncated', () => {
    const base = {
      bookName: 'Synthetic',
      bookCurrency: 'EGP',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      balancesAsOfDate: '2026-12-31',
      isHistoricalBalanceSnapshot: true,
      generatedAtIso: '2026-12-30T10:00:00.000Z',
      language: 'en' as const,
      includeCharts: true,
      includeBudgets: true,
      includeWork: false,
      includeTransactions: true,
      hideBalances: false,
      hideSalaries: false,
      hidePrivateNotes: false,
      kpis: {
        incomeMinor: 0,
        expenseMinor: 200_000,
        netFlowMinor: -200_000,
        availableLiquidMinor: 0,
        netWorthMinor: 0,
        receivablesMinor: 0,
        liabilitiesMinor: 0,
        allocatedSavingsMinor: 0,
      },
      foreignBalances: [],
      workJobs: [],
    };
    const categories = Array.from({ length: 20 }, (_, i) => ({
      nameEn: `Category ${i}`,
      nameAr: `تصنيف ${i}`,
      amountMinor: 10_000 - i * 100,
      sharePercent: 5,
      children: Array.from({ length: 6 }, (_, j) => ({
        nameEn: `Child ${i}-${j}`,
        nameAr: `فرعي ${i}-${j}`,
        amountMinor: 1_000,
      })),
    }));
    const budgets = Array.from({ length: 25 }, (_, i) => ({
      name: `Budget ${i}`,
      period: '2026-12-01..2026-12-31',
      currencyCode: 'EGP',
      limitMinor: 100_000,
      spentMinor: 1_000,
      remainingMinor: 99_000,
      percentUsed: 1,
    }));
    const full = renderStatementPdf({ ...base, categories, budgets, transactions: [] });
    expect(full.warnings).toEqual([]);
    expect(full.pageCount).toBeGreaterThan(1); // 20 cats × 6 children + 25 budgets paginate

    const truncated = renderStatementPdf({
      ...base,
      categories: [],
      budgets: [],
      transactions: [
        {
          id: 't1',
          localDate: '2026-12-10',
          kind: 'EXPENSE',
          status: 'POSTED',
          accountSummary: 'Cash',
          categoryEn: 'Food',
          categoryAr: 'طعام',
          currencyCode: 'EGP',
          amountMinor: 100,
          tags: [],
          note: null,
          splitSummary: null,
        },
      ],
      transactionsTotalCount: 10,
    });
    expect(truncated.warnings).toEqual([
      'Transactions truncated: showing 1 of 10 matching transactions.',
    ]);
  });

  it('D-09: period filter applies to overtime/payroll/leaves/notes/budgets/people/obligations', async () => {
    const h = await createHarness();
    try {
      const bookId = h.defaultBook.id;
      const cash = await h.ledger.createAccount({
        bookId,
        accountClass: 'ASSET',
        subType: 'CASH',
        liquidityClass: 'LIQUID',
        currencyCode: 'EGP',
        nameEn: 'Cash',
        nameAr: 'نقدي',
      });
      const { job } = await h.workCore.createJob({
        bookId,
        titleEn: 'Synthetic Job',
        titleAr: 'وظيفة اصطناعية',
        employerName: 'Synthetic Co',
        initialRate: {
          effectiveFrom: '2025-01-01',
          wageMode: 'HOURLY',
          baseRateMinor: 5_000,
          monthlySalaryMinor: 900_000,
          dailyStandardMin: 480,
        },
      });
      const now = '2026-12-15T10:00:00.000Z';
      // Overtime: one in Dec 2026, one in Jan 2025, one cancelled in Dec 2026.
      for (const [id, date, status] of [
        ['ot_in', '2026-12-05', 'ACTUAL'],
        ['ot_out', '2025-01-05', 'ACTUAL'],
        ['ot_cancelled', '2026-12-06', 'CANCELLED'],
      ] as const) {
        await h.driver.run(
          `INSERT INTO overtime_entries
             (id, book_id, job_id, local_date, duration_min, status, rate_mode, multiplier_bps, created_at_utc, updated_at_utc)
           VALUES (?, ?, ?, ?, 120, ?, 'MULTIPLIER', 15000, ?, ?)`,
          [id, bookId, job.id, date, status, now, now],
        );
      }
      // Pay periods: overlapping Dec 2026 vs Jan 2025.
      for (const [id, start, end] of [
        ['pp_in', '2026-12-01', '2026-12-31'],
        ['pp_out', '2025-01-01', '2025-01-31'],
      ] as const) {
        await h.driver.run(
          `INSERT INTO pay_periods
             (id, book_id, job_id, period_kind, start_date, end_date, currency_code, status, created_at_utc, updated_at_utc)
           VALUES (?, ?, ?, 'MONTHLY', ?, ?, 'EGP', 'OPEN', ?, ?)`,
          [id, bookId, job.id, start, end, now, now],
        );
      }
      // Leaves + day notes in/out of period.
      const leaveTypes = await h.workCore.listLeaveTypes(job.id);
      const leaveType = leaveTypes[0]!;
      await h.workCore.recordLeaveEvent({
        bookId,
        jobId: job.id,
        leaveTypeId: leaveType.id,
        localDate: '2026-12-07',
        minutes: 480,
      });
      await h.workCore.recordLeaveEvent({
        bookId,
        jobId: job.id,
        leaveTypeId: leaveType.id,
        localDate: '2025-01-07',
        minutes: 480,
      });
      for (const [id, date, note] of [
        ['note_in', '2026-12-08', 'IN_PERIOD_NOTE'],
        ['note_out', '2025-01-08', 'OUT_OF_PERIOD_NOTE'],
      ] as const) {
        await h.driver.run(
          `INSERT INTO work_day_notes (id, book_id, job_id, local_date, note, created_at_utc, updated_at_utc)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [id, bookId, job.id, date, note, now, now],
        );
      }
      // Budgets in/out.
      await h.budgets.createBudget({
        bookId, nameEn: 'Budget In', nameAr: 'داخل', periodKind: 'MONTHLY',
        startDate: '2026-12-01', endDate: '2026-12-31', limitMinor: 100_000, currencyCode: 'EGP',
      });
      await h.budgets.createBudget({
        bookId, nameEn: 'Budget Out', nameAr: 'خارج', periodKind: 'MONTHLY',
        startDate: '2025-01-01', endDate: '2025-01-31', limitMinor: 100_000, currencyCode: 'EGP',
      });
      // People: active in period (payee), active only out of period, never active.
      for (const [id, name] of [
        ['person_in', 'Person In'],
        ['person_out', 'Person Out'],
        ['person_never', 'Person Never'],
      ] as const) {
        await h.driver.run(
          `INSERT INTO people (id, book_id, name, normalized_name, created_at_utc)
           VALUES (?, ?, ?, ?, ?)`,
          [id, bookId, name, name.toLowerCase(), now],
        );
      }
      for (const [id, date, payee] of [
        ['txn_person_in', '2026-12-09', 'person_in'],
        ['txn_person_out', '2025-01-09', 'person_out'],
      ] as const) {
        await h.driver.run(
          `INSERT INTO financial_transactions
             (id, book_id, kind, status, local_date, occurred_at_utc, timezone,
              primary_currency, total_amount_minor, payee_id, created_at_utc)
           VALUES (?, ?, 'EXPENSE', 'POSTED', ?, ?, 'Africa/Cairo', 'EGP', 100, ?, ?)`,
          [id, bookId, date, `${date}T10:00:00.000Z`, payee, now],
        );
      }
      // Obligations: gameya overlapping vs finished long ago; installment active-old
      // vs paid-off-old vs future; goal active-old vs archived-old.
      for (const [id, name, start, payout, status] of [
        ['gameya_in', 'Gameya In', '2026-11-01', '2027-05-01', 'ACTIVE'],
        ['gameya_out', 'Gameya Out', '2024-01-01', '2024-12-01', 'COMPLETED'],
      ] as const) {
        await h.driver.run(
          `INSERT INTO savings_circles
             (id, book_id, name_en, name_ar, currency_code, installment_minor, total_installments,
              my_turn_index, frequency, start_date, payout_expected_date,
              receivable_account_id, liability_account_id, status, created_at_utc)
           VALUES (?, ?, ?, ?, 'EGP', 10000, 10, 1, 'MONTHLY', ?, ?, ?, ?, ?, ?)`,
          [id, bookId, name, name, start, payout, cash.id, cash.id, status, now],
        );
      }
      for (const [id, name, start, status] of [
        ['inst_active_old', 'Installment Active Old', '2026-06-01', 'ACTIVE'],
        ['inst_paid_old', 'Installment Paid Old', '2024-01-01', 'PAID_OFF'],
        ['inst_future', 'Installment Future', '2027-06-01', 'ACTIVE'],
      ] as const) {
        await h.driver.run(
          `INSERT INTO installment_plans
             (id, book_id, name_en, name_ar, currency_code, principal_minor, total_installments,
              installment_minor, start_date, liability_account_id, status, created_at_utc)
           VALUES (?, ?, ?, ?, 'EGP', 100000, 10, 10000, ?, ?, ?, ?)`,
          [id, bookId, name, name, start, cash.id, status, now],
        );
      }
      for (const [id, name, status, created] of [
        ['goal_active_old', 'Goal Active Old', 'ACTIVE', '2026-01-01T10:00:00.000Z'],
        ['goal_archived_old', 'Goal Archived Old', 'ARCHIVED', '2024-01-01T10:00:00.000Z'],
      ] as const) {
        await h.driver.run(
          `INSERT INTO savings_goals
             (id, book_id, name_en, name_ar, currency_code, target_minor,
              savings_account_id, status, created_at_utc)
           VALUES (?, ?, ?, ?, 'EGP', 500000, ?, ?, ?)`,
          [id, bookId, name, name, cash.id, status, created],
        );
      }

      const res = await h.richExporter.exportUnified({
        format: 'JSON',
        bookId,
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        language: 'en',
      });
      const payload = JSON.parse(strFromU8(res.bytes)) as {
        sheets: Record<string, Record<string, unknown>[]>;
        sectionScopes: Record<string, string>;
        completeness: { section: string; shown: number; total: number; filteredOutByPeriod?: number }[];
        warnings: string[];
      };
      const idsOf = (sheet: string) =>
        (payload.sheets[sheet] ?? []).map((r) => String(r.ID ?? r['Transaction ID'] ?? ''));
      expect(idsOf('Overtime & Premiums')).toEqual(['ot_in']);
      expect(idsOf('Payroll')).toEqual(['pp_in']);
      expect(idsOf('Budgets')).toHaveLength(1);
      expect(payload.sheets.Budgets![0]!.Name).toBe('Budget In');
      expect(idsOf('People & Debts')).toEqual(['person_in']);
      const obligationIds = idsOf('Obligations & Goals').sort();
      expect(obligationIds).toEqual(['gameya_in', 'goal_active_old', 'inst_active_old']);
      const leaveNotes = JSON.stringify(payload.sheets['Leaves & Notes']);
      expect(leaveNotes).toContain('IN_PERIOD_NOTE');
      expect(leaveNotes).not.toContain('OUT_OF_PERIOD_NOTE');
      expect(payload.sheets['Leaves & Notes']).toHaveLength(2); // 1 leave + 1 note
      // Scopes + counters are inside the file and in the result.
      expect(payload.sectionScopes.payroll).toContain('overlapping 2026-12-01..2026-12-31');
      expect(payload.sectionScopes.people).toContain('transaction activity');
      expect(res.sectionScopes.overtime).toContain('2026-12-01..2026-12-31');
      const peopleEntry = payload.completeness.find((c) => c.section === 'people');
      expect(peopleEntry).toMatchObject({ shown: 1, total: 3, filteredOutByPeriod: 2 });
      expect(payload.warnings).toEqual([]);
    } finally {
      await h.driver.close();
    }
  }, 60_000);

  it('D-10: all-books export keeps near-identical book names separated in XLSX, CSV zip and JSON', async () => {
    const h = await createHarness();
    try {
      // Same first 10+ slug characters — the old prefix collided for these two.
      const alpha = await h.books.createBook({ name: 'Personal Budget 2026 Alpha' });
      const beta = await h.books.createBook({ name: 'Personal Budget 2026 Beta' });
      expect(uniqueBookSheetPrefix(1, alpha.name)).not.toBe(uniqueBookSheetPrefix(2, beta.name));
      for (const [book, marker] of [
        [alpha, 'ALPHA_MARKER'],
        [beta, 'BETA_MARKER'],
      ] as const) {
        const acct = await h.ledger.createAccount({
          bookId: book.id,
          accountClass: 'ASSET',
          subType: 'CASH',
          liquidityClass: 'LIQUID',
          currencyCode: 'EGP',
          nameEn: `${marker} Cash`,
          nameAr: 'نقدي',
        });
        await h.ledger.postExpense({
          bookId: book.id,
          currencyCode: 'EGP',
          totalAmountMinor: 1_000,
          fundingSources: [{ accountId: acct.id, amountMinor: 1_000 }],
          localDate: '2026-12-10',
          note: marker,
        });
      }

      const sections = ['summary', 'transactions'] as const;
      const xlsx = await h.richExporter.exportUnified({
        format: 'XLSX', bookId: alpha.id, allBooks: true, sections, language: 'en',
      });
      expect(new Set(xlsx.sheetNames).size).toBe(xlsx.sheetNames!.length);
      expect(xlsx.sheetNames!.every((n) => n.length <= 31)).toBe(true);
      const txnSheets = xlsx.sheetNames!.filter((n) => n.endsWith('_Transactions'));
      expect(txnSheets).toHaveLength(3); // default + alpha + beta, none overwritten

      const json = await h.richExporter.exportUnified({
        format: 'JSON', bookId: alpha.id, allBooks: true, sections, language: 'en',
      });
      const payload = JSON.parse(strFromU8(json.bytes)) as {
        sheets: Record<string, Record<string, unknown>[]>;
      };
      const jsonTxnKeys = Object.keys(payload.sheets).filter((k) => k.endsWith('_Transactions'));
      expect(jsonTxnKeys).toHaveLength(3);
      const jsonText = strFromU8(json.bytes);
      expect(jsonText).toContain('ALPHA_MARKER');
      expect(jsonText).toContain('BETA_MARKER');

      const csv = await h.richExporter.exportUnified({
        format: 'CSV', bookId: alpha.id, allBooks: true, sections, language: 'en',
      });
      const files = unzipSync(csv.bytes);
      const fileNames = Object.keys(files);
      expect(fileNames).toContain('_export_scope.csv');
      const txnFiles = fileNames.filter((f) => f.endsWith('_Transactions.csv'));
      expect(txnFiles).toHaveLength(3);
      const csvText = fileNames.map((f) => strFromU8(files[f]!)).join('\n');
      expect(csvText).toContain('ALPHA_MARKER');
      expect(csvText).toContain('BETA_MARKER');
      expect(csvText).toContain('SECTION_SCOPE');
    } finally {
      await h.driver.close();
    }
  }, 60_000);
});
