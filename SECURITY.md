# Security Policy — ShiftWallet

## Security Architecture Overview

ShiftWallet is built as an **offline-first, privacy-by-default** personal finance and shift/payroll application for Android.

### Core Protections Implemented
- **Zero Network Calls by Default (`S01`):** Shipped application code contains zero telemetry, ads, trackers, analytics, or external API calls (enforced by automated guard [`tests/domain/noNetwork.test.ts`](./tests/domain/noNetwork.test.ts)).
- **At-Rest Database Encryption (`S02`):** Uses `expo-sqlite` with **SQLCipher** (`useSQLCipher: true`, `PRAGMA cipher_version` verified at startup). Opening fails closed if SQLCipher is unavailable or if an incorrect key is supplied — the app never silently falls back to plaintext SQLite or creates an empty decoy database on key mismatch.
- **OS Keystore Key Management:** The 256-bit SQLCipher encryption key and App Lock PIN hashes are stored strictly in Android Keystore via `expo-secure-store` — never inside SQLite `app_settings`, application logs, or backups.
- **Android Cloud Backup Disabled:** `android.allowBackup = false` in [`app.json`](./app.json) prevents Android Auto Backup from silently copying local database files to cloud storage.
- **Encrypted Portable Backups (`.swbak`, `S03–S04`):** Backups are password-encrypted using `PBKDF2-HMAC-SHA256` + `AES-256-GCM` (`@noble/hashes` & `@noble/ciphers`), wrapped with a versioned manifest and SHA-256 integrity checks. Restores unpack into a staged file, verify integrity & double-entry ledger balance before swapping, and automatically roll back to `.previous` if swap or post-swap verification fails.
- **Strict Real vs. Synthetic Isolation:** Production/real databases (`shiftwallet_real.db`) and synthetic/demo databases (`shiftwallet_demo.db`) are isolated by immutable `database_identity` metadata; cross-kind restore or import is refused.
- **Sanitized Error Handling:** User-facing errors pass through `toUserErrorSentence` and `safeDiagnosticCode` so raw SQL statements, file paths, or financial records are never exposed in UI or error boundaries.
- **CI/CD & Artifact Hygiene:** Automated E2E tests use **100% synthetic fixtures only**, never real personal financial data. CI workflows enforce least-privilege `GITHUB_TOKEN` permissions, pinned action commit SHAs, strict input allowlists, and fail-closed checks blocking `.db`, `.swbak`, `.mmbak`, `.env`, or keystore files from ever being uploaded as GitHub Actions artifacts.

---

## Important Security Notice: Preview Builds & Signing Keys

> **WARNING:** Development and preview APKs produced during Phases 1–4.1 are signed with the standard Android/React Native **debug keystore** (`SHA-256: fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`) solely for reproducible local/CI verification and synthetic testing.
>
> - **Do NOT store real personal financial data in a debug-signed preview APK.**
> - Before any personal production use or public distribution (Phase 8), builds must be signed with a private, owner-held production release keystore stored strictly outside Git, migrating data cleanly via encrypted `.swbak` backup/restore.

---

## Reporting a Vulnerability

If you discover a security vulnerability in ShiftWallet:

1. **Do NOT open a public GitHub Issue** with exploit details or proof-of-concept payloads.
2. Report it privately using **GitHub Private Vulnerability Reporting** (Security tab → *Report a vulnerability*) or contact the repository owner (`@Saif-Mohammed1`) directly.
3. Please include:
   - Affected file(s), component, or workflow
   - Clear reproduction steps or threat scenario
   - Potential impact and suggested remediation (if known)

The repository owner will acknowledge receipt and investigate valid reports promptly.
