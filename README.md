# ShiftWallet

Offline-first personal finance & work-shift/payroll application built with **Expo SDK 58**, **React Native 0.88**, **TypeScript (strict)**, and **SQLite** (balanced double-entry ledger).

## Status
- **Phase 0 (Specification, Preflight & Language Notebook Audit):** Approved ([docs/PHASE_REPORTS/PHASE_0.md](./docs/PHASE_REPORTS/PHASE_0.md))
- **Phase 1 (Foundation & Balanced Ledger):** Implemented and verified locally on real SQLite (synthetic fixtures only)

## Local Setup & Verification
```bash
npm ci
npm run check:sdk
npm run doctor
npm run typecheck
npm run test:ci
```

## Architecture & Governance Docs
- [Master Specification](./docs/MASTER_SPEC.md)
- [Engineering Lessons & Mandatory QA Rules](./docs/ENGINEERING_LESSONS.md)
- [Phase 0 Audit, ERD, ADRs & Traceability Matrix](./docs/PHASE_REPORTS/PHASE_0.md)
- [Decisions Register](./docs/DECISIONS.md)
- [Changelog](./docs/CHANGELOG.md)
- [Bugs Log](./docs/BUGS.md)

## Data Privacy
- Offline-first by default (`tests/domain/noNetwork.test.ts` enforces zero network calls in shipped code).
- `android.allowBackup = false` prevents automatic cloud backup of local SQLite files.
- Real user financial data and `.mmbak` files are never committed or used in tests/CI.
