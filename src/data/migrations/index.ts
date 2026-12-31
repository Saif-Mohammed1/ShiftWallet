import type { Migration } from '../db/migrator';
import { migration001FoundationLedger } from './001_foundation_ledger';
import { migration002Phase2FinanceAndBudgets } from './002_phase2_finance_and_budgets';
import { migration003Phase3WorkCore } from './003_phase3_work_core';
import { migration004Phase4IntegratedProduct } from './004_phase4_integrated_product';
import { migration005AccountGroups } from './005_v042_account_groups';
import { migration006MonthlyRules } from './006_v043_monthly_rules';
import { migration007Phase5PowerFeatures } from './007_phase5_power_features';
import { migration008Phase51PayrollAndOvertime } from './008_phase51_payroll_and_overtime';

export const MIGRATIONS: readonly Migration[] = Object.freeze([
  migration001FoundationLedger,
  migration002Phase2FinanceAndBudgets,
  migration003Phase3WorkCore,
  migration004Phase4IntegratedProduct,
  migration005AccountGroups,
  migration006MonthlyRules,
  migration007Phase5PowerFeatures,
  migration008Phase51PayrollAndOvertime,
]);

export const LATEST_SCHEMA_VERSION = 8;
