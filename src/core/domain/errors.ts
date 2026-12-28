/**
 * Typed domain and persistence error classes. Every error carries a stable
 * machine-readable code so UI error mappers never expose raw SQLite messages
 * (Engineering Lesson 17 / B-144).
 */
export type DomainErrorCode =
  | 'INVALID_MONEY_AMOUNT'
  | 'MONEY_OVERFLOW'
  | 'CURRENCY_MISMATCH'
  | 'INVALID_CURRENCY'
  | 'INVALID_FX_RATE'
  | 'UNBALANCED_JOURNAL'
  | 'INVALID_POSTING_COUNT'
  | 'SPLIT_SUM_MISMATCH'
  | 'SPLIT_TOTAL_MISMATCH'
  | 'ACCOUNT_NOT_FOUND'
  | 'ACCOUNT_ARCHIVED'
  | 'ACCOUNT_HAS_HISTORY'
  | 'CATEGORY_NOT_FOUND'
  | 'CATEGORY_KIND_MISMATCH'
  | 'TRANSACTION_NOT_FOUND'
  | 'TRANSACTION_ALREADY_REVERSED'
  | 'DUPLICATE_EXTERNAL_KEY'
  | 'BOOK_NOT_FOUND'
  | 'PERSON_NOT_FOUND'
  | 'RECOVERY_EXCEEDS_RECEIVABLE'
  | 'REPAY_EXCEEDS_LIABILITY'
  | 'OFFSET_DIFFERENT_PEOPLE_FORBIDDEN'
  | 'OFFSET_CONSENT_REQUIRED'
  | 'OFFSET_EXCEEDS_AVAILABLE_BALANCE'
  | 'REFUND_TARGET_NOT_EXPENSE'
  | 'REFUND_TARGET_NOT_POSTED'
  | 'REFUND_EXCEEDS_ORIGINAL'
  | 'HOLD_NOT_FOUND'
  | 'HOLD_ALREADY_RESOLVED'
  | 'RECONCILIATION_CONFIRM_REQUIRED'
  | 'RECONCILIATION_NOT_FOUND'
  | 'RECONCILIATION_ALREADY_DONE'
  | 'INVALID_DATE_RANGE'
  | 'BUDGET_NOT_FOUND'
  | 'INVALID_PIN'
  | 'INVALID_INPUT'
  | 'ENUM_VALUE_UNSUPPORTED';

export type PersistenceErrorCode =
  | 'MIGRATION_CHECKSUM_MISMATCH'
  | 'DATABASE_IDENTITY_MISSING'
  | 'DATABASE_KIND_MISMATCH'
  | 'DATABASE_CLOSED'
  | 'SQLCIPHER_NOT_AVAILABLE'
  | 'SQLCIPHER_WRONG_KEY'
  | 'SQLCIPHER_KEY_INVALID'
  | 'SQLCIPHER_KEY_MISSING_FOR_EXISTING_DB'
  | 'SQLCIPHER_KEY_WRITE_FAILED'
  | 'DATABASE_PATH_MISMATCH'
  | 'INTEGRITY_CHECK_FAILED'
  | 'BACKUP_NO_IDENTITY'
  | 'BACKUP_UNSUPPORTED_VERSION'
  | 'BACKUP_INVALID'
  | 'BACKUP_CHECKSUM_MISMATCH'
  | 'BACKUP_PASSWORD_WEAK'
  | 'BACKUP_CORRUPTED'
  | 'BACKUP_TAMPERED'
  | 'BACKUP_WRONG_PASSWORD'
  | 'PERSISTENCE_FAILED';

export class DomainError extends Error {
  readonly code: DomainErrorCode;

  constructor(code: DomainErrorCode, message: string) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
  }
}

export class PersistenceError extends Error {
  readonly code: PersistenceErrorCode;

  constructor(code: PersistenceErrorCode, message: string) {
    super(message);
    this.name = 'PersistenceError';
    this.code = code;
  }
}
