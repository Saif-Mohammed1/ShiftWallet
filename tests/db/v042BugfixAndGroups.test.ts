import { randomBytes as nodeRandomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FixedClock } from '../../src/core/domain/clock';
import { DomainError } from '../../src/core/domain/errors';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, getUserVersion, runMigrations } from '../../src/data/db/migrator';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../../src/data/migrations';
import { DEFAULT_CURRENCIES, getDefaultCurrencyMinorUnit, parseMajorToMinor } from '../../src/domain/money/money';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import {
  createDatabaseSnapshot,
  openEncryptedSwbak,
  sealEncryptedSwbak,
} from '../../src/services/backup/backupPackage';
import {
  restoreSnapshotToNewDatabase,
  type RestoreFileGateway,
} from '../../src/services/backup/restoreToNewFile';
import { LedgerService } from '../../src/services/ledgerService';
import { PeopleDebtService } from '../../src/services/peopleDebtService';
import { GameyaService } from '../../src/services/phase4/gameyaService';
import { IntegratedReportsService } from '../../src/services/phase4/integratedReportsService';
import { ObligationsAndGoalsService } from '../../src/services/phase4/obligationsAndGoalsService';
import { honestDeniedNotificationPort, ReminderService } from '../../src/services/phase4/reminderService';
import { ScheduleService } from '../../src/services/phase4/scheduleService';
import { WorkExpenseService } from '../../src/services/phase4/workExpenseService';
import { type RandomBytesPort } from '../../src/services/security/encryptionKeyManager';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';

const testRandom: RandomBytesPort = {
  async getRandomBytes(n: number) {
    return new Uint8Array(nodeRandomBytes(n));
  },
};

function createNodeFileGateway(): RestoreFileGateway {
  return {
    async removeIfExists(path: string) {
      for (const suffix of ['', '-wal', '-shm']) {
        const p = `${path}${suffix}`;
        if (existsSync(p)) unlinkSync(p);
      }
    },
    async swap(activePath: string, newPath: string, previousPath: string) {
      for (const suffix of ['-wal', '-shm']) {
        const p = `${activePath}${suffix}`;
        if (existsSync(p)) unlinkSync(p);
      }
      if (existsSync(activePath)) {
        if (existsSync(previousPath)) unlinkSync(previousPath);
        copyFileSync(activePath, previousPath);
        unlinkSync(activePath);
      }
      copyFileSync(newPath, activePath);
      unlinkSync(newPath);
    },
    async exists(path: string) {
      return existsSync(path);
    },
  };
}

describe('v0.4.2 Consolidated Bugfix & UX Acceptance Suite (R02–R08, R12–R13)', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sw-v042-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  async function openFreshV5(name = 'v042.db') {
    const dbPath = join(dir, name);
    const clock = new FixedClock('2026-12-20T10:00:00.000Z');
    const ids = new SequentialIdGenerator('v42');
    const driver = new BetterSqlite3Driver({ path: dbPath });
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, 'SYNTHETIC', () => clock.nowIso(), 'v042-test');
    const ledger = new LedgerService(driver, clock, ids);
    const people = new PeopleDebtService(driver, ledger, clock, ids);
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
    return { dbPath, driver, clock, ids, ledger, people, workCore, payroll, reports, bookId: book.id };
  }

  it('R07 & R08: supports Account Groups CRUD, safe non-empty archive, zero-posting move, 40 currencies, duplicate account names, and group filtering without double-counting', async () => {
    const env = await openFreshV5();
    try {
      const { ledger, reports, driver, bookId } = env;

      // Verify 40 ISO currencies with exact minor units
      const currencies = await ledger.listCurrencies();
      expect(currencies.length).toBeGreaterThanOrEqual(40);
      expect(DEFAULT_CURRENCIES.length).toBe(40);
      expect(getDefaultCurrencyMinorUnit('KWD')).toBe(3);
      expect(getDefaultCurrencyMinorUnit('JPY')).toBe(0);
      expect(getDefaultCurrencyMinorUnit('USD')).toBe(2);
      expect(parseMajorToMinor('12.345', 3)).toBe(12345);
      expect(parseMajorToMinor('1500', 0)).toBe(1500);

      // Create custom groups (no forced defaults!)
      const gAvailable = await ledger.createAccountGroup({
        bookId,
        nameEn: 'Available Money',
        nameAr: 'أموال متاحة',
        color: '#0F766E',
      });
      const gSavings = await ledger.createAccountGroup({
        bookId,
        nameEn: 'Savings',
        nameAr: 'مدخرات',
        color: '#1D4ED8',
      });

      // Reorder groups
      await ledger.reorderAccountGroups(bookId, [gSavings.id, gAvailable.id]);
      const ordered = await ledger.listAccountGroups(bookId);
      expect(ordered.map((g) => g.id)).toEqual([gSavings.id, gAvailable.id]);

      // Collapse/expand & rename
      const updatedGrp = await ledger.updateAccountGroup(bookId, gAvailable.id, {
        nameAr: 'سيولة متاحة',
        isCollapsed: true,
      });
      expect(updatedGrp.nameAr).toBe('سيولة متاحة');
      expect(updatedGrp.isCollapsed).toBe(true);

      // Duplicate account names with different types (R08) + multi-currency accounts
      const cashWallet = await ledger.createAccount({
        bookId,
        accountClass: 'ASSET',
        subType: 'CASH',
        liquidityClass: 'LIQUID',
        currencyCode: 'EGP',
        nameEn: 'Cash',
        nameAr: 'Cash',
        groupId: gAvailable.id,
      });
      const cashBank = await ledger.createAccount({
        bookId,
        accountClass: 'ASSET',
        subType: 'BANK',
        liquidityClass: 'LIQUID',
        currencyCode: 'EGP',
        nameEn: 'Cash',
        nameAr: 'Cash',
        groupId: gAvailable.id,
      });
      const kwdSavings = await ledger.createAccount({
        bookId,
        accountClass: 'ASSET',
        subType: 'SAVINGS',
        liquidityClass: 'ALLOCATED_SAVINGS',
        currencyCode: 'KWD',
        nameEn: 'Kuwait Savings',
        nameAr: 'مدخرات كويتي',
        groupId: gSavings.id,
      });
      expect(cashWallet.id).not.toBe(cashBank.id);

      await ledger.postOpeningBalance({ bookId, accountId: cashWallet.id, amountMinor: 100_000, localDate: '2026-12-01' });
      await ledger.postOpeningBalance({ bookId, accountId: cashBank.id, amountMinor: 200_000, localDate: '2026-12-01' });
      await ledger.postOpeningBalance({ bookId, accountId: kwdSavings.id, amountMinor: 12_345, localDate: '2026-12-01' });

      // Post an expense from cashBank and an intra-group transfer cashWallet -> cashBank
      await ledger.postExpense({
        bookId,
        currencyCode: 'EGP',
        totalAmountMinor: 15_000,
        fundingSources: [{ accountId: cashBank.id, amountMinor: 15_000 }],
        localDate: '2026-12-10',
        note: 'Bank groceries',
      });
      await ledger.postTransfer({
        bookId,
        fromAccountId: cashWallet.id,
        toAccountId: cashBank.id,
        currencyCode: 'EGP',
        amountMinor: 25_000,
        localDate: '2026-12-11',
        note: 'Intra-group move',
      });

      // Group filter MUST NOT duplicate the intra-group transfer!
      const groupReg = await ledger.queryLedgerRegister(bookId, {
        fromDate: '2026-12-01',
        toDate: '2026-12-31',
        accountGroupId: gAvailable.id,
      });
      const transferRows = groupReg.items.filter((t) => t.kind === 'TRANSFER');
      expect(transferRows).toHaveLength(1);

      const groupAnalytics = await reports.getMonthlySpendingAnalytics(bookId, '2026-12-01', '2026-12-31', {
        accountGroupId: gAvailable.id,
      });
      expect(groupAnalytics.grossExpenseMinor).toBe(15_000);

      // Snapshot accounting state BEFORE moving cashBank to gSavings
      const beforeSummary = await ledger.getBookBalancesSummary(bookId);
      // KWD (3 decimals, 12.345 KWD) MUST NEVER raw-sum into EGP allocatedSavings or netWorth!
      expect(beforeSummary.allocatedSavingsMinor).toBe(0);
      expect(beforeSummary.availableLiquidMinor).toBe(285_000); // 1000 + 2000 - 150 = 2850.00 EGP
      expect(beforeSummary.netWorthMinor).toBe(285_000);
      expect(beforeSummary.foreignBalances).toEqual([
        {
          currencyCode: 'KWD',
          minorUnit: 3,
          availableLiquidMinor: 0,
          allocatedSavingsMinor: 12_345,
          liabilitiesMinor: 0,
          totalMinor: 12_345,
        },
      ]);
      const beforeJournalCount = (await driver.get<{ c: number }>('SELECT COUNT(*) AS c FROM journal_entries'))!.c;
      const beforePostingCount = (await driver.get<{ c: number }>('SELECT COUNT(*) AS c FROM journal_postings'))!.c;
      const beforeBankBal = await ledger.getAccountNativeBalanceMinor(bookId, cashBank.id);

      // Organizational move: ZERO new journals, ZERO balance/liquidity/net-worth change, same account_id!
      const moved = await ledger.moveAccountToGroup(bookId, cashBank.id, gSavings.id);
      expect(moved.id).toBe(cashBank.id);
      expect(moved.groupId).toBe(gSavings.id);
      expect(moved.currencyCode).toBe('EGP');
      expect(moved.subType).toBe('BANK');

      const afterSummary = await ledger.getBookBalancesSummary(bookId);
      const afterJournalCount = (await driver.get<{ c: number }>('SELECT COUNT(*) AS c FROM journal_entries'))!.c;
      const afterPostingCount = (await driver.get<{ c: number }>('SELECT COUNT(*) AS c FROM journal_postings'))!.c;
      const afterBankBal = await ledger.getAccountNativeBalanceMinor(bookId, cashBank.id);

      expect(afterJournalCount).toBe(beforeJournalCount);
      expect(afterPostingCount).toBe(beforePostingCount);
      expect(afterBankBal).toBe(beforeBankBal);
      expect(afterSummary.availableLiquidMinor).toBe(beforeSummary.availableLiquidMinor);
      expect(afterSummary.netWorthMinor).toBe(beforeSummary.netWorthMinor);

      // Archiving a non-empty group WITHOUT move policy MUST fail with GROUP_NOT_EMPTY
      let caughtErr: unknown;
      try {
        await ledger.archiveAccountGroup(bookId, gSavings.id);
      } catch (e) {
        caughtErr = e;
      }
      expect(caughtErr).toBeInstanceOf(DomainError);
      expect((caughtErr as DomainError).code).toBe('GROUP_NOT_EMPTY');

      // Archiving WITH moveAccountsToGroupId: null moves accounts to Ungrouped without deleting them!
      await ledger.archiveAccountGroup(bookId, gSavings.id, { moveAccountsToGroupId: null });
      const activeAfterArch = await ledger.listActiveAccounts(bookId);
      const bankReloaded = activeAfterArch.find((a) => a.id === cashBank.id)!;
      expect(bankReloaded.groupId).toBeNull();
      expect(bankReloaded.archivedAtUtc).toBeNull();

      // Unarchive group cleanly
      await ledger.unarchiveAccountGroup(bookId, gSavings.id);
      expect((await ledger.listAccountGroups(bookId)).some((g) => g.id === gSavings.id)).toBe(true);

      // Archive and reactivate account preserving history
      await ledger.archiveAccount(bookId, cashBank.id);
      expect((await ledger.listActiveAccounts(bookId)).some((a) => a.id === cashBank.id)).toBe(false);
      await ledger.unarchiveAccount(bookId, cashBank.id);
      expect((await ledger.listActiveAccounts(bookId)).some((a) => a.id === cashBank.id)).toBe(true);
      expect(await ledger.getAccountNativeBalanceMinor(bookId, cashBank.id)).toBe(beforeBankBal);
    } finally {
      await env.driver.close();
    }
  });

  it('R06: cascades parent category archive to active children, reactivates parent when child unarchived, preserves report totals, and keeps reseed idempotent', async () => {
    const env = await openFreshV5('cat.db');
    try {
      const { ledger, bookId } = env;
      await ledger.applyMoneyManagerSeedPack(bookId);
      const cash = await ledger.createAccount({
        bookId,
        accountClass: 'ASSET',
        subType: 'CASH',
        liquidityClass: 'LIQUID',
        currencyCode: 'EGP',
        nameEn: 'Cash',
        nameAr: 'نقدي',
      });
      await ledger.postOpeningBalance({ bookId, accountId: cash.id, amountMinor: 50_000, localDate: '2026-12-01' });

      const allCats = await ledger.listCategories(bookId, 'EXPENSE');
      const childSub = allCats.find((c) => c.parentId !== null)!;
      const foodParent = allCats.find((c) => c.id === childSub.parentId)!;
      const initialCount = (await ledger.listCategories(bookId, undefined, { includeArchived: true })).length;

      // Record expense on child subcategory
      await ledger.postExpense({
        bookId,
        currencyCode: 'EGP',
        totalAmountMinor: 8_500,
        fundingSources: [{ accountId: cash.id, amountMinor: 8_500 }],
        categoryId: childSub.id,
        localDate: '2026-12-05',
        note: 'Dinner',
      });
      const totalBefore = await ledger.getCategoryExpenseTotalMinor(bookId, childSub.id);
      expect(totalBefore).toBe(8_500);

      // Rename child subcategory -> ID & totals preserved
      await ledger.renameCategory(bookId, childSub.id, 'Eating Out Updated', 'أكل خارجي محدّث');
      expect(await ledger.getCategoryExpenseTotalMinor(bookId, childSub.id)).toBe(8_500);

      // Archive parent -> child MUST also be archived (no orphaned active child!)
      await ledger.archiveCategory(bookId, foodParent.id);
      const activeAfterParentArch = await ledger.listCategories(bookId, 'EXPENSE');
      expect(activeAfterParentArch.some((c) => c.id === foodParent.id)).toBe(false);
      expect(activeAfterParentArch.some((c) => c.id === childSub.id)).toBe(false);
      // Historical report total MUST be unchanged!
      expect(await ledger.getCategoryExpenseTotalMinor(bookId, childSub.id)).toBe(8_500);

      // Re-running seed pack MUST NOT duplicate categories or silently reactivate archived ones!
      await ledger.applyMoneyManagerSeedPack(bookId);
      const totalCatsAfterReseed = (await ledger.listCategories(bookId, undefined, { includeArchived: true })).length;
      expect(totalCatsAfterReseed).toBe(initialCount);
      expect((await ledger.listCategories(bookId, 'EXPENSE')).some((c) => c.id === childSub.id)).toBe(false);

      // Unarchiving child MUST reactivate its archived parent too!
      await ledger.unarchiveCategory(bookId, childSub.id);
      const activeAfterUnarch = await ledger.listCategories(bookId, 'EXPENSE');
      expect(activeAfterUnarch.some((c) => c.id === childSub.id)).toBe(true);
      expect(activeAfterUnarch.some((c) => c.id === foodParent.id)).toBe(true);

      // Archiving parent and then unarchiving parent MUST reactivate cascade-archived children together!
      await ledger.archiveCategory(bookId, foodParent.id);
      expect((await ledger.listCategories(bookId, 'EXPENSE')).some((c) => c.id === childSub.id)).toBe(false);
      await ledger.unarchiveCategory(bookId, foodParent.id);
      expect((await ledger.listCategories(bookId, 'EXPENSE')).some((c) => c.id === childSub.id)).toBe(true);

      // Tag archive & reactivate
      const tag = await ledger.createTag({ bookId, nameEn: 'WorkTrip', nameAr: 'رحلة عمل' });
      await ledger.archiveTag(bookId, tag.id);
      expect((await ledger.listTags(bookId)).some((t) => t.id === tag.id)).toBe(false);
      await ledger.unarchiveTag(bookId, tag.id);
      expect((await ledger.listTags(bookId)).some((t) => t.id === tag.id)).toBe(true);
    } finally {
      await env.driver.close();
    }
  });

  it('R02, R03, R04, R05: enforces 3-person & 3-job isolation, salary revision 6000->7000 preserving Dec finalized period, and template edit preserving historical overnight shifts', async () => {
    const env = await openFreshV5('work-people.db');
    try {
      const { ledger, people, workCore, payroll, driver, bookId } = env;
      const cash = await ledger.createAccount({
        bookId,
        accountClass: 'ASSET',
        subType: 'CASH',
        liquidityClass: 'LIQUID',
        currencyCode: 'EGP',
        nameEn: 'Main Cash',
        nameAr: 'نقدي رئيسي',
      });
      await ledger.postOpeningBalance({ bookId, accountId: cash.id, amountMinor: 1_000_000, localDate: '2026-12-01' });

      // R02: 3 people isolation + update/archive/reactivate
      const p1 = await people.createPerson({ bookId, name: 'Person One' });
      const p2 = await people.createPerson({ bookId, name: 'Person Two' });
      const p3 = await people.createPerson({ bookId, name: 'Person Three' });

      await people.lendMoney({ bookId, personId: p2.id, fundingAccountId: cash.id, currencyCode: 'EGP', amountMinor: 30_000, localDate: '2026-12-02' });
      await people.borrowMoney({ bookId, personId: p3.id, targetAccountId: cash.id, currencyCode: 'EGP', amountMinor: 45_000, localDate: '2026-12-03' });

      const stmt1 = await people.getPersonStatement(bookId, p1.id, 'EGP');
      const stmt2 = await people.getPersonStatement(bookId, p2.id, 'EGP');
      const stmt3 = await people.getPersonStatement(bookId, p3.id, 'EGP');
      expect(stmt1.receivableMinor).toBe(0);
      expect(stmt1.liabilityMinor).toBe(0);
      expect(stmt2.receivableMinor).toBe(30_000);
      expect(stmt3.liabilityMinor).toBe(45_000);

      await people.updatePerson(bookId, p2.id, { name: 'Person Two Renamed' });
      await people.archivePerson(bookId, p2.id);
      expect((await people.listPeople(bookId)).some((p) => p.id === p2.id)).toBe(false);
      await people.unarchivePerson(bookId, p2.id);
      const stmt2Reloaded = await people.getPersonStatement(bookId, p2.id, 'EGP');
      expect(stmt2Reloaded.person.name).toBe('Person Two Renamed');
      expect(stmt2Reloaded.receivableMinor).toBe(30_000);

      // R03 & R04: 3 jobs + salary revision 6,000 -> 7,000 preserving Dec finalized period
      const { job: j1 } = await workCore.createJob({
        bookId,
        titleEn: 'Job One',
        titleAr: 'وظيفة أولى',
        employerName: 'Emp1',
        initialRate: { effectiveFrom: '2026-01-01', wageMode: 'HOURLY', baseRateMinor: 5_000 },
      });
      const { job: j2 } = await workCore.createJob({
        bookId,
        titleEn: 'Job Two',
        titleAr: 'وظيفة ثانية',
        employerName: 'Emp2',
        initialRate: {
          effectiveFrom: '2026-01-01',
          wageMode: 'MONTHLY',
          baseRateMinor: 600_000,
          monthlySalaryMinor: 600_000,
        },
      });
      const { job: j3 } = await workCore.createJob({
        bookId,
        titleEn: 'Job Three',
        titleAr: 'وظيفة ثالثة',
        employerName: 'Emp3',
        initialRate: { effectiveFrom: '2026-01-01', wageMode: 'DAILY', baseRateMinor: 40_000 },
      });

      // R05: Overnight template 15:00-07:00 + 60m unpaid break = 900m (15.0h paid) on Job 2
      const nightTpl = await workCore.createShiftTemplate({
        jobId: j2.id,
        nameEn: 'Night 16h',
        nameAr: 'ليلي 16 ساعة',
        abbreviation: 'N',
        startLocalMin: 15 * 60,
        durationMin: 960,
        unpaidBreakMin: 60,
      });
      const histShift = await workCore.createShift({
        bookId,
        jobId: j2.id,
        templateId: nightTpl.id,
        localDate: '2026-12-10',
        startLocalMin: nightTpl.startLocalMin,
        endLocalMin: (nightTpl.startLocalMin + nightTpl.durationMin) % 1440,
        plannedUnpaidBreakMin: nightTpl.unpaidBreakMin,
      });
      expect(histShift.plannedDurationMin - histShift.plannedUnpaidBreakMin).toBe(900); // 15.0h paid!

      // Edit template -> MUST NOT alter existing historical shift!
      await workCore.updateShiftTemplate(nightTpl.id, {
        nameEn: 'Night 12h',
        nameAr: 'ليلي 12 ساعة',
        startLocalMin: 19 * 60,
        durationMin: 720,
        unpaidBreakMin: 30,
      });
      const histShiftReloaded = await driver.get<{ planned_duration_min: number; planned_unpaid_break_min: number; job_id: string }>(
        'SELECT planned_duration_min, planned_unpaid_break_min, job_id FROM shifts WHERE id = ?',
        [histShift.id],
      );
      expect(histShiftReloaded?.job_id).toBe(j2.id);
      expect(histShiftReloaded?.planned_duration_min).toBe(960);
      expect(histShiftReloaded?.planned_unpaid_break_min).toBe(60);

      // Finalize Dec 2026 period for Job 2 at 6,000.00
      const decPeriod = await payroll.createPayPeriod({
        bookId,
        jobId: j2.id,
        startDate: '2026-12-01',
        endDate: '2026-12-31',
      });
      await payroll.finalizePayPeriod({ payPeriodId: decPeriod.id });
      const decSummaryBefore = await payroll.calculatePayPeriodSummary(decPeriod.id);
      expect(decSummaryBefore.calculation.payableNetMinor).toBe(600_000);

      // Salary revision 6,000 -> 7,000 effective 2027-01-01
      await workCore.createPayRateVersion({
        jobId: j2.id,
        bookId,
        effectiveFrom: '2027-01-01',
        wageMode: 'MONTHLY',
        baseRateMinor: 700_000,
        monthlySalaryMinor: 700_000,
      });

      // Dec 2026 finalized period MUST stay locked at 6,000.00!
      const decSummaryAfter = await payroll.calculatePayPeriodSummary(decPeriod.id);
      expect(decSummaryAfter.calculation.payableNetMinor).toBe(600_000);

      // Jan 2027 period MUST use new 7,000.00 rate!
      const janPeriod = await payroll.createPayPeriod({
        bookId,
        jobId: j2.id,
        startDate: '2027-01-01',
        endDate: '2027-01-31',
      });
      const janSummary = await payroll.calculatePayPeriodSummary(janPeriod.id);
      expect(janSummary.calculation.payableNetMinor).toBe(700_000);

      // Cash balance MUST NOT change before actual pay receipt!
      expect(await ledger.getAccountNativeBalanceMinor(bookId, cash.id)).toBe(1_015_000); // 1,000,000 - 30,000 + 45,000

      // Verify Job 1 and Job 3 stayed completely untouched
      expect((await payroll.listPayPeriods(bookId, j1.id)).length).toBe(0);
      expect((await payroll.listPayPeriods(bookId, j3.id)).length).toBe(0);
    } finally {
      await env.driver.close();
    }
  });

  it('R12 & R13: restores an encrypted v4 (v0.4.1) .swbak backup cleanly into a fresh schema v5 (v0.4.2) DB with full integrity', async () => {
    const v4Path = join(dir, 'v041-source.db');
    const v5TargetPath = join(dir, 'v042-restored.db');
    const clock = new FixedClock('2026-12-20T12:00:00.000Z');
    const ids = new SequentialIdGenerator('v4bak');

    // 1. Build a real schema v4 (v0.4.1) database
    const v4Driver = new BetterSqlite3Driver({ path: v4Path });
    let bookId: string;
    let cashId: string;
    let backupBytes: Uint8Array;
    try {
      const m4 = await runMigrations(v4Driver, MIGRATIONS.slice(0, 4), () => clock.nowIso());
      expect(m4.toVersion).toBe(4);
      await ensureDatabaseIdentity(v4Driver, 'SYNTHETIC', () => clock.nowIso(), 'v041-backup');

      const ledger = new LedgerService(v4Driver, clock, ids);
      const book = await ledger.bootstrapBook();
      bookId = book.id;
      const cash = await ledger.createAccount({
        bookId,
        accountClass: 'ASSET',
        subType: 'CASH',
        liquidityClass: 'LIQUID',
        currencyCode: 'EGP',
        nameEn: 'Legacy Cash',
        nameAr: 'نقدي قديم',
      });
      cashId = cash.id;
      await ledger.postOpeningBalance({ bookId, accountId: cashId, amountMinor: 420_000, localDate: '2026-12-01' });
      await ledger.postExpense({
        bookId,
        currencyCode: 'EGP',
        totalAmountMinor: 20_000,
        fundingSources: [{ accountId: cashId, amountMinor: 20_000 }],
        localDate: '2026-12-10',
        note: 'Legacy Expense',
      });

      const snap = await createDatabaseSnapshot(v4Driver, clock.nowIso());
      const sealed = await sealEncryptedSwbak(snap, 'StrongBackupPassphrase!2026', testRandom, {
        kdfIterations: 2_000,
      });
      expect(sealed.manifest.schemaVersion).toBe(4);
      backupBytes = sealed.bytes;
    } finally {
      await v4Driver.close();
    }

    // 2. Seed a fresh v5 target DB and restore the v4 .swbak onto it
    const freshV5 = new BetterSqlite3Driver({ path: v5TargetPath });
    await runMigrations(freshV5, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(freshV5, 'SYNTHETIC', () => clock.nowIso(), 'v042-target');
    await freshV5.close();

    const opened = openEncryptedSwbak(backupBytes, 'StrongBackupPassphrase!2026');
    const restoreRes = await restoreSnapshotToNewDatabase(
      opened.snapshot,
      v5TargetPath,
      `${v5TargetPath}.new`,
      `${v5TargetPath}.prev`,
      {
        files: createNodeFileGateway(),
        openDatabaseAt: async (p) => new BetterSqlite3Driver({ path: p }),
        now: () => clock.nowIso(),
        readTargetKind: async () => 'SYNTHETIC',
      },
    );
    expect(restoreRes.rowCount).toBeGreaterThan(0);

    // 3. Re-open restored v5 DB and verify schema v5, balances, AND new Account Groups feature!
    const v5Driver = new BetterSqlite3Driver({ path: v5TargetPath });
    try {
      expect(await getUserVersion(v5Driver)).toBe(LATEST_SCHEMA_VERSION);
      expect((await v5Driver.get<{ integrity_check: string }>('PRAGMA integrity_check'))?.integrity_check).toBe('ok');
      expect(await v5Driver.all('PRAGMA foreign_key_check')).toEqual([]);

      const ledger5 = new LedgerService(v5Driver, clock, ids);
      expect(await ledger5.getAccountNativeBalanceMinor(bookId, cashId)).toBe(400_000);

      // Organize restored v4 account into a brand-new v5 Account Group cleanly!
      const grp = await ledger5.createAccountGroup({
        bookId,
        nameEn: 'Restored Group',
        nameAr: 'مجموعة بعد الاستعادة',
      });
      const moved = await ledger5.moveAccountToGroup(bookId, cashId, grp.id);
      expect(moved.groupId).toBe(grp.id);
      expect(await ledger5.getAccountNativeBalanceMinor(bookId, cashId)).toBe(400_000);
    } finally {
      await v5Driver.close();
    }
  });
});
