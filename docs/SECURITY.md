# ShiftWallet — Security & Privacy Architecture (SECURITY.md)

- **Offline-First Defaults (S01):** Zero ads, trackers, telemetry, or external AI/network calls in shipped code (enforced by `tests/domain/noNetwork.test.ts`).
- **Android Cloud Backup Disabled:** `android.allowBackup = false` in `app.json` prevents Android Auto Backup from copying local SQLite databases to Google Drive silently.
- **SQLCipher At-Rest Encryption (S02 / D1):** `expo-sqlite` configured with `useSQLCipher: true` and `enableFTS: true`. `openDatabaseAtPath` fails closed if an encryption key is supplied and `PRAGMA cipher_version` is absent (never silently falls back to plaintext SQLite).
- **Key Lifecycle:** Encryption keys and PIN hashes belong strictly in OS Keystore (`expo-secure-store`, Phase 2) — never in SQLite `app_settings`, logs, or backups.
- **No Raw SQL / Data Leakage:** `toUserErrorSentence` and `safeDiagnosticCode` sanitize all database errors before rendering in UI or `AppErrorBoundary`.
- **Encrypted Backups & Atomic Restore (S03–S04, Phase 2):** Versioned `.swbak` manifest, SHA-256 checksums, WAL-consistent snapshot, attachments, vetted AEAD + password KDF (`@noble/ciphers`, `@noble/hashes`), fail-closed on wrong password/tampering, restore-to-new-file with atomic swap and automatic rollback.
- **Data Isolation (D3):** Strict separation between `shiftwallet_real.db` (`kind='REAL'`) and `shiftwallet_demo.db` (`kind='SYNTHETIC'`) protected by immutable `database_identity` table.
