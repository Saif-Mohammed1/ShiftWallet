import { DomainError } from '../../core/domain/errors';
import { assertSafeMinor, assertValidFxRate, sumMinor, type MinorUnits } from '../money/money';
import type { PostingDraft, SplitDraft } from './types';

/**
 * Enforces non-negotiable double-entry accounting invariants (Master Spec §2.1):
 * 1. At least 2 postings per journal entry.
 * 2. Every posting has non-zero integer minor units within safe bounds and valid FX rate.
 * 3. Book-currency sum across all postings MUST equal exactly 0.
 * 4. For single-currency entries, native-currency sum MUST also equal exactly 0.
 */
export function assertBalancedPostings(postings: readonly PostingDraft[]): void {
  if (postings.length < 2) {
    throw new DomainError(
      'INVALID_POSTING_COUNT',
      `A journal entry requires at least 2 postings, got ${postings.length}`,
    );
  }

  for (let i = 0; i < postings.length; i += 1) {
    const line = postings[i]!;
    if (!line.accountId || line.accountId.trim() === '') {
      throw new DomainError('INVALID_INPUT', `Posting at index ${i} is missing accountId`);
    }
    if (!line.currencyCode || line.currencyCode.trim() === '') {
      throw new DomainError('INVALID_CURRENCY', `Posting at index ${i} is missing currencyCode`);
    }
    const native = assertSafeMinor(line.nativeAmountMinor, `postings[${i}].nativeAmountMinor`);
    const book = assertSafeMinor(line.bookAmountMinor, `postings[${i}].bookAmountMinor`);
    if (native === 0 || book === 0) {
      throw new DomainError(
        'INVALID_MONEY_AMOUNT',
        `Posting at index ${i} cannot have a zero native or book amount`,
      );
    }
    if (Math.sign(native) !== Math.sign(book)) {
      throw new DomainError(
        'UNBALANCED_JOURNAL',
        `Posting at index ${i} has conflicting debit/credit signs between native and book amounts`,
      );
    }
    assertValidFxRate(line.fxRateDecimal);
  }

  const bookSum = sumMinor(postings.map((p) => p.bookAmountMinor));
  if (bookSum !== 0) {
    throw new DomainError(
      'UNBALANCED_JOURNAL',
      `Journal entry is unbalanced in book currency: sum = ${bookSum}`,
    );
  }

  const distinctCurrencies = new Set(postings.map((p) => p.currencyCode));
  if (distinctCurrencies.size === 1) {
    const nativeSum = sumMinor(postings.map((p) => p.nativeAmountMinor));
    if (nativeSum !== 0) {
      throw new DomainError(
        'UNBALANCED_JOURNAL',
        `Single-currency journal entry is unbalanced in native currency: sum = ${nativeSum}`,
      );
    }
  }
}

/**
 * Enforces that split lines sum exactly to the parent transaction total (Master Spec F05 / T04).
 */
export function assertSplitsMatchTotal(
  totalAmountMinor: MinorUnits,
  splits: readonly SplitDraft[],
): void {
  const total = assertSafeMinor(totalAmountMinor, 'totalAmountMinor');
  if (splits.length === 0) return;

  for (let i = 0; i < splits.length; i += 1) {
    const split = splits[i]!;
    const amount = assertSafeMinor(split.amountMinor, `splits[${i}].amountMinor`);
    if (amount <= 0) {
      throw new DomainError('INVALID_MONEY_AMOUNT', `Split at index ${i} must be > 0`);
    }
  }

  const splitSum = sumMinor(splits.map((s) => s.amountMinor));
  if (splitSum !== total) {
    throw new DomainError(
      'SPLIT_SUM_MISMATCH',
      `Split sum (${splitSum}) does not equal transaction total (${total})`,
    );
  }
}
