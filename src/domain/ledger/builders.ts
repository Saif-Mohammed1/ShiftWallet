import { DomainError } from '../../core/domain/errors';
import {
  addMinor,
  assertPositiveMinor,
  assertValidFxRate,
  convertMinorByFx,
  negateMinor,
  sumMinor,
  type MinorUnits,
} from '../money/money';
import { assertBalancedPostings, assertSplitsMatchTotal } from './invariants';
import type { PostingDraft, SplitDraft } from './types';

/**
 * Pure TypeScript posting builders for every core Phase 1 financial operation.
 * Each builder guarantees balanced postings via `assertBalancedPostings`.
 */

export function buildOpeningBalancePostings(params: {
  readonly accountId: string;
  readonly openingEquityAccountId: string;
  readonly currencyCode: string;
  readonly amountMinor: MinorUnits;
  readonly bookAmountMinor?: MinorUnits;
  readonly fxRateDecimal?: string;
}): readonly PostingDraft[] {
  const amount = assertPositiveMinor(params.amountMinor, 'opening balance');
  const bookAmount = assertPositiveMinor(params.bookAmountMinor ?? amount, 'opening book amount');
  const fx = params.fxRateDecimal ?? '1';
  assertValidFxRate(fx);

  const postings: PostingDraft[] = [
    {
      accountId: params.accountId,
      currencyCode: params.currencyCode,
      nativeAmountMinor: amount,
      bookAmountMinor: bookAmount,
      fxRateDecimal: fx,
    },
    {
      accountId: params.openingEquityAccountId,
      currencyCode: params.currencyCode,
      nativeAmountMinor: negateMinor(amount),
      bookAmountMinor: negateMinor(bookAmount),
      fxRateDecimal: fx,
    },
  ];
  assertBalancedPostings(postings);
  return Object.freeze(postings);
}

export interface FundingSource {
  readonly accountId: string;
  readonly amountMinor: MinorUnits;
  readonly personId?: string | null;
  readonly memo?: string | null;
}

/**
 * Builds an expense journal entry supporting:
 * - Single category expense (T02)
 * - Split purchase across multiple categories with ONE credit to cash (T04)
 * - Multi-funding purchase, e.g., 30 bill paid 20 cash + 10 borrowed liability (T56)
 */
export function buildExpensePostings(params: {
  readonly expenseControlAccountId: string;
  readonly currencyCode: string;
  readonly totalAmountMinor: MinorUnits;
  readonly fundingSources: readonly FundingSource[];
  readonly categoryId?: string | null;
  readonly splits?: readonly SplitDraft[];
  readonly fxRateDecimal?: string;
  readonly sourceMinorUnit?: number;
  readonly bookMinorUnit?: number;
}): readonly PostingDraft[] {
  const total = assertPositiveMinor(params.totalAmountMinor, 'expense total');
  if (params.fundingSources.length === 0) {
    throw new DomainError('INVALID_INPUT', 'At least one funding source is required');
  }

  const fundingSum = sumMinor(
    params.fundingSources.map((src, i) => assertPositiveMinor(src.amountMinor, `funding[${i}]`)),
  );
  if (fundingSum !== total) {
    throw new DomainError(
      'UNBALANCED_JOURNAL',
      `Funding sources sum (${fundingSum}) does not equal expense total (${total})`,
    );
  }

  const fx = params.fxRateDecimal ?? '1';
  assertValidFxRate(fx);
  const toBook = (native: MinorUnits): MinorUnits =>
    fx === '1' && (params.sourceMinorUnit ?? 2) === (params.bookMinorUnit ?? 2)
      ? native
      : convertMinorByFx(native, params.sourceMinorUnit ?? 2, params.bookMinorUnit ?? 2, fx);

  const debitLines: PostingDraft[] = [];
  if (params.splits && params.splits.length > 0) {
    assertSplitsMatchTotal(total, params.splits);
    for (const split of params.splits) {
      debitLines.push({
        accountId: params.expenseControlAccountId,
        currencyCode: params.currencyCode,
        nativeAmountMinor: split.amountMinor,
        bookAmountMinor: toBook(split.amountMinor),
        fxRateDecimal: fx,
        categoryId: split.categoryId ?? null,
        personId: split.personId ?? null,
        memo: split.memo ?? null,
      });
    }
  } else {
    debitLines.push({
      accountId: params.expenseControlAccountId,
      currencyCode: params.currencyCode,
      nativeAmountMinor: total,
      bookAmountMinor: toBook(total),
      fxRateDecimal: fx,
      categoryId: params.categoryId ?? null,
    });
  }

  const creditLines: PostingDraft[] = params.fundingSources.map((src) => ({
    accountId: src.accountId,
    currencyCode: params.currencyCode,
    nativeAmountMinor: negateMinor(src.amountMinor),
    bookAmountMinor: negateMinor(toBook(src.amountMinor)),
    fxRateDecimal: fx,
    personId: src.personId ?? null,
    memo: src.memo ?? null,
  }));

  const postings = [...debitLines, ...creditLines];
  assertBalancedPostings(postings);
  return Object.freeze(postings);
}

export function buildIncomePostings(params: {
  readonly destinationAccountId: string;
  readonly incomeControlAccountId: string;
  readonly currencyCode: string;
  readonly amountMinor: MinorUnits;
  readonly categoryId?: string | null;
  readonly fxRateDecimal?: string;
  readonly sourceMinorUnit?: number;
  readonly bookMinorUnit?: number;
}): readonly PostingDraft[] {
  const amount = assertPositiveMinor(params.amountMinor, 'income amount');
  const fx = params.fxRateDecimal ?? '1';
  assertValidFxRate(fx);
  const bookAmount =
    fx === '1' && (params.sourceMinorUnit ?? 2) === (params.bookMinorUnit ?? 2)
      ? amount
      : convertMinorByFx(amount, params.sourceMinorUnit ?? 2, params.bookMinorUnit ?? 2, fx);

  const postings: PostingDraft[] = [
    {
      accountId: params.destinationAccountId,
      currencyCode: params.currencyCode,
      nativeAmountMinor: amount,
      bookAmountMinor: bookAmount,
      fxRateDecimal: fx,
    },
    {
      accountId: params.incomeControlAccountId,
      currencyCode: params.currencyCode,
      nativeAmountMinor: negateMinor(amount),
      bookAmountMinor: negateMinor(bookAmount),
      fxRateDecimal: fx,
      categoryId: params.categoryId ?? null,
    },
  ];
  assertBalancedPostings(postings);
  return Object.freeze(postings);
}

/**
 * Same-currency transfer with optional independent fee expense (Master Spec §2.1 / T03).
 * Principal is neither income nor expense; only the fee hits EXPENSE_CONTROL.
 */
export function buildTransferPostings(params: {
  readonly fromAccountId: string;
  readonly toAccountId: string;
  readonly currencyCode: string;
  readonly amountMinor: MinorUnits;
  readonly feeMinor?: MinorUnits;
  readonly expenseControlAccountId?: string;
  readonly feeCategoryId?: string | null;
  readonly fxRateDecimal?: string;
  readonly sourceMinorUnit?: number;
  readonly bookMinorUnit?: number;
}): readonly PostingDraft[] {
  if (params.fromAccountId === params.toAccountId) {
    throw new DomainError('INVALID_INPUT', 'Transfer source and destination accounts must differ');
  }
  const amount = assertPositiveMinor(params.amountMinor, 'transfer amount');
  const fee = params.feeMinor ?? 0;
  if (fee < 0) {
    throw new DomainError('INVALID_MONEY_AMOUNT', 'Transfer fee cannot be negative');
  }
  const fx = params.fxRateDecimal ?? '1';
  assertValidFxRate(fx);
  const toBook = (native: MinorUnits): MinorUnits =>
    fx === '1' && (params.sourceMinorUnit ?? 2) === (params.bookMinorUnit ?? 2)
      ? native
      : convertMinorByFx(native, params.sourceMinorUnit ?? 2, params.bookMinorUnit ?? 2, fx);

  const postings: PostingDraft[] = [
    {
      accountId: params.toAccountId,
      currencyCode: params.currencyCode,
      nativeAmountMinor: amount,
      bookAmountMinor: toBook(amount),
      fxRateDecimal: fx,
    },
    {
      accountId: params.fromAccountId,
      currencyCode: params.currencyCode,
      nativeAmountMinor: negateMinor(addMinor(amount, fee)),
      bookAmountMinor: negateMinor(addMinor(toBook(amount), fee > 0 ? toBook(fee) : 0)),
      fxRateDecimal: fx,
    },
  ];

  if (fee > 0) {
    if (!params.expenseControlAccountId) {
      throw new DomainError(
        'INVALID_INPUT',
        'expenseControlAccountId is required when transfer fee > 0',
      );
    }
    postings.push({
      accountId: params.expenseControlAccountId,
      currencyCode: params.currencyCode,
      nativeAmountMinor: fee,
      bookAmountMinor: toBook(fee),
      fxRateDecimal: fx,
      categoryId: params.feeCategoryId ?? null,
      memo: 'Transfer fee',
    });
  }

  assertBalancedPostings(postings);
  return Object.freeze(postings);
}

/**
 * Multi-currency exchange preserving exact source and target native amounts,
 * captured FX rate, optional separate exchange fee, and exact book-currency balance (T12).
 */
export function buildFxExchangePostings(params: {
  readonly fromAccountId: string;
  readonly fromCurrency: string;
  readonly fromAmountMinor: MinorUnits;
  readonly fromMinorUnit: number;
  readonly fromToBookFxRate: string;
  readonly toAccountId: string;
  readonly toCurrency: string;
  readonly toAmountMinor: MinorUnits;
  readonly toMinorUnit: number;
  readonly toToBookFxRate: string;
  readonly bookMinorUnit: number;
  readonly fxClearingAccountId: string;
  readonly bookCurrency: string;
  readonly feeInFromCurrencyMinor?: MinorUnits;
  readonly expenseControlAccountId?: string;
  readonly feeCategoryId?: string | null;
}): readonly PostingDraft[] {
  if (params.fromCurrency === params.toCurrency) {
    throw new DomainError('CURRENCY_MISMATCH', 'Use buildTransferPostings for same-currency transfers');
  }
  const fromAmt = assertPositiveMinor(params.fromAmountMinor, 'fromAmountMinor');
  const toAmt = assertPositiveMinor(params.toAmountMinor, 'toAmountMinor');
  const feeAmt = params.feeInFromCurrencyMinor ?? 0;
  if (feeAmt < 0) {
    throw new DomainError('INVALID_MONEY_AMOUNT', 'Exchange fee cannot be negative');
  }

  const fromBook = convertMinorByFx(
    fromAmt,
    params.fromMinorUnit,
    params.bookMinorUnit,
    params.fromToBookFxRate,
  );
  const toBook = convertMinorByFx(
    toAmt,
    params.toMinorUnit,
    params.bookMinorUnit,
    params.toToBookFxRate,
  );
  const feeBook =
    feeAmt > 0
      ? convertMinorByFx(
          feeAmt,
          params.fromMinorUnit,
          params.bookMinorUnit,
          params.fromToBookFxRate,
        )
      : 0;

  const postings: PostingDraft[] = [
    {
      accountId: params.fromAccountId,
      currencyCode: params.fromCurrency,
      nativeAmountMinor: negateMinor(addMinor(fromAmt, feeAmt)),
      bookAmountMinor: negateMinor(addMinor(fromBook, feeBook)),
      fxRateDecimal: params.fromToBookFxRate,
    },
    {
      accountId: params.toAccountId,
      currencyCode: params.toCurrency,
      nativeAmountMinor: toAmt,
      bookAmountMinor: toBook,
      fxRateDecimal: params.toToBookFxRate,
    },
  ];

  if (feeAmt > 0) {
    if (!params.expenseControlAccountId) {
      throw new DomainError(
        'INVALID_INPUT',
        'expenseControlAccountId is required when exchange fee > 0',
      );
    }
    postings.push({
      accountId: params.expenseControlAccountId,
      currencyCode: params.fromCurrency,
      nativeAmountMinor: feeAmt,
      bookAmountMinor: feeBook,
      fxRateDecimal: params.fromToBookFxRate,
      categoryId: params.feeCategoryId ?? null,
      memo: 'Exchange fee',
    });
  }

  // Any rounding/spread residual between booked principal legs goes explicitly to FX_CLEARING,
  // never misclassified as principal expense.
  const residualBook = sumMinor(postings.map((p) => p.bookAmountMinor));
  if (residualBook !== 0) {
    postings.push({
      accountId: params.fxClearingAccountId,
      currencyCode: params.bookCurrency,
      nativeAmountMinor: negateMinor(residualBook),
      bookAmountMinor: negateMinor(residualBook),
      fxRateDecimal: '1',
      memo: 'FX valuation rounding/spread clearing',
    });
  }

  assertBalancedPostings(postings);
  return Object.freeze(postings);
}

/**
 * Exact negation of a posted journal entry's lines for append-only reversal (F01 / T47).
 */
export function buildReversalPostings(
  originalPostings: readonly PostingDraft[],
): readonly PostingDraft[] {
  assertBalancedPostings(originalPostings);
  const reversed = originalPostings.map((line) => ({
    accountId: line.accountId,
    currencyCode: line.currencyCode,
    nativeAmountMinor: negateMinor(line.nativeAmountMinor),
    bookAmountMinor: negateMinor(line.bookAmountMinor),
    fxRateDecimal: line.fxRateDecimal,
    categoryId: line.categoryId ?? null,
    personId: line.personId ?? null,
    memo: line.memo ? `Reversal: ${line.memo}` : 'Reversal',
  }));
  assertBalancedPostings(reversed);
  return Object.freeze(reversed);
}
