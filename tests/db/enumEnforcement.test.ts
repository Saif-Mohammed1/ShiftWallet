import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FixedClock } from '../../src/core/domain/clock';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../src/data/db/migrator';
import { MIGRATIONS } from '../../src/data/migrations';
import {
  LIQUIDITY_CLASSES,
  type AccountSubType,
  type LiquidityClass,
} from '../../src/domain/ledger/types';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { LedgerService } from '../../src/services/ledgerService';

/**
 * Engineering Lesson 42 (B-146): "Modelled but unenforced is not implemented."
 * Proves that EVERY liquidity_class enum value in Phase 1 is handled distinctly
 * in `getBookBalancesSummary` without double-counting or silent leakage into free liquidity.
 */
describe('T63: every liquidity_class enum value is actively enforced by ledger reporting', () => {
  let dir: string;
  let driver: BetterSqlite3Driver;
  let ledger: LedgerService;
  let bookId: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sw-enum-'));
    driver = new BetterSqlite3Driver({ path: join(dir, 'enum.db') });
    const clock = new FixedClock('2026-12-27T10:00:00.000Z');
    const ids = new SequentialIdGenerator('enum');
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, 'SYNTHETIC', () => clock.nowIso(), 'enum-test');
    ledger = new LedgerService(driver, clock, ids);
    bookId = (await ledger.bootstrapBook()).id;
  });

  afterEach(async () => {
    await driver.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('classifies LIQUID, ALLOCATED_SAVINGS, RECEIVABLE, CUSTODY, RESTRICTED, and LIABILITY distinctly', async () => {
    const specs: readonly {
      readonly liquidity: Exclude<LiquidityClass, 'SYSTEM'>;
      readonly subType: AccountSubType;
      readonly accountClass: 'ASSET' | 'LIABILITY';
      readonly amount: number;
      readonly includeInNetWorth: boolean;
    }[] = [
      { liquidity: 'LIQUID', subType: 'CASH', accountClass: 'ASSET', amount: 10000, includeInNetWorth: true },
      { liquidity: 'ALLOCATED_SAVINGS', subType: 'SAVINGS', accountClass: 'ASSET', amount: 20000, includeInNetWorth: true },
      { liquidity: 'RECEIVABLE', subType: 'RECEIVABLE', accountClass: 'ASSET', amount: 30000, includeInNetWorth: true },
      { liquidity: 'CUSTODY', subType: 'CUSTODY', accountClass: 'ASSET', amount: 40000, includeInNetWorth: false },
      { liquidity: 'RESTRICTED', subType: 'RESTRICTED_REWARDS', accountClass: 'ASSET', amount: 50000, includeInNetWorth: false },
      { liquidity: 'LIABILITY', subType: 'LIABILITY', accountClass: 'LIABILITY', amount: 15000, includeInNetWorth: true },
    ];

    // Confirm all non-SYSTEM enum values are covered
    expect(specs.map((s) => s.liquidity).sort()).toEqual(
      LIQUIDITY_CLASSES.filter((c) => c !== 'SYSTEM').sort(),
    );

    const created: Record<string, string> = {};
    for (const s of specs) {
      const acct = await ledger.createAccount({
        bookId,
        accountClass: s.accountClass,
        subType: s.subType,
        liquidityClass: s.liquidity,
        currencyCode: 'EGP',
        nameEn: s.liquidity,
        nameAr: s.liquidity,
        includeInNetWorth: s.includeInNetWorth,
      });
      created[s.liquidity] = acct.id;
    }

    // Post opening balances for all ASSET classes
    for (const s of specs) {
      if (s.accountClass === 'ASSET') {
        await ledger.postOpeningBalance({
          bookId,
          accountId: created[s.liquidity]!,
          amountMinor: s.amount,
          localDate: '2026-12-01',
        });
      }
    }

    // Post a 150.00 EGP expense funded by LIABILITY to create a 15,000 liability without touching liquid cash
    await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 15000,
      fundingSources: [{ accountId: created.LIABILITY!, amountMinor: 15000 }],
      localDate: '2026-12-02',
    });

    const summary = await ledger.getBookBalancesSummary(bookId);
    expect(summary.availableLiquidMinor).toBe(10000); // ONLY LIQUID (not savings/receivables/custody/restricted)
    expect(summary.allocatedSavingsMinor).toBe(20000);
    expect(summary.receivablesMinor).toBe(30000);
    expect(summary.custodyMinor).toBe(40000);
    expect(summary.restrictedRewardsMinor).toBe(50000);
    expect(summary.liabilitiesMinor).toBe(15000);
    // Gross net worth assets = 10000 + 20000 + 30000 = 60000 (custody & restricted excluded)
    expect(summary.grossNetWorthAssetsMinor).toBe(60000);
    // Net worth = 60000 - 15000 = 45000
    expect(summary.netWorthMinor).toBe(45000);
  });
});
