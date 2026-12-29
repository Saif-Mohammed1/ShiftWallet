import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

import { FixedClock } from '../../src/core/domain/clock';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../src/data/db/migrator';
import { MIGRATIONS } from '../../src/data/migrations';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { LedgerService } from '../../src/services/ledgerService';
import { GameyaService } from '../../src/services/phase4/gameyaService';
import { IntegratedReportsService } from '../../src/services/phase4/integratedReportsService';
import { ObligationsAndGoalsService } from '../../src/services/phase4/obligationsAndGoalsService';
import { honestDeniedNotificationPort, ReminderService } from '../../src/services/phase4/reminderService';
import { ScheduleService } from '../../src/services/phase4/scheduleService';
import { WorkExpenseService } from '../../src/services/phase4/workExpenseService';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';

/**
 * Phase 5 Scale & Query-Plan Benchmark (T54):
 * Seeds 10,000 balanced double-entry financial transactions (20,000 journal postings)
 * and 1,000 shifts in a real SQLite database, then verifies:
 * 1. `EXPLAIN QUERY PLAN` uses indexes (no full table scan on financial_transactions / shifts).
 * 2. Register pagination query (`limit=50`) completes under 50ms (strict budget).
 * 3. Monthly spending analytics aggregation completes under 150ms (strict budget).
 * 4. Whole-ledger balance check remains 100% balanced across all 10,000 entries.
 */
describe('T54 — 10,000+ Transactions & 1,000+ Shifts Scale Benchmark & Index Plan Verification', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sw-scale-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('handles 10,000 balanced transactions and 1,000 shifts with indexed query plans and sub-budget latency', async () => {
    const dbPath = join(dir, 'scale10k.db');
    const clock = new FixedClock('2026-12-20T12:00:00.000Z');
    const ids = new SequentialIdGenerator('sc');
    const driver = new BetterSqlite3Driver({ path: dbPath });

    try {
      await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
      await ensureDatabaseIdentity(driver, 'SYNTHETIC', () => clock.nowIso(), 't54-scale');

      const ledger = new LedgerService(driver, clock, ids);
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

      const book = await ledger.bootstrapBook();
      await ledger.applyMoneyManagerSeedPack(book.id, 'EGP', { includeStarterAccounts: false });
      const cash = await ledger.createAccount({
        bookId: book.id,
        accountClass: 'ASSET',
        subType: 'CASH',
        liquidityClass: 'LIQUID',
        currencyCode: 'EGP',
        nameEn: 'Cash',
        nameAr: 'نقدي',
      });
      await ledger.postOpeningBalance({
        bookId: book.id,
        accountId: cash.id,
        amountMinor: 500_000_000,
        localDate: '2024-01-01',
      });

      const sysExp = await driver.get<{ id: string }>(
        "SELECT id FROM accounts WHERE book_id = ? AND system_role = 'EXPENSE_CONTROL' AND currency_code = 'EGP'",
        [book.id],
      );
      const expCats = await ledger.listCategories(book.id, 'EXPENSE');
      const leafCats = expCats.filter((c) => c.parentId !== null).slice(0, 8);
      expect(sysExp?.id).toBeTruthy();
      expect(leafCats.length).toBe(8);

      const { job } = await workCore.createJob({
        bookId: book.id,
        titleEn: 'Scale Job',
        titleAr: 'وظيفة الاختبار',
        employerName: 'Scale Co',
        initialRate: {
          effectiveFrom: '2024-01-01',
          wageMode: 'HOURLY',
          baseRateMinor: 5_000,
          dailyStandardMin: 480,
        },
      });

      const now = clock.nowIso();
      // Bulk insert 10,000 balanced EXPENSE transactions (20,000 postings) + 1,000 shifts inside ONE transaction
      const TXN_COUNT = 10_000;
      const SHIFT_COUNT = 1_000;
      await driver.transaction(async (tx) => {
        for (let i = 0; i < TXN_COUNT; i += 1) {
          const year = 2024 + Math.floor(i / 3600);
          const month = 1 + (Math.floor(i / 300) % 12);
          const day = 1 + (i % 28);
          const localDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
          const txnId = `sc_txn_${i}`;
          const jeId = `sc_je_${i}`;
          const catId = leafCats[i % leafCats.length]!.id;
          const amt = 1_000 + (i % 50) * 100;

          await tx.run(
            `INSERT INTO financial_transactions (
              id, book_id, kind, status, local_date, occurred_at_utc, timezone, primary_currency,
              total_amount_minor, note, is_reconciled, created_at_utc
            ) VALUES (?, ?, 'EXPENSE', 'POSTED', ?, ?, 'Africa/Cairo', 'EGP', ?, ?, 0, ?)`,
            [txnId, book.id, localDate, now, amt, `Scale purchase #${i}`, now],
          );
          await tx.run(
            `INSERT INTO journal_entries (id, book_id, transaction_id, entry_date, posted_at_utc, reporting_currency, status)
             VALUES (?, ?, ?, ?, ?, 'EGP', 'POSTED')`,
            [jeId, book.id, txnId, localDate, now],
          );
          await tx.run(
            `INSERT INTO journal_postings (
              id, entry_id, ordinal, account_id, currency_code, native_amount_minor,
              book_amount_minor, fx_rate_decimal, category_id
            ) VALUES (?, ?, 0, ?, 'EGP', ?, ?, '1', NULL)`,
            [`sc_jp_${i}_a`, jeId, cash.id, -amt, -amt],
          );
          await tx.run(
            `INSERT INTO journal_postings (
              id, entry_id, ordinal, account_id, currency_code, native_amount_minor,
              book_amount_minor, fx_rate_decimal, category_id
            ) VALUES (?, ?, 1, ?, 'EGP', ?, ?, '1', ?)`,
            [`sc_jp_${i}_b`, jeId, sysExp!.id, amt, amt, catId],
          );
        }

        for (let s = 0; s < SHIFT_COUNT; s += 1) {
          const year = 2024 + Math.floor(s / 360);
          const month = 1 + (Math.floor(s / 30) % 12);
          const day = 1 + (s % 28);
          const localDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
          const startIso = `${localDate}T07:00:00.000Z`;
          const endIso = `${localDate}T15:00:00.000Z`;
          await tx.run(
            `INSERT INTO shifts (
              id, book_id, job_id, local_date, timezone, planned_start_utc, planned_end_utc,
              planned_duration_min, planned_unpaid_break_min, planned_paid_break_min,
              actual_start_utc, actual_end_utc, actual_duration_min, status, created_at_utc, updated_at_utc
            ) VALUES (?, ?, ?, ?, 'Africa/Cairo', ?, ?, 480, 30, 0, ?, ?, 480, 'COMPLETED', ?, ?)`,
            [`sc_sh_${s}`, book.id, job.id, localDate, startIso, endIso, startIso, endIso, now, now],
          );
        }
      });

      const countTxn = await driver.get<{ c: number }>(
        'SELECT COUNT(*) AS c FROM financial_transactions WHERE book_id = ?',
        [book.id],
      );
      const countSh = await driver.get<{ c: number }>(
        'SELECT COUNT(*) AS c FROM shifts WHERE book_id = ?',
        [book.id],
      );
      expect(countTxn?.c).toBe(TXN_COUNT + 1); // +1 opening balance
      expect(countSh?.c).toBe(SHIFT_COUNT);

      // 1. Verify EXPLAIN QUERY PLAN uses indexes (no SCAN financial_transactions or SCAN shifts!)
      const txnPlan = await driver.all<{ detail: string }>(
        `EXPLAIN QUERY PLAN
         SELECT id, local_date, total_amount_minor
         FROM financial_transactions
         WHERE book_id = ? AND status = 'POSTED' AND local_date BETWEEN '2026-12-01' AND '2026-12-31'
         ORDER BY local_date DESC, created_at_utc DESC
         LIMIT 50`,
        [book.id],
      );
      const txnPlanText = txnPlan.map((r) => r.detail).join(' | ');
      expect(txnPlanText).toContain('USING INDEX');
      expect(txnPlanText).not.toMatch(/\bSCAN financial_transactions\b/);

      const shiftPlan = await driver.all<{ detail: string }>(
        `EXPLAIN QUERY PLAN
         SELECT id, local_date, status
         FROM shifts
         WHERE book_id = ? AND local_date BETWEEN '2026-12-01' AND '2026-12-31'
         ORDER BY local_date ASC`,
        [book.id],
      );
      const shiftPlanText = shiftPlan.map((r) => r.detail).join(' | ');
      expect(shiftPlanText).toContain('USING INDEX');
      expect(shiftPlanText).not.toMatch(/\bSCAN shifts\b/);

      // Warm SQLite page cache once, then measure strict latency budgets
      await ledger.queryLedgerRegister(book.id, { limit: 50, offset: 0 });
      const tRegStart = performance.now();
      const page = await ledger.queryLedgerRegister(book.id, { limit: 50, offset: 0 });
      const regMs = performance.now() - tRegStart;
      expect(page.items.length).toBe(50);
      expect(regMs).toBeLessThan(50);

      const tRepStart = performance.now();
      const monthly = await reports.getMonthlySpendingAnalytics(book.id, '2026-01-01', '2026-01-31');
      const repMs = performance.now() - tRepStart;
      expect(monthly.grossExpenseMinor).toBeGreaterThan(0);
      expect(repMs).toBeLessThan(150);

      // Emit exact measured timings for T54 Phase 5 benchmark evidence
      // eslint-disable-next-line no-console
      console.info(
        `[T54 Benchmark] txns=${countTxn?.c} shifts=${countSh?.c} register50Ms=${regMs.toFixed(2)} monthlyAnalyticsMs=${repMs.toFixed(2)}`,
      );

      // 4. Whole-ledger balance invariance across 10,001 entries (20,002 postings)
      const check = await ledger.verifyAllJournalsBalanced();
      expect(check.ok).toBe(true);
    } finally {
      await driver.close();
    }
  }, 60_000);
});
