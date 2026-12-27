# ShiftWallet — Implementation Roadmap (ROADMAP.md)

| Phase | Deliverables | Gate |
|---|---|---|
| **Phase 0** | Preflight, Language Notebook Reuse Matrix, ERD, ADRs 001–010, Traceability Matrix, Risk Register | Owner Approval (**DONE**) |
| **Phase 1** | Expo SDK 58 TS Strict, Single-Sourced DB, Migration 001, Exact Money/FX, Balanced Double-Entry Ledger, Seed Pack, i18n/RTL, ErrorBoundary, Fast CI | All invariants pass on real SQLite, synthetic fixtures only (**CURRENT**) |
| **Phase 2** | Finance UI (Transactions, Splits, Transfers, People/IOUs, Refunds, Holds, Reconciliation, Budgets, Search/Undo/Archive), CSV/JSON Export, Encrypted Backup & Atomic Restore, First Android E2E Harness | E2E workflows + restore/failed-restore safety |
| **Phase 3** | Work Core (Jobs, Templates, Rotations, Overnight/DST, Payroll Engine, Effective Rates, Pay Periods, Pay Receipt → Finance Link, Calendar UI) | OT/overnight/partial pay tests, zero duplicate ledger postings |
| **Phase 4** | Unified Home & Financial Calendar, Work Costs, Reports, Cashflow Forecast/Scenarios, Recurring Bills, Goals, Gameya/Installments, Leave & Reminders | Cross-module acceptance + Physical Android smoke |
| **Phase 5** | Multiple Books, Bulk Tools & Rules, Attachments, Excel/PDF Export, Widgets & ICS Share, UI Polish | Permission tests, attachment backups, 10k+ benchmark |
| **Phase 6** | Migration & Preview (Inspect owner-approved copy, dry-run reconciliation, atomic import, Preview APK) | Explicit owner approval before real data |
| **Phase 7** | Optional Connected Features (Google Drive/Calendar, opt-in Sync, LAN Desktop, Smart Inbox) | Approved security design + conflict/dedup tests |
| **Phase 8** | Optional Read-Only AI Insights & Store Distribution | Explicit consent + privacy disclosure + verified signing |
