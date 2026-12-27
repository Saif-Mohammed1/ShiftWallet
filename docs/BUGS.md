# Bugs & Defects Log (BUGS.md)

Every defect discovered in ShiftWallet is recorded with: description, impact, reproduction, verified root cause (or labeled hypothesis), fix, regression test, evidence, status, commit, and lesson learned.

---

### B-001 (verified fixed in run 52107163965) Android Release C++ build failed on `react-native-worklets@0.15.0` (`WORKLETS_STABLE_API_TARGET`)
- **Date:** 2026-12-27
- **Impact:** Blocked Android Release APK compilation (`assembleRelease`) in run [52105377714](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52105377714) at 8m 54s (`:expo-modules-core:buildCMakeRelWithDebInfo[x86_64]`). Emulator job was skipped automatically.
- **Reproduction:** `npm install` on `expo-router@58.1.2` + `expo@58.1.5` resolved transitive peer dependencies `react-native-reanimated@4.9.0` and `react-native-worklets@0.15.0`, then `./gradlew assembleRelease -PreactNativeArchitectures=x86_64`.
- **Verified Root Cause:** `react-native-worklets@0.15.0` added a mandatory `#error "Define WORKLETS_STABLE_API_TARGET as a SemVer string in your native build settings to use the Worklets C++ API."` in `Common/cpp/worklets/Compat/StableApi.h`, which `expo-modules-core@58.2.4` does not define when compiling `WorkletJSCallInvoker.cpp`. By contrast, `language-notebook`'s verified Android builds locked `react-native-reanimated@4.8.1` and `react-native-worklets@0.14.2`.
- **Fix:** Added explicit `overrides` in `package.json` pinning `react-native-reanimated: "4.8.1"` and `react-native-worklets: "0.14.2"`, regenerated `package-lock.json`, and verified clean `rm -rf node_modules && npm ci && npx expo install --check && npx expo-doctor`.
- **Evidence:** Run [52107163965](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52107163965) built `app-release.apk` (`38,033,091` bytes, SHA-256 `243d01f34bee8854684dde78608a44fd082a666cfc2c3fb75e994453089917f4`, `assets/index.android.bundle` + `lib/x86_64/libexpo-sqlite.so` with SQLCipher) in 23m 54s.
- **Regression Test:** Added lockfile + `package.json` guard in `tests/config/workflowRules.test.ts` refusing `react-native-worklets@0.15.x` until `expo-modules-core` defines `WORKLETS_STABLE_API_TARGET`.
- **Lesson Learned:** Even with `save-exact=true` on direct dependencies, transitive wildcard peer deps (`react-native-worklets: "*"`) can pull breaking native C++ releases; always verify native compilation early (Mandate #1) and pin breaking transitive C++ peers in `overrides`.

---

### B-002 (fixed, verifying with reused APK) Emulator step aborted on `yes | sdkmanager` SIGPIPE (exit 141) and `publish.sh` unbound `$work`
- **Date:** 2026-12-27
- **Impact:** Aborted emulator step in run [52107163965](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52107163965) at 2m 18s immediately after `sdkmanager` reached 100% unzip, leaving a 0-byte `logcat.txt` and crashing `.ci/publish.sh:37` with `work: unbound variable`.
- **Verified Root Cause:** Under GitHub runner's `bash -eo pipefail`, piping `yes | timeout 900 sdkmanager ...` without `|| true` causes exit code 141 (`SIGPIPE`) when `sdkmanager` completes and closes stdin. In `cleanup()`, `adb logcat -d` created an empty `logcat.txt`, causing `verify-artifacts.sh` to fail before `$work` was initialized in `.ci/publish.sh`.
- **Fix:** Wrapped `yes | timeout 900 sdkmanager ...` with `|| true` (verified via subsequent `create_avd` + `emulator -list-avds`), removed empty `logcat.txt` when capture is empty, and guarded `[ -n "${work:-}" ]` in `.ci/publish.sh`.
- **Regression Test:** Added guards in `tests/config/workflowRules.test.ts` checking `sdkmanager` SIGPIPE handling and `${work:-}` guard in `.ci/publish.sh`.
