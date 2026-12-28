import type { Migration } from '../db/migrator';
import { migration001FoundationLedger } from './001_foundation_ledger';
import { migration002Phase2FinanceAndBudgets } from './002_phase2_finance_and_budgets';

export const MIGRATIONS: readonly Migration[] = Object.freeze([
  migration001FoundationLedger,
  migration002Phase2FinanceAndBudgets,
]);

export const LATEST_SCHEMA_VERSION = 2;
