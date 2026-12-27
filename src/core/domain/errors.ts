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
  | 'ACCOUNT_NOT_FOUND'
  | 'ACCOUNT_ARCHIVED'
  | 'ACCOUNT_HAS_HISTORY'
  | 'CATEGORY_NOT_FOUND'
  | 'CATEGORY_KIND_MISMATCH'
  | 'TRANSACTION_NOT_FOUND'
  | 'TRANSACTION_ALREADY_REVERSED'
  | 'DUPLICATE_EXTERNAL_KEY'
  | 'BOOK_NOT_FOUND'
  | 'INVALID_INPUT'
  | 'ENUM_VALUE_UNSUPPORTED';

export type PersistenceErrorCode =
  | 'MIGRATION_CHECKSUM_MISMATCH'
  | 'DATABASE_IDENTITY_MISSING'
  | 'DATABASE_KIND_MISMATCH'
  | 'SQLCIPHER_NOT_AVAILABLE'
  | 'SQLCIPHER_WRONG_KEY'
  | 'SQLCIPHER_KEY_INVALID'
  | 'SQLCIPHER_KEY_MISSING_FOR_EXISTING_DB'
  | 'SQLCIPHER_KEY_WRITE_FAILED'
  | 'DATABASE_PATH_MISMATCH'
  | 'INTEGRITY_CHECK_FAILED'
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
