#!/usr/bin/env bash
#
# Runs ONE Maestro flow against an ALREADY-BOOTED Android emulator and proves
# on-device encrypted database state (fixing the nested-emulator bug found in
# Language Notebook commit d433be8).
#
# Usage:
#   ARTIFACTS_DIR=artifacts/flows/<name> APP_ID=com.shiftwallet.app \
#     bash .ci/run-one-flow.sh .maestro/<name>.yaml

set -uo pipefail

flow_file="${1:?flow file is required}"
ARTIFACTS_DIR="${ARTIFACTS_DIR:-artifacts}"
APP_ID="${APP_ID:?APP_ID is required}"
mkdir -p "$ARTIFACTS_DIR"
ART="$ARTIFACTS_DIR"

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

TEMP_PULLED="$(mktemp -d)"

write_verdict() {
  rm -rf "$TEMP_PULLED" 2>/dev/null || true
  {
    echo "flow=$flow_file"
    echo "status=$status"
    echo "reason=${fail_reason:-none}"
    echo "finished_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  } > "$ART/flow-verdict.txt"
}
trap write_verdict EXIT

capture_screenshot() {
  local name="$1"
  local rc=0
  timeout 30 adb exec-out screencap -p > "$ART/$name" 2>/dev/null || rc=$?
  if [ "$rc" -eq 0 ] && [ -s "$ART/$name" ]; then
    echo "screenshot=$name bytes=$(stat -c %s "$ART/$name")" | tee -a "$ART/screenshots.txt"
    return 0
  fi
  rm -f "$ART/$name"
  echo "screenshot=$name failed rc=$rc" | tee -a "$ART/screenshots.txt"
  return 1
}

echo "=== Flow: $flow_file ==="
echo "flow=$flow_file" > "$ART/maestro-flow.txt"

# 1. Clear app data cleanly before starting flow
clear_out=""
clear_rc=0
clear_out="$(timeout 60 adb shell pm clear "$APP_ID" 2>&1)" || clear_rc=$?
echo "pm_clear_rc=$clear_rc output=${clear_out//$'\n'/ }" | tee "$ART/pm-clear.txt"
if [ "$clear_rc" -ne 0 ]; then
  mark_fail "pm clear failed rc=$clear_rc"
  exit 1
fi

# 2. Run Maestro flow with bounded timeout
export PATH="$HOME/.maestro/bin:$PATH"
maestro_rc=0
timeout 600 maestro test "$flow_file" \
  --format junit \
  --output "$ART/maestro.xml" \
  > "$ART/maestro.log" 2>&1 || maestro_rc=$?
echo "maestro_exit=$maestro_rc" | tee "$ART/maestro-verdict.txt"
cat "$ART/maestro.log" | tail -n 60 || true

capture_screenshot "after-flow.png" || true

if [ "$maestro_rc" -ne 0 ]; then
  mark_fail "maestro exited $maestro_rc"
fi

# 3. Re-assert adb root at point of use (Engineering Lesson 40 / B-138)
root_rc=0
timeout 30 adb root > "$ART/adb-root.log" 2>&1 || root_rc=$?
sleep 2
uid_out="$(timeout 15 adb shell id -u 2>&1 | tr -d '\r\n' || echo unknown)"
echo "adb_root_rc=$root_rc uid=$uid_out" | tee "$ART/root-verdict.txt"
if [ "$uid_out" != "0" ]; then
  mark_fail "adbd not running as root (uid=$uid_out)"
  exit 1
fi

# 4. Pull shiftwallet_real.db into ephemeral temp dir (NEVER inside artifacts/) and prove encryption at rest
device_db="/data/data/$APP_ID/files/SQLite/shiftwallet_real.db"
timeout 20 adb shell "ls -la /data/data/$APP_ID/files/SQLite" > "$ART/device-sqlite-ls.txt" 2>&1 || true

pull_rc=0
timeout 30 adb pull "$device_db" "$TEMP_PULLED/shiftwallet_real.db" > "$ART/adb-pull.log" 2>&1 || pull_rc=$?
echo "pull_rc=$pull_rc path=$device_db" | tee "$ART/pull-verdict.txt"
if [ "$pull_rc" -ne 0 ] || [ ! -s "$TEMP_PULLED/shiftwallet_real.db" ]; then
  mark_fail "failed to pull $device_db (rc=$pull_rc)"
  exit 1
fi

check_rc=0
python3 .ci/check-encrypted-db.py "$TEMP_PULLED/shiftwallet_real.db" "$ART/encrypted-db-verdict.txt" || check_rc=$?
if [ "$check_rc" -ne 0 ]; then
  mark_fail "encrypted DB verification failed (rc=$check_rc)"
fi

if [ "$status" != "PASS" ]; then
  exit 1
fi
exit 0
