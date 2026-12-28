# ShiftWallet — Upgrade Test Plan: `v0.4.0` → `v0.4.1` (Zero Data Loss)

**Status:** Ready for execution (once GitHub Actions quota resets & `v0.4.1` `arm64-v8a` APK is built).  
**Scope:** In-place Android upgrade from `v0.4.0` (`versionCode: 4`, tag `phase-4-verified`) to `v0.4.1` (`versionCode: 5`) without uninstalling and with zero data loss.

---

## 1. Upgrade Compatibility Preconditions

| Check | `v0.4.0` (`phase-4-verified`) | `v0.4.1` (Phase 4.1) | Compatibility Verdict |
|---|---|---|---|
| Android `package` | `com.shiftwallet.app` | `com.shiftwallet.app` | Match |
| `versionCode` | `4` | `5` | Strictly monotonic (`5 > 4`) |
| `versionName` | `0.4.0` | `0.4.1` | Valid upgrade |
| APK Signing Cert SHA-256 (V2) | `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c` | `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c` | **Verified Identical** (in-place `adb install -r` & Android Package Installer update supported) |
| SQLite Schema Version | `4` (`0001`–`0004`) | `4` (`0001`–`0004`) | Zero destructive schema changes |
| SQLCipher DB File & Keystore Alias | `shiftwallet_real.db` / `shiftwallet_sqlcipher_key_v1` | `shiftwallet_real.db` / `shiftwallet_sqlcipher_key_v1` | Identical — existing encrypted DB opens seamlessly |
| Official Categories Auto-Seed | Manual / not auto-seeded | Auto-seeded via `INSERT OR IGNORE` (`includeStarterAccounts: false`) | **Strictly idempotent & non-financial** — adds missing official categories/tags ONLY; creates **0** accounts and **0** transactions; never modifies existing user records |
| App Lock Preferences | `app_settings` (`pin_hash` / `lock_enabled`) | Enforced by real `AppBootstrapProvider` gate | Preserved seamlessly; if App Lock was off in `v0.4.0`, remains unlocked on upgrade; if enabled, requires existing PIN |
| `android:allowBackup` | `false` | `false` | Preserved |
| `windowSoftInputMode` | default (`adjustPan`) | `adjustResize` (`softwareKeyboardLayoutMode: "resize"`) | Safe manifest-only upgrade |

---

## 2. Pre-Upgrade Safety Protocol (Owner's Real Phone)

Before installing `v0.4.1` over `v0.4.0` on any device containing data you want to keep:

1. **Do NOT uninstall `v0.4.0`** and **do NOT clear app data** (uninstalling deletes the Android Keystore SQLCipher key and local DB).
2. Open `v0.4.0` → **الإعدادات (Settings)** → **النسخ الاحتياطي والاستعادة (Backup & Restore)**.
3. Enter a strong password and create an encrypted `.swbak` backup.
4. Confirm the backup file size > 0 and keep a copy outside the app's private directory (e.g., via SAF export or file manager if available).
5. Record 3 reference numbers before upgrading:
   - Total **السيولة المتاحة (Available Liquid)**
   - Number of accounts & last transaction note/amount
   - Active job name & current payroll received/outstanding totals (if any)

---

## 3. Automated Android Emulator Upgrade Test Scenario (CI / Synthetic Only)

To prove zero-data-loss upgrade before releasing `v0.4.1` `arm64-v8a`:

1. **Install Baseline (`v0.4.0`):**
   - `adb install -r shiftwallet-v0.4.0-x86_64.apk` (with clean emulator state `pm clear com.shiftwallet.app`).
2. **Populate Pre-Upgrade Synthetic Data in `v0.4.0`:**
   - Create `Cash` (`1,000.00 EGP`) and `Bank` (`0.00 EGP`).
   - Post Expense (`120.00 EGP`), Transfer (`200.00 EGP` Cash → Bank), and a custom category (`CustomCoffee`).
   - Create Work Job (`OpsEng`, `6,000 EGP` monthly), complete 1 overnight shift, finalize period, receive `1,000.00 EGP` advance → Available Liquid = `1,880.00 EGP`.
   - Record pre-upgrade Key Fingerprint (test build only) and verify balanced ledger.
3. **In-Place Upgrade (`v0.4.0` → `v0.4.1`) WITHOUT `pm clear`:**
   - `adb install -r shiftwallet-v0.4.1-x86_64.apk`
   - Assert Android Package Manager exits `0` (`Success`) with zero `INSTALL_FAILED_UPDATE_INCOMPATIBLE` signature mismatch.
4. **Post-Upgrade Automated Assertions:**
   - App launches cleanly into Arabic RTL UI with **no crash and no ANR**.
   - `home-available-liquid` strictly equals **`1,880.00 EGP`** (exact match to pre-upgrade).
   - Finance Monthly Register displays existing `v0.4.0` transactions (`120.00`, `200.00`, `1,000.00` payroll receipt) with zero duplicates.
   - Category Manager contains BOTH the user's pre-existing `CustomCoffee` category AND the newly auto-seeded official categories (`طعام ومشروبات`, `مواصلات وتنقل`, etc.) with **zero starter accounts** and **zero synthetic transactions** added.
   - Work Calendar displays the existing completed overnight shift on the true 7-column weekday grid; Payroll shows `1,000.00` received / `5,000.00` outstanding.
   - Cold restart (`stopApp` → `launchApp clearState: false`) preserves all data; SQLCipher security check confirms:
     - Same Keystore key (identical Key FP to pre-upgrade)
     - `CIPHERTEXT` file header
     - `wrongKeyRefused: true`
     - `verifyAllJournalsBalanced(): true`
     - `PRAGMA integrity_check = ok` & `PRAGMA foreign_key_check = 0`

---

## 4. Manual Acceptance Checklist on Owner's ARM64 Device

After installing `v0.4.1` `arm64-v8a` over `v0.4.0`:

- [ ] **Upgrade Integrity:** Installed directly as an update ("تحديث") without uninstalling; all prior accounts, transactions, jobs, shifts, and balances match pre-upgrade snapshot 100%.
- [ ] **RTL & Layout (`U01`, `U02`):** Bottom tab bar runs right-to-left (`الرئيسية → المالية → العمل → التقارير → الإعدادات`), Arabic text aligns right, and currency numbers (`1,880.00 EGP`) do not flip or scatter.
- [ ] **Progressive Disclosure & Add Flows (`U03`, `U04`, `U05`):** `+ إضافة حساب` and `+ معاملة` open cleanly as bottom sheets; labels sit clearly above inputs; closing/cancelling writes nothing.
- [ ] **Monthly Register & Period Totals (`U16`, `U17`, `U21`, `U22`):** Transactions are grouped by day, period income/expense/net matches Reports exactly (including shared bills & transfer fees), and switching months isolates transactions accurately.
- [ ] **Keyboard & Search (`U20` / `B-019`):** Typing in Finance search or inside the Transaction modal does not cover inputs or leave a stuck blank gap after dismissing the keyboard; tapping a search result while the keyboard is open opens Transaction Detail on the first tap.
- [ ] **Categories & Tags (`U18`):** Official Arabic/English categories & subcategories are available; creating, renaming, and archiving a category or renaming a tag preserves history.
- [ ] **Reports & Drill-Down (`U19`):** Visual horizontal bar charts show percentages; tapping a parent category expands subcategories and drills down into the exact filtered Finance Ledger view.
- [ ] **Work Calendar (`U06`, `U07`, `U08`):** 7-column weekday grid aligns accurately with day-of-week headers, `اليوم` jumps back to today, overnight preview shows next-day duration live, and Clock-In / Complete / Cancel / Archive Job controls work smoothly.
- [ ] **Settings, App Lock & External SAF Backup (`U10`, `U11`):** Language (`ar`/`en`) and Week Start (`السبت`/`الأحد`/`الإثنين`) switch live; App Lock PIN blocks access until unlocked; `.swbak` export via Android folder picker saves to a user-chosen folder (e.g. `Downloads/`) and restores cleanly.

---

## 5. Rollback Procedure (If Any Unexpected Issue Occurs)

Android does not allow downgrading `versionCode: 5` → `4` in-place without clearing data. Therefore:
1. If an issue is discovered after upgrading, do **NOT** overwrite the pre-upgrade `.swbak` backup created in Section 2.
2. Uninstall `v0.4.1`, reinstall `v0.4.0` (`phase-4-verified`), and restore the pre-upgrade `.swbak` backup.
3. Because `v0.4.0` and `v0.4.1` share Schema v4, `.swbak` backups remain 100% forward- and backward-compatible at the database schema level.
