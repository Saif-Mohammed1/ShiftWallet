import { DomainError, PersistenceError } from '../../core/domain/errors';
import type { AppLocale } from '../../i18n/formatDate';
import { STRINGS } from '../../i18n/strings';

/**
 * Single boundary that translates any thrown error into a human-readable AR/EN sentence
 * and a safe, copyable diagnostic code (Engineering Lesson 17 & B-129 / B-144).
 *
 * NEVER leaks raw SQLite messages (`SQLITE_`, `Error code 19:`, `UNIQUE constraint failed`)
 * or user values/identifiers to the UI.
 */

const LOOKS_RAW_SQL =
  /(^Error code \d+:|SQLITE_|constraint failed|no such table|no such column|UNIQUE constraint|FOREIGN KEY constraint|CHECK constraint|database is locked|malformed database)/i;

const SAFE_SQL_PHRASES = [
  'FOREIGN KEY constraint failed',
  'UNIQUE constraint failed',
  'CHECK constraint failed',
  'NOT NULL constraint failed',
  'database is locked',
  'database or disk is full',
  'disk I/O error',
  'malformed database',
];

export function toUserErrorSentence(error: unknown, locale: AppLocale = 'ar'): string {
  const dict = STRINGS[locale].errors;

  if (error instanceof DomainError) {
    switch (error.code) {
      case 'UNBALANCED_JOURNAL':
      case 'INVALID_POSTING_COUNT':
      case 'SPLIT_SUM_MISMATCH':
        return dict.unbalancedJournal;
      case 'INVALID_MONEY_AMOUNT':
      case 'MONEY_OVERFLOW':
      case 'INVALID_CURRENCY':
      case 'INVALID_FX_RATE':
        return dict.invalidMoney;
      case 'ACCOUNT_ARCHIVED':
        return dict.accountArchived;
      case 'ACCOUNT_HAS_HISTORY':
        return dict.accountHasHistory;
      case 'DUPLICATE_EXTERNAL_KEY':
        return dict.duplicateExternalKey;
      default:
        return dict.genericPersistence;
    }
  }

  if (error instanceof PersistenceError) {
    return dict.genericPersistence;
  }

  const message = error instanceof Error ? error.message : String(error);
  if (LOOKS_RAW_SQL.test(message)) {
    return dict.genericPersistence;
  }

  return dict.genericPersistence;
}

/**
 * Produces a short, copyable diagnostic tag containing ONLY error class, typed error code,
 * or an allowlisted generic SQLite phrase — never user amounts, notes, paths, or account names.
 */
export function safeDiagnosticCode(error: unknown): string {
  if (error instanceof DomainError || error instanceof PersistenceError) {
    return `${error.name}:${error.code}`;
  }
  const name = error instanceof Error ? error.name : 'UnknownError';
  const message = error instanceof Error ? error.message : '';
  const phrase = SAFE_SQL_PHRASES.find((candidate) => message.includes(candidate));
  return phrase ? `${name}:${phrase}` : `${name}:UNEXPECTED`;
}
