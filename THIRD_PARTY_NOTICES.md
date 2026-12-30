# Third-Party Licenses & Notices

ShiftWallet is **Source-Available (All Rights Reserved)** (see [`LICENSE`](./LICENSE)), while relying on third-party open-source libraries listed in [`package.json`](./package.json) and [`package-lock.json`](./package-lock.json). All third-party components remain subject to their respective copyrights and licenses.

---

## Key Runtime & Cryptography Dependencies

### 1. SQLCipher Community Edition (bundled via `expo-sqlite`)
- **License:** BSD-3-Clause
- **Copyright:** Copyright (c) 2008–2026, ZETETIC LLC. All rights reserved.
- **Notice:** Redistribution and use in source and binary forms, with or without modification, are permitted provided that the BSD-3-Clause conditions are met (including retention of the above copyright notice, list of conditions, and disclaimer in distributions).
- **Website:** https://www.zetetic.net/sqlcipher/

### 2. Expo SDK & Modules (`expo`, `expo-sqlite`, `expo-secure-store`, `expo-file-system`, `expo-crypto`, `expo-local-authentication`, `expo-router`, etc.)
- **License:** MIT License
- **Copyright:** Copyright (c) 2015–present 650 Industries, Inc. (Expo)

### 3. React & React Native (`react`, `react-native`, `react-native-safe-area-context`, `react-native-screens`)
- **License:** MIT License
- **Copyright:** Copyright (c) Meta Platforms, Inc. and affiliates, and respective module authors.

### 4. `@noble/ciphers` & `@noble/hashes`
- **License:** MIT License
- **Copyright:** Copyright (c) 2022–present Paul Miller (https://paulmillr.com)

### 5. `decimal.js`
- **License:** MIT License
- **Copyright:** Copyright (c) 2013–present Michael Mclaughlin

### 6. `zod`
- **License:** MIT License
- **Copyright:** Copyright (c) 2020–present Colin McDonnell

### 7. `fflate`
- **License:** MIT License
- **Copyright:** Copyright (c) 2020–present Arjun Barrett

### 8. Google Noto Sans & Noto Sans Arabic (embedded compact subsets in `src/services/phase5/pdf/notoFonts.ts`)
- **License:** SIL Open Font License 1.1 (OFL-1.1)
- **Copyright:** Copyright 2012–2026 Google LLC (https://fonts.google.com/noto)
- **Notice:** Compact Latin and Arabic/Presentation-Forms TrueType subsets are embedded strictly for offline Unicode PDF generation with full Arabic shaping and BiDi support under the SIL OFL-1.1 license.

---

## Notable Build & Test Dependencies

| Package | License | Scope / Notes |
|---|---|---|
| `better-sqlite3` | MIT | Local Node.js Jest SQLite test driver (devDependency only) |
| `@react-native-community/datetimepicker` | MIT | Official Expo-compatible native Android/iOS 24-hour Time Picker dialog |
| `jest` / `jest-expo` / `typescript` | MIT / Apache-2.0 | Local test & type-checking toolchain (devDependencies only) |
| `lightningcss` (transitive via Metro/Expo) | MPL-2.0 | Build-time CSS transform tool only (weak file-level copyleft; unmodified) |
| `node-forge` (transitive dev/build tool) | Dual `(BSD-3-Clause OR GPL-2.0)` | Used strictly under the **BSD-3-Clause** license option |

A complete dependency license inventory is maintained in `package-lock.json` (`1,160+` resolved packages; zero mandatory GPL/AGPL dependencies).

---

## Trademark & Non-Affiliation Disclaimer

ShiftWallet is an independent personal engineering project. References in specifications or documentation to **Money Manager** (Realbyte Inc.), **Work Shift Calendar** (LRHSoft), **Actual Budget**, **Wallet**, **MyShiftPlanner**, or **Supershift** are solely for functional inspiration and future user-owned backup interoperability discussion. ShiftWallet is **not affiliated with, endorsed by, or derived from** any of these companies or products, and contains zero proprietary assets, logos, or source code from them.
