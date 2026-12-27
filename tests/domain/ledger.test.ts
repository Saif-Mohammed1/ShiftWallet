import { DomainError } from '../../src/core/domain/errors';
import {
  buildExpensePostings,
  buildFxExchangePostings,
  buildOpeningBalancePostings,
  buildReversalPostings,
  buildTransferPostings,
} from '../../src/domain/ledger/builders';
import { assertBalancedPostings } from '../../src/domain/ledger/invariants';

describe('Pure double-entry ledger builders & invariants (T01-T04, T12, T56)', () => {
  it('T01: opening balance debits cash and credits opening equity (not income)', () => {
    const postings = buildOpeningBalancePostings({
      accountId: 'cash',
      openingEquityAccountId: 'sys_opening',
      currencyCode: 'EGP',
      amountMinor: 100000,
    });
    expect(postings).toHaveLength(2);
    expect(postings[0]?.nativeAmountMinor).toBe(100000);
    expect(postings[1]?.accountId).toBe('sys_opening');
    expect(postings[1]?.nativeAmountMinor).toBe(-100000);
  });

  it('T03: transfer with fee credits source once for principal+fee and isolates fee to expense', () => {
    const postings = buildTransferPostings({
      fromAccountId: 'bank',
      toAccountId: 'cash',
      currencyCode: 'EGP',
      amountMinor: 10000,
      feeMinor: 500,
      expenseControlAccountId: 'sys_expense',
      feeCategoryId: 'cat_bank_fee',
    });
    expect(postings).toHaveLength(3);
    expect(postings.find((p) => p.accountId === 'cash')?.nativeAmountMinor).toBe(10000);
    expect(postings.find((p) => p.accountId === 'bank')?.nativeAmountMinor).toBe(-10500);
    expect(postings.find((p) => p.accountId === 'sys_expense')?.nativeAmountMinor).toBe(500);
  });

  it('T04: split purchase 600 -> 300/200/100 credits cash ONCE; rejects 599 sum', () => {
    const postings = buildExpensePostings({
      expenseControlAccountId: 'sys_expense',
      currencyCode: 'EGP',
      totalAmountMinor: 60000,
      fundingSources: [{ accountId: 'cash', amountMinor: 60000 }],
      splits: [
        { amountMinor: 30000, categoryId: 'c1' },
        { amountMinor: 20000, categoryId: 'c2' },
        { amountMinor: 10000, categoryId: 'c3' },
      ],
    });
    const cashLines = postings.filter((p) => p.accountId === 'cash');
    expect(cashLines).toHaveLength(1);
    expect(cashLines[0]?.nativeAmountMinor).toBe(-60000);

    expect(() =>
      buildExpensePostings({
        expenseControlAccountId: 'sys_expense',
        currencyCode: 'EGP',
        totalAmountMinor: 60000,
        fundingSources: [{ accountId: 'cash', amountMinor: 60000 }],
        splits: [
          { amountMinor: 30000, categoryId: 'c1' },
          { amountMinor: 20000, categoryId: 'c2' },
          { amountMinor: 9900, categoryId: 'c3' },
        ],
      }),
    ).toThrow(DomainError);
  });

  it('T56: mixed bill 30 funded by 20 cash + 10 borrowed produces single 30 expense and balanced credit legs', () => {
    const postings = buildExpensePostings({
      expenseControlAccountId: 'sys_expense',
      currencyCode: 'EGP',
      totalAmountMinor: 3000,
      categoryId: 'cat_food',
      fundingSources: [
        { accountId: 'cash', amountMinor: 2000 },
        { accountId: 'liability_friend', amountMinor: 1000, personId: 'person_a' },
      ],
    });
    expect(postings).toHaveLength(3);
    expect(postings.find((p) => p.accountId === 'sys_expense')?.nativeAmountMinor).toBe(3000);
    expect(postings.find((p) => p.accountId === 'cash')?.nativeAmountMinor).toBe(-2000);
    expect(postings.find((p) => p.accountId === 'liability_friend')?.nativeAmountMinor).toBe(-1000);
  });

  it('T12: multi-currency exchange stays balanced in book currency and preserves native legs & fee', () => {
    const postings = buildFxExchangePostings({
      fromAccountId: 'usd_wallet',
      fromCurrency: 'USD',
      fromAmountMinor: 10000, // 100.00 USD
      fromMinorUnit: 2,
      fromToBookFxRate: '50.00', // 5000.00 EGP
      toAccountId: 'egp_cash',
      toCurrency: 'EGP',
      toAmountMinor: 498000, // 4980.00 EGP received (20 EGP spread)
      toMinorUnit: 2,
      toToBookFxRate: '1',
      bookMinorUnit: 2,
      fxClearingAccountId: 'sys_fx',
      bookCurrency: 'EGP',
      feeInFromCurrencyMinor: 200, // 2.00 USD fee (= 100 EGP)
      expenseControlAccountId: 'sys_expense',
      feeCategoryId: 'cat_fx_fee',
    });

    const bookSum = postings.reduce((acc, p) => acc + p.bookAmountMinor, 0);
    expect(bookSum).toBe(0);
    expect(postings.find((p) => p.accountId === 'usd_wallet')?.nativeAmountMinor).toBe(-10200);
    expect(postings.find((p) => p.accountId === 'egp_cash')?.nativeAmountMinor).toBe(498000);
    expect(postings.find((p) => p.accountId === 'sys_expense')?.nativeAmountMinor).toBe(200);
    expect(postings.find((p) => p.accountId === 'sys_fx')?.bookAmountMinor).toBe(2000);
  });

  it('rejects unbalanced postings, single-line entries, and zero-amount lines', () => {
    expect(() =>
      assertBalancedPostings([
        { accountId: 'a', currencyCode: 'EGP', nativeAmountMinor: 100, bookAmountMinor: 100, fxRateDecimal: '1' },
      ]),
    ).toThrow(DomainError);

    expect(() =>
      assertBalancedPostings([
        { accountId: 'a', currencyCode: 'EGP', nativeAmountMinor: 100, bookAmountMinor: 100, fxRateDecimal: '1' },
        { accountId: 'b', currencyCode: 'EGP', nativeAmountMinor: -99, bookAmountMinor: -99, fxRateDecimal: '1' },
      ]),
    ).toThrow(DomainError);

    expect(() =>
      assertBalancedPostings([
        { accountId: 'a', currencyCode: 'EGP', nativeAmountMinor: 0, bookAmountMinor: 0, fxRateDecimal: '1' },
        { accountId: 'b', currencyCode: 'EGP', nativeAmountMinor: 0, bookAmountMinor: 0, fxRateDecimal: '1' },
      ]),
    ).toThrow(DomainError);
  });

  it('reverses any balanced entry to exact negated balanced lines', () => {
    const orig = buildOpeningBalancePostings({
      accountId: 'cash',
      openingEquityAccountId: 'sys_opening',
      currencyCode: 'EGP',
      amountMinor: 5000,
    });
    const rev = buildReversalPostings(orig);
    expect(rev[0]?.nativeAmountMinor).toBe(-5000);
    expect(rev[1]?.nativeAmountMinor).toBe(5000);
  });
});
