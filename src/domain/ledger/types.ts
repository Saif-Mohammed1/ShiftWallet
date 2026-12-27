import type { MinorUnits } from '../money/money';

export const ACCOUNT_CLASSES = ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'] as const;
export type AccountClass = (typeof ACCOUNT_CLASSES)[number];

export const ACCOUNT_SUB_TYPES = [
  'CASH',
  'BANK',
  'CARD',
  'EWALLET',
  'SAVINGS',
  'RECEIVABLE',
  'LIABILITY',
  'CUSTODY',
  'RESTRICTED_REWARDS',
  'SYSTEM',
] as const;
export type AccountSubType = (typeof ACCOUNT_SUB_TYPES)[number];

export const LIQUIDITY_CLASSES = [
  'LIQUID',
  'ALLOCATED_SAVINGS',
  'RECEIVABLE',
  'LIABILITY',
  'CUSTODY',
  'RESTRICTED',
  'SYSTEM',
] as const;
export type LiquidityClass = (typeof LIQUIDITY_CLASSES)[number];

export const SYSTEM_ACCOUNT_ROLES = [
  'OPENING_EQUITY',
  'EXPENSE_CONTROL',
  'INCOME_CONTROL',
  'FX_CLEARING',
  'ADJUSTMENT_EQUITY',
] as const;
export type SystemAccountRole = (typeof SYSTEM_ACCOUNT_ROLES)[number];

export const TRANSACTION_KINDS = [
  'OPENING',
  'EXPENSE',
  'INCOME',
  'TRANSFER',
  'ADJUSTMENT',
  'REVERSAL',
  'DEBT_EVENT',
  'GAMEYA_EVENT',
  'REFUND',
  'PAY_RECEIPT',
] as const;
export type TransactionKind = (typeof TRANSACTION_KINDS)[number];

export const TRANSACTION_STATUSES = ['POSTED', 'REVERSED', 'VOIDED'] as const;
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number];

export const JOURNAL_ENTRY_STATUSES = ['POSTED', 'REVERSED'] as const;
export type JournalEntryStatus = (typeof JOURNAL_ENTRY_STATUSES)[number];

export const TRANSACTION_SOURCES = ['MANUAL', 'IMPORT', 'PAYROLL', 'SCHEDULE'] as const;
export type TransactionSource = (typeof TRANSACTION_SOURCES)[number];

export const CATEGORY_KINDS = ['EXPENSE', 'INCOME'] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];

/**
 * Signed posting line in double-entry convention:
 * - Positive (+) = Debit (increases ASSET / EXPENSE; decreases LIABILITY / EQUITY / INCOME)
 * - Negative (-) = Credit (increases LIABILITY / EQUITY / INCOME; decreases ASSET / EXPENSE)
 */
export interface PostingDraft {
  readonly accountId: string;
  readonly currencyCode: string;
  readonly nativeAmountMinor: MinorUnits;
  readonly bookAmountMinor: MinorUnits;
  readonly fxRateDecimal: string;
  readonly categoryId?: string | null;
  readonly personId?: string | null;
  readonly memo?: string | null;
}

export interface SplitDraft {
  readonly amountMinor: MinorUnits;
  readonly categoryId?: string | null;
  readonly personId?: string | null;
  readonly projectId?: string | null;
  readonly memo?: string | null;
}
