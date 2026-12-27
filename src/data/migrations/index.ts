import type { Migration } from '../db/migrator';
import { migration001FoundationLedger } from './001_foundation_ledger';

export const MIGRATIONS: readonly Migration[] = Object.freeze([
  migration001FoundationLedger,
]);

export const LATEST_SCHEMA_VERSION = 1;
