/**
 * Single source of truth for ShiftWallet SQLite database filenames (ADR-007).
 * Enforced by tests/platform/databasePathsAreSingleSourced.test.ts.
 */
export const REAL_DATABASE_FILE = 'shiftwallet_real.db';
export const DEMO_DATABASE_FILE = 'shiftwallet_demo.db';

export type DatabaseKind = 'REAL' | 'SYNTHETIC';
