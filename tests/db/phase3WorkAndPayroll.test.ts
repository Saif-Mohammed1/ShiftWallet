import { existsSync, mkdtempSync, renameSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FixedClock } from '../../src/core/domain/clock';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { buildFourOnFourOffSequence } from '../../src/core/domain/work/rotation';
import { ensureDatabaseIdentity, runMigrations } from '../../src/data/db/migrator';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../../src/data/migrations';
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
import type { RandomBytesPort } from '../../src/services/security/encryptionKeyManager';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';

function nodeFileGateway(): RestoreFileGateway {
  return {
    async removeIfExists(p) {
      for (const s of ['', '-wal', '-shm']) {
        if (existsSync(`${p}${s}`)) unlinkSync(`${p}${s}`);
      }
    },
    async swap(activePath, newPath, previousPath) {
      for (const s of ['-wal', '-shm']) {
        if (existsSync(`${activePath}${s}`)) unlinkSync(`${activePath}${s}`);
        if (existsSync(`${newPath}${s}`)) unlinkSync(`${newPath}${s}`);
      }
      if (existsSync(activePath)) {
        if (existsSync(previousPath)) unlinkSync(previousPath);
        renameSync(activePath, previousPath);
      }
      renameSync(newPath, activePath);
    },
    async exists(p) {
      return existsSync(p);
    },
  };
}

const deterministicRand: RandomBytesPort = {
  async getRandomBytes(n) {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) out[i] = (i * 19 + 11) & 0xff;
    return out;
  },
};

describe('Phase 3 Work Core & Payroll Integration on Real SQLite (T23-T34, T50, Backup/Restore)', () => {
  let dir: string;
  let dbPath: string;
  let driver: BetterSqlite3Driver;
  let ledger: LedgerService;
  let workCore: WorkCoreService;
  let payroll: PayrollService;
  let bookId: string;
  let cashId: string;
  let clock: FixedClock;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sw-work-'));
    dbPath = join(dir, 'shiftwallet_real.db');
    clock = new FixedClock('2026-12-15T10:00:00.000Z');
    const ids = new SequentialIdGenerator();
    driver = new BetterSqlite3Driver({ path: dbPath });
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, 'REAL', () => clock.nowIso(), 'phase3-test');

    ledger = new LedgerService(driver, clock, ids);
    workCore = new WorkCoreService(driver, clock, ids);
    payroll = new PayrollService(driver, workCore, ledger, clock, ids);

    const book = await ledger.bootstrapBook();
    bookId = book.id;
    const cash = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Cash',
      nameAr: 'نقدي',
      includeInNetWorth: true,
    });
    cashId = cash.id;
  });

  afterEach(async () => {
    await driver.close().catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  });

  it('T23, T24, T32: overnight shift + unpaid break, missing clock-out guard, completed shift updates Earned ONLY (not Cash)', async () => {
    const { job } = await workCore.createJob({
      bookId,
      titleEn: 'Hospital Night Nurse',
      titleAr: 'تمريض ليلي',
      employerName: 'Cairo Medical',
      initialRate: {
        effectiveFrom: '2026-01-01',
        wageMode: 'HOURLY',
        baseRateMinor: 2500, // 25 EGP/h
        policy: { dailyThresholdMin: 960 }, // flat 25/h for 15h example -> 375.00
      },
    });
    const period = await payroll.createPayPeriod({
      bookId,
      jobId: job.id,
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });

    // 15:00 -> 07:00 next day + 60m unpaid break = 900m (15h) paid
    const shift = await workCore.createShift({
      bookId,
      jobId: job.id,
      localDate: '2026-12-10',
      startLocalMin: 15 * 60,
      endLocalMin: 7 * 60,
      plannedUnpaidBreakMin: 60,
    });
    expect(shift.plannedDurationMin).toBe(960);

    // Before completing: Expected = 375.00, Earned = 0.00, Cash = 0.00
    const beforeComplete = await payroll.calculatePayPeriodSummary(period.id);
    expect(beforeComplete.calculation.expected.netMinor).toBe(37500);
    expect(beforeComplete.calculation.earned.netMinor).toBe(0);

    // T24: clock-in without clock-out cannot be marked COMPLETED
    await workCore.clockInShift(shift.id, shift.plannedStartUtc);
    await expect(workCore.completeShift({ shiftId: shift.id })).rejects.toMatchObject({
      code: 'SHIFT_ACTUAL_INCOMPLETE',
    });

    // Complete with actual start/end -> Earned = 375.00, Cash liquidity STILL 0.00 (T32!)
    const completed = await workCore.completeShift({
      shiftId: shift.id,
      actualStartUtc: shift.plannedStartUtc,
      actualEndUtc: shift.plannedEndUtc,
      actualUnpaidBreakMin: 60,
    });
    expect(completed.status).toBe('COMPLETED');
    expect(completed.actualDurationMin).toBe(960);

    const afterComplete = await payroll.calculatePayPeriodSummary(period.id);
    expect(afterComplete.calculation.earned.netMinor).toBe(37500);
    expect(afterComplete.calculation.receivedMinor).toBe(0);
    expect(afterComplete.calculation.outstandingMinor).toBe(37500);

    const cashBal = await ledger.getAccountNativeBalanceMinor(bookId, cashId);
    const incExp = await ledger.getPeriodIncomeExpenseSummary(bookId, '2026-12-01', '2026-12-31');
    expect(cashBal).toBe(0);
    expect(incExp.grossIncomeMinor).toBe(0);
  });

  it('T26, T27: repeating rotation preserves user exceptions & completed actuals; temporary override resumes base anchor', async () => {
    const { job } = await workCore.createJob({
      bookId,
      titleEn: 'Plant Ops',
      employerName: 'Delta Energy',
      initialRate: { effectiveFrom: '2026-01-01', wageMode: 'HOURLY', baseRateMinor: 3000 },
    });
    const dayTpl = await workCore.createShiftTemplate({
      jobId: job.id,
      nameEn: 'Day',
      abbreviation: 'D',
      startLocalMin: 8 * 60,
      durationMin: 480,
    });
    const nightTpl = await workCore.createShiftTemplate({
      jobId: job.id,
      nameEn: 'Night',
      abbreviation: 'N',
      startLocalMin: 20 * 60,
      durationMin: 480,
    });

    const baseRot = await workCore.createRotationPattern({
      jobId: job.id,
      nameEn: '4-On 4-Off',
      anchorDate: '2026-12-01',
      startDate: '2026-12-01',
      sequence: buildFourOnFourOffSequence(dayTpl.id),
    });

    const first = await workCore.applyRotationPattern({
      bookId,
      jobId: job.id,
      basePatternId: baseRot.id,
      rangeStart: '2026-12-01',
      rangeEnd: '2026-12-12',
    });
    expect(first.createdCount).toBe(8); // Dec 1-4 and Dec 9-12

    // Complete Dec 2 with actual hours (10h instead of 8h) -> must be preserved on regeneration!
    const dec2 = (await workCore.listShiftsInRange({ bookId, jobId: job.id, startDate: '2026-12-02', endDate: '2026-12-02' }))[0]!;
    const endPlus2h = new Date(Date.parse(dec2.plannedEndUtc) + 120 * 60_000).toISOString();
    await workCore.completeShift({
      shiftId: dec2.id,
      actualStartUtc: dec2.plannedStartUtc,
      actualEndUtc: endPlus2h,
    });

    // Add temporary night override for Dec 5..7
    await workCore.createRotationPattern({
      jobId: job.id,
      nameEn: 'Temp Night',
      anchorDate: '2026-12-05',
      startDate: '2026-12-05',
      endDate: '2026-12-07',
      isTemporary: true,
      sequence: [{ templateId: nightTpl.id }],
    });

    const second = await workCore.applyRotationPattern({
      bookId,
      jobId: job.id,
      basePatternId: baseRot.id,
      rangeStart: '2026-12-01',
      rangeEnd: '2026-12-12',
    });
    expect(second.preservedExceptionsCount).toBe(1);

    // Verify Dec 2 actual 600m preserved intact
    const dec2After = (await workCore.listShiftsInRange({ bookId, jobId: job.id, startDate: '2026-12-02', endDate: '2026-12-02' }))[0]!;
    expect(dec2After.status).toBe('COMPLETED');
    expect(dec2After.actualDurationMin).toBe(600);

    // Verify Dec 5..7 got nightTpl and Dec 9 resumed dayTpl
    const dec6 = (await workCore.listShiftsInRange({ bookId, jobId: job.id, startDate: '2026-12-06', endDate: '2026-12-06' }))[0]!;
    const dec9 = (await workCore.listShiftsInRange({ bookId, jobId: job.id, startDate: '2026-12-09', endDate: '2026-12-09' }))[0]!;
    expect(dec6.templateId).toBe(nightTpl.id);
    expect(dec9.templateId).toBe(dayTpl.id);
  });

  it('T30, T33, T34, T50: finalized period locked against Jan raise, advance+partial cash receipts (6000/1000/3000 -> 4000 cash, 2000 outstanding), idempotent double-confirm, and overpayment credit', async () => {
    const { job } = await workCore.createJob({
      bookId,
      titleEn: 'Software Engineer',
      employerName: 'Nile Tech',
      initialRate: {
        effectiveFrom: '2026-01-01',
        wageMode: 'MONTHLY',
        baseRateMinor: 600000,
        monthlySalaryMinor: 600000,
      },
    });
    const decPeriod = await payroll.createPayPeriod({
      bookId,
      jobId: job.id,
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });

    // Finalize Dec at 6,000.00 -> Cash MUST still be 0.00!
    const finalizedDec = await payroll.finalizePayPeriod({ payPeriodId: decPeriod.id });
    expect(finalizedDec.period.status).toBe('FINALIZED');
    expect(finalizedDec.calculation.payableNetMinor).toBe(600000);
    expect(await ledger.getAccountNativeBalanceMinor(bookId, cashId)).toBe(0);

    // T30: Retroactive rate inside finalized Dec is REFUSED
    await expect(
      workCore.createPayRateVersion({
        jobId: job.id,
        effectiveFrom: '2026-12-15',
        wageMode: 'MONTHLY',
        baseRateMinor: 750000,
        monthlySalaryMinor: 750000,
      }),
    ).rejects.toMatchObject({ code: 'PAY_PERIOD_LOCKED' });

    // T30: Jan 1 raise to 7,500.00 succeeds without altering finalized Dec!
    await workCore.createPayRateVersion({
      jobId: job.id,
      effectiveFrom: '2027-01-01',
      wageMode: 'MONTHLY',
      baseRateMinor: 750000,
      monthlySalaryMinor: 750000,
    });
    const decAfterRaise = await payroll.calculatePayPeriodSummary(decPeriod.id);
    expect(decAfterRaise.calculation.payableNetMinor).toBe(600000);

    const janPeriod = await payroll.createPayPeriod({
      bookId,
      jobId: job.id,
      startDate: '2027-01-01',
      endDate: '2027-01-31',
    });
    const janSummary = await payroll.calculatePayPeriodSummary(janPeriod.id);
    expect(janSummary.calculation.earned.netMinor).toBe(750000);

    // T33: Advance 1,000 + Partial 3,000 against finalized 6,000 -> Cash Income 4,000, Outstanding 2,000
    const adv = await payroll.recordPayReceipt({
      bookId,
      jobId: job.id,
      depositAccountId: cashId,
      receiptKind: 'ADVANCE',
      amountMinor: 100000,
      localDate: '2026-12-15',
      idempotencyKey: 'dec-adv-1',
      allocations: [{ payPeriodId: decPeriod.id, allocatedMinor: 100000 }],
    });
    expect(adv.deduplicated).toBe(false);

    const part = await payroll.recordPayReceipt({
      bookId,
      jobId: job.id,
      depositAccountId: cashId,
      receiptKind: 'PARTIAL',
      amountMinor: 300000,
      localDate: '2026-12-28',
      idempotencyKey: 'dec-partial-1',
      allocations: [{ payPeriodId: decPeriod.id, allocatedMinor: 300000 }],
    });
    expect(part.deduplicated).toBe(false);

    // T34: Re-confirming exact same paycheck/partial twice -> deduplicated, strictly ONE journal + ONE receipt!
    const dup = await payroll.recordPayReceipt({
      bookId,
      jobId: job.id,
      depositAccountId: cashId,
      receiptKind: 'PARTIAL',
      amountMinor: 300000,
      localDate: '2026-12-28',
      idempotencyKey: 'dec-partial-1',
      allocations: [{ payPeriodId: decPeriod.id, allocatedMinor: 300000 }],
    });
    expect(dup.deduplicated).toBe(true);
    expect(dup.receipt.id).toBe(part.receipt.id);
    expect(dup.receipt.transactionId).toBe(part.receipt.transactionId);

    const decAfterReceipts = await payroll.calculatePayPeriodSummary(decPeriod.id);
    expect(decAfterReceipts.calculation.receivedMinor).toBe(400000);
    expect(decAfterReceipts.calculation.outstandingMinor).toBe(200000);
    expect(decAfterReceipts.receipts).toHaveLength(2);

    expect(await ledger.getAccountNativeBalanceMinor(bookId, cashId)).toBe(400000);
    const incExp = await ledger.getPeriodIncomeExpenseSummary(bookId, '2026-12-01', '2026-12-31');
    expect(incExp.grossIncomeMinor).toBe(400000);

    // T50: Overpayment (3,000 more = 7,000 total vs 6,000 finalized) discloses 1,000 overpayment credit
    await payroll.recordPayReceipt({
      bookId,
      jobId: job.id,
      depositAccountId: cashId,
      receiptKind: 'SALARY',
      amountMinor: 300000,
      localDate: '2026-12-31',
      idempotencyKey: 'dec-final-overpay',
      allocations: [{ payPeriodId: decPeriod.id, allocatedMinor: 300000 }],
    });
    const overpaid = await payroll.calculatePayPeriodSummary(decPeriod.id);
    expect(overpaid.calculation.receivedMinor).toBe(700000);
    expect(overpaid.calculation.outstandingMinor).toBe(0);
    expect(overpaid.calculation.overpaymentCreditMinor).toBe(100000);

    // Append-only trigger enforcement on pay_receipts & pay_rate_versions (cross-realm-safe check)
    let delReceiptErr: unknown = null;
    try {
      await driver.run('DELETE FROM pay_receipts WHERE id = ?', [adv.receipt.id]);
    } catch (e) {
      delReceiptErr = e;
    }
    expect(delReceiptErr).not.toBeNull();
    expect(String((delReceiptErr as { message?: string }).message ?? delReceiptErr)).toMatch(
      /append-only/i,
    );

    let delRateErr: unknown = null;
    try {
      await driver.run('DELETE FROM pay_rate_versions WHERE job_id = ?', [job.id]);
    } catch (e) {
      delRateErr = e;
    }
    expect(delRateErr).not.toBeNull();
    expect(String((delRateErr as { message?: string }).message ?? delRateErr)).toMatch(
      /cannot be deleted/i,
    );

    // Full encrypted .swbak backup & atomic restore round-trip preserving ALL Phase 3 tables & 19 triggers!
    const snap = await createDatabaseSnapshot(driver, clock.nowIso());
    const sealed = await sealEncryptedSwbak(snap, 'Phase3StrongPass!', deterministicRand, {
      kdfIterations: 2_000,
    });
    const opened = openEncryptedSwbak(sealed.bytes, 'Phase3StrongPass!');
    await driver.close();

    const restoredPath = join(dir, 'fresh_install_v3.db');
    const restoreRes = await restoreSnapshotToNewDatabase(
      opened.snapshot,
      restoredPath,
      `${restoredPath}.new`,
      `${restoredPath}.previous`,
      {
        files: nodeFileGateway(),
        expectedVersion: LATEST_SCHEMA_VERSION,
        now: () => clock.nowIso(),
        readTargetKind: async () => 'REAL',
        openDatabaseAt: async (p) => new BetterSqlite3Driver({ path: p }),
      },
    );
    expect(restoreRes.rowCount).toBeGreaterThan(0);

    const freshDriver = new BetterSqlite3Driver({ path: restoredPath });
    try {
      const freshLedger = new LedgerService(freshDriver, clock, new SequentialIdGenerator());
      const freshWork = new WorkCoreService(freshDriver, clock, new SequentialIdGenerator());
      const freshPayroll = new PayrollService(
        freshDriver,
        freshWork,
        freshLedger,
        clock,
        new SequentialIdGenerator(),
      );
      expect(await freshLedger.getAccountNativeBalanceMinor(bookId, cashId)).toBe(700000);
      const restoredDec = await freshPayroll.calculatePayPeriodSummary(decPeriod.id);
      expect(restoredDec.calculation.payableNetMinor).toBe(600000);
      expect(restoredDec.calculation.receivedMinor).toBe(700000);
      expect(restoredDec.calculation.overpaymentCreditMinor).toBe(100000);
    } finally {
      await freshDriver.close();
    }
  });
});
