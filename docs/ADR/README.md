# Architecture Decision Records (ADRs)

All baseline ADRs (ADR-001 through ADR-010) were reviewed and approved by the owner in Phase 0 ([docs/PHASE_REPORTS/PHASE_0.md](../PHASE_REPORTS/PHASE_0.md#6-قرارات-المعمارية-adrs-001010)):

- **ADR-001:** Balanced Double-Entry Ledger & Append-Only Reversal Model
- **ADR-002:** Integer Minor Units (`SafeInteger`), `decimal.js` FX & Deterministic Rounding
- **ADR-003:** Timezone (`Africa/Cairo` default), Overnight Shifts, DST & Deterministic Clock Injection
- **ADR-004:** Cash-Basis Personal Ledger + Separate Work Receivable Subledger
- **ADR-005:** Local Security, `android:allowBackup=false`, Fail-Closed SQLCipher & Key Lifecycle
- **ADR-006:** Atomic Backup (`.swbak`, Manifest + SHA-256 + AEAD + KDF) & Restore-to-New-File Protocol
- **ADR-007:** Greenfield `REAL` vs `SYNTHETIC` Database Isolation (`shiftwallet_real.db` / `shiftwallet_demo.db`)
- **ADR-008:** `expo-router` 5-Tab Navigation + Thin Route Wrappers for Real-SQLite UI Tests
- **ADR-009:** Defensive Import Pipeline (ZIP/XLSX/CSV/JSON), Quarantine Visibility & Scoped Undo
- **ADR-010:** Offline-First Core — Multi-Device Sync, LAN Desktop & Cloud Deferred to Phase 7+

New or amended ADRs introduced in later phases will be added as individual files (`ADR-011-*.md`, etc.) in this directory.
