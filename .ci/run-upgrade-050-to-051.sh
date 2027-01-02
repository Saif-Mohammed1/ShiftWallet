#!/usr/bin/env bash
#
# Real Android In-Place Upgrade Proof (Phase 5.1 W8): v0.5.0 (versionCode 8) -> v0.5.1 (versionCode 9)
# 1. Clears emulator state and installs ACTUAL baseline v0.5.0 APK built from stable release code commit 5764ca9.
# 2. Runs .maestro/upgrade-050-seed.yaml to populate Finance (2,000.00 EGP) + Work job + day note (synthetic only).
# 3. Records pre-upgrade SQLCipher DB sha256 and asserts versionCode=8.
# 4. Runs `adb install -r` with v0.5.1 APK (versionCode=9) WITHOUT `pm clear` (true in-place upgrade).
# 5. Runs .maestro/upgrade-050-verify.yaml to prove zero data loss, Schema v7->v8 migration,
#    identical Keystore key decryption, preserved day note as W6 read card, Custom Overtime entry point, cold restart survival,
#    and SQLCipher + balanced ledger integrity.

set -uo pipefail

ARTIFACTS_DIR="${ARTIFACTS_DIR:-artifacts/flows/upgrade-050-to-051}"
APP_ID="${APP_ID:?APP_ID is required}"
V050_APK="${1:?v0.5.0 APK path is required}"
V051_APK="${2:?v0.5.1 APK path is required}"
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
    echo "flow=upgrade-050-to-051"
    echo "status=$status"
    echo "reason=${fail_reason:-none}"
    echo "finished_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  } > "$ART/flow-verdict.txt"
}
trap write_verdict EXIT

echo "=== Real In-Place Upgrade Test (W8): v0.5.0 -> v0.5.1 ==="
export PATH="$HOME/.maestro/bin:$PATH"

# 1. Clean baseline install of v0.5.0 (versionCode 8)
adb uninstall "$APP_ID" >/dev/null 2>&1 || true
adb install -r "$V050_APK" 2>&1 | tee "$ART/install-v050.txt" || {
  mark_fail "failed to install v0.5.0 baseline APK"
  exit 1
}
pre_ver="$(adb shell dumpsys package "$APP_ID" | grep -m1 'versionCode=' | tr -d '\r\n' || true)"
echo "pre_upgrade_package=$pre_ver" | tee "$ART/upgrade-verdict.txt"
case "$pre_ver" in
  *versionCode=8*) ;;
  *) mark_fail "pre-upgrade versionCode is not 8: $pre_ver"; exit 1 ;;
esac

# 2. Seed synthetic data in v0.5.0
seed_rc=0
timeout 600 maestro test ".maestro/upgrade-050-seed.yaml" \
  --format junit \
  --output "$ART/maestro-seed.xml" \
  > "$ART/maestro-seed.log" 2>&1 || seed_rc=$?
echo "v050_seed_exit=$seed_rc" | tee -a "$ART/upgrade-verdict.txt"
cat "$ART/maestro-seed.log" | tail -n 40 || true
if [ "$seed_rc" -ne 0 ]; then
  timeout 30 adb exec-out screencap -p > "$ART/after-seed-fail.png" 2>/dev/null || rm -f "$ART/after-seed-fail.png"
  mark_fail "v0.5.0 seed flow failed rc=$seed_rc"
  exit 1
fi

# 3. Record pre-upgrade encrypted DB sha256 (ephemeral, never kept in artifacts)
timeout 30 adb root >/dev/null 2>&1 || true
sleep 2
pre_db_sha="$(timeout 20 adb shell "sha256sum /data/data/$APP_ID/files/SQLite/shiftwallet_real.db 2>/dev/null | cut -d' ' -f1" | tr -d '\r\n' || true)"
echo "pre_upgrade_db_sha256=${pre_db_sha:-missing}" | tee -a "$ART/upgrade-verdict.txt"

# 4. TRUE IN-PLACE UPGRADE (`adb install -r` WITHOUT `pm clear` or uninstall!)
adb install -r "$V051_APK" 2>&1 | tee "$ART/install-v051.txt" || {
  mark_fail "in-place adb install -r v0.5.1 failed (signature or versionCode mismatch)"
  exit 1
}
post_ver="$(adb shell dumpsys package "$APP_ID" | grep -m1 'versionCode=' | tr -d '\r\n' || true)"
echo "post_upgrade_package=$post_ver" | tee -a "$ART/upgrade-verdict.txt"
case "$post_ver" in
  *versionCode=9*) ;;
  *) mark_fail "post-upgrade versionCode is not 9: $post_ver"; exit 1 ;;
esac

# 5. Verify zero data loss & Schema v7->v8 upgrade in v0.5.1
verify_rc=0
timeout 600 maestro test ".maestro/upgrade-050-verify.yaml" \
  --format junit \
  --output "$ART/maestro.xml" \
  > "$ART/maestro.log" 2>&1 || verify_rc=$?
echo "v051_verify_exit=$verify_rc" | tee -a "$ART/upgrade-verdict.txt"
cat "$ART/maestro.log" | tail -n 50 || true

timeout 30 adb exec-out screencap -p > "$ART/after-flow.png" 2>/dev/null || rm -f "$ART/after-flow.png"
if [ "$verify_rc" -ne 0 ]; then
  mark_fail "v0.5.1 post-upgrade verify flow failed rc=$verify_rc"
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
