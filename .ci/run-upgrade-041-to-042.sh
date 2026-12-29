#!/usr/bin/env bash
#
# Real Android In-Place Upgrade Proof (R12): v0.4.1 (versionCode 5) -> v0.4.2 (versionCode 6)
# 1. Clears emulator state and installs ACTUAL baseline v0.4.1 APK built from tag phase-4.1-v0.4.1-baseline.
# 2. Runs .maestro/upgrade-041-seed.yaml to populate Finance + People + Work + Payroll (2,780.00 EGP).
# 3. Records pre-upgrade SQLCipher DB sha256 and versionCode=5.
# 4. Runs `adb install -r` with v0.4.2 APK (versionCode=6) WITHOUT `pm clear` (true in-place upgrade).
# 5. Runs .maestro/upgrade-042-verify.yaml to prove zero data loss, schema v4->v5 migration,
#    identical Keystore key decryption, new Account Groups working on migrated DB, cold restart survival,
#    and SQLCipher + balanced ledger integrity.

set -uo pipefail

ARTIFACTS_DIR="${ARTIFACTS_DIR:-artifacts/flows/upgrade-041-to-042}"
APP_ID="${APP_ID:?APP_ID is required}"
V041_APK="${1:?v0.4.1 APK path is required}"
V042_APK="${2:?v0.4.2 APK path is required}"
mkdir -p "$ARTIFACTS_DIR"
ART="$ARTIFACTS_DIR"
TEMP_PULLED="$(mktemp -d)"

exec > >(tee -a "$ART/flow.log") 2>&1

status="PASS"
fail_reason=""

mark_fail() {
  status="FAIL"
  if [ -z "$fail_reason" ]; then
    fail_reason="$1"
  else
    fail_reason="${fail_reason}; $1"
  fi
}

write_verdict() {
  rm -rf "$TEMP_PULLED" 2>/dev/null || true
  {
    echo "flow=upgrade-041-to-042"
    echo "status=$status"
    echo "reason=${fail_reason:-none}"
    echo "finished_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  } > "$ART/flow-verdict.txt"
}
trap write_verdict EXIT

echo "=== Real In-Place Upgrade Test (R12): v0.4.1 -> v0.4.2 ==="
export PATH="$HOME/.maestro/bin:$PATH"

# 1. Clean baseline install of v0.4.1 (versionCode 5)
adb uninstall "$APP_ID" >/dev/null 2>&1 || true
adb install -r "$V041_APK" 2>&1 | tee "$ART/install-v041.txt" || {
  mark_fail "failed to install v0.4.1 baseline APK"
  exit 1
}
pre_ver="$(adb shell dumpsys package "$APP_ID" | grep -m1 'versionCode=' | tr -d '\r\n' || true)"
echo "pre_upgrade_package=$pre_ver" | tee "$ART/upgrade-verdict.txt"

# 2. Seed synthetic data in v0.4.1
seed_rc=0
timeout 600 maestro test ".maestro/upgrade-041-seed.yaml" \
  --format junit \
  --output "$ART/maestro-seed.xml" \
  > "$ART/maestro-seed.log" 2>&1 || seed_rc=$?
echo "v041_seed_exit=$seed_rc" | tee -a "$ART/upgrade-verdict.txt"
cat "$ART/maestro-seed.log" | tail -n 40 || true
if [ "$seed_rc" -ne 0 ]; then
  timeout 30 adb exec-out screencap -p > "$ART/after-seed-fail.png" 2>/dev/null || rm -f "$ART/after-seed-fail.png"
  mark_fail "v0.4.1 seed flow failed rc=$seed_rc"
  exit 1
fi

# 3. Record pre-upgrade encrypted DB sha256 (ephemeral, never kept in artifacts)
timeout 30 adb root >/dev/null 2>&1 || true
sleep 2
pre_db_sha="$(timeout 20 adb shell "sha256sum /data/data/$APP_ID/files/SQLite/shiftwallet_real.db 2>/dev/null | cut -d' ' -f1" | tr -d '\r\n' || true)"
echo "pre_upgrade_db_sha256=${pre_db_sha:-missing}" | tee -a "$ART/upgrade-verdict.txt"

# 4. TRUE IN-PLACE UPGRADE (`adb install -r` WITHOUT `pm clear` or uninstall!)
adb install -r "$V042_APK" 2>&1 | tee "$ART/install-v042.txt" || {
  mark_fail "in-place adb install -r v0.4.2 failed (signature or versionCode mismatch)"
  exit 1
}
post_ver="$(adb shell dumpsys package "$APP_ID" | grep -m1 'versionCode=' | tr -d '\r\n' || true)"
echo "post_upgrade_package=$post_ver" | tee -a "$ART/upgrade-verdict.txt"

# 5. Verify zero data loss & schema v4->v5 upgrade in v0.4.2
verify_rc=0
timeout 600 maestro test ".maestro/upgrade-042-verify.yaml" \
  --format junit \
  --output "$ART/maestro.xml" \
  > "$ART/maestro.log" 2>&1 || verify_rc=$?
echo "v042_verify_exit=$verify_rc" | tee -a "$ART/upgrade-verdict.txt"
cat "$ART/maestro.log" | tail -n 50 || true

timeout 30 adb exec-out screencap -p > "$ART/after-flow.png" 2>/dev/null || rm -f "$ART/after-flow.png"
if [ "$verify_rc" -ne 0 ]; then
  mark_fail "v0.4.2 post-upgrade verify flow failed rc=$verify_rc"
fi

# 6. Verify upgraded SQLCipher DB on disk (in ephemeral temp dir outside artifacts/)
timeout 30 adb root >/dev/null 2>&1 || true
sleep 1
device_db="/data/data/$APP_ID/files/SQLite/shiftwallet_real.db"
timeout 30 adb pull "$device_db" "$TEMP_PULLED/shiftwallet_real.db" > "$ART/adb-pull.log" 2>&1 || {
  mark_fail "failed to pull post-upgrade DB"
  exit 1
}
check_rc=0
python3 .ci/check-encrypted-db.py "$TEMP_PULLED/shiftwallet_real.db" "$ART/encrypted-db-verdict.txt" || check_rc=$?
if [ "$check_rc" -ne 0 ]; then
  mark_fail "post-upgrade encrypted DB check failed rc=$check_rc"
fi

if [ "$status" != "PASS" ]; then
  exit 1
fi
exit 0
