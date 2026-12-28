#!/usr/bin/env bash
#
# Mandate #5: Proves TRUE fresh-install `.swbak` restore on Android:
# 1. Pulls the `.swbak` created during `phase2-backup-restore` (Install A) off the device.
# 2. Runs `pm clear` to completely wipe Install A's database AND Android Keystore SQLCipher key.
# 3. Creates a fresh install backups directory with the app's exact UID ownership and pushes `.swbak`.
# 4. Runs `.maestro/phase2-fresh-install-restore.yaml` WITHOUT `pm clear` so Install B generates a
#    brand-new random Keystore SQLCipher key, starts at 0.00, decrypts & restores `.swbak` -> 880.00,
#    persists across cold restart, and proves Install B's DB is encrypted on disk with a new key!

set -uo pipefail

ARTIFACTS_DIR="${ARTIFACTS_DIR:-artifacts/flows/phase2-fresh-install-restore}"
FRESH_FLOW="${1:-.maestro/phase2-fresh-install-restore.yaml}"
APP_ID="${APP_ID:?APP_ID is required}"
SOURCE_BACKUP_DIR="/data/data/$APP_ID/files/backups"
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
    echo "flow=$FRESH_FLOW"
    echo "status=$status"
    echo "reason=${fail_reason:-none}"
    echo "finished_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  } > "$ART/flow-verdict.txt"
}
trap write_verdict EXIT

echo "=== Fresh-Install Cross-Keystore Restore Proof (Mandate #5) ==="

# 1. Re-assert adb root and pull Install A's `.swbak` into ephemeral temp dir (NEVER inside artifacts/)
timeout 30 adb root >/dev/null 2>&1 || true
sleep 2
uid_out="$(timeout 15 adb shell id -u 2>&1 | tr -d '\r\n' || echo unknown)"
echo "adb_root_uid=$uid_out" | tee "$ART/root-verdict.txt"
if [ "$uid_out" != "0" ]; then
  mark_fail "adbd not root (uid=$uid_out)"
  exit 1
fi

swbak_remote="$(timeout 20 adb shell "ls -1t $SOURCE_BACKUP_DIR/*.swbak 2>/dev/null | head -n 1" | tr -d '\r\n')"
if [ -z "$swbak_remote" ]; then
  mark_fail "no .swbak found on device in $SOURCE_BACKUP_DIR"
  exit 1
fi
echo "install_a_swbak=$swbak_remote" | tee "$ART/swbak-transfer.txt"

timeout 30 adb pull "$swbak_remote" "$TEMP_PULLED/portable.swbak" > "$ART/adb-pull-swbak.log" 2>&1 || {
  mark_fail "failed to pull $swbak_remote"
  exit 1
}
echo "portable_swbak_bytes=$(stat -c %s "$TEMP_PULLED/portable.swbak")" | tee -a "$ART/swbak-transfer.txt"
echo "portable_swbak_sha256=$(sha256sum "$TEMP_PULLED/portable.swbak" | cut -d' ' -f1)" | tee -a "$ART/swbak-transfer.txt"

# Capture Install A DB sha256 before wipe (to prove Install B generates a brand-new encrypted DB)
install_a_db_sha="$(timeout 20 adb shell "sha256sum /data/data/$APP_ID/files/SQLite/shiftwallet_real.db 2>/dev/null | cut -d' ' -f1" | tr -d '\r\n' || true)"
echo "install_a_db_sha256=$install_a_db_sha" | tee -a "$ART/swbak-transfer.txt"

# 2. Wipe Install A completely (deletes DB AND Android Keystore SQLCipher key!)
clear_rc=0
clear_out="$(timeout 60 adb shell pm clear "$APP_ID" 2>&1)" || clear_rc=$?
echo "pm_clear_rc=$clear_rc output=${clear_out//$'\n'/ }" | tee "$ART/pm-clear.txt"
if [ "$clear_rc" -ne 0 ]; then
  mark_fail "pm clear failed rc=$clear_rc"
  exit 1
fi

# 3. Determine app Linux UID/GID, stage portable.swbak in fresh install's files/backups with exact ownership
app_uid="$(timeout 20 adb shell "stat -c %u /data/data/$APP_ID" | tr -d '\r\n')"
app_gid="$(timeout 20 adb shell "stat -c %g /data/data/$APP_ID" | tr -d '\r\n')"
echo "fresh_install_uid=$app_uid gid=$app_gid" | tee -a "$ART/swbak-transfer.txt"

timeout 20 adb shell "mkdir -p $SOURCE_BACKUP_DIR && chown -R ${app_uid}:${app_gid} /data/data/$APP_ID/files && chmod 700 /data/data/$APP_ID/files $SOURCE_BACKUP_DIR" || {
  mark_fail "failed to prepare fresh backups dir"
  exit 1
}
timeout 30 adb push "$TEMP_PULLED/portable.swbak" "$SOURCE_BACKUP_DIR/portable-restore.swbak" > "$ART/adb-push-swbak.log" 2>&1 || {
  mark_fail "failed to push portable.swbak into fresh install"
  exit 1
}
timeout 20 adb shell "chown ${app_uid}:${app_gid} $SOURCE_BACKUP_DIR/portable-restore.swbak && chmod 600 $SOURCE_BACKUP_DIR/portable-restore.swbak" || {
  mark_fail "failed to chown pushed portable.swbak"
  exit 1
}

# 4. Run Maestro fresh-install restore flow
export PATH="$HOME/.maestro/bin:$PATH"
maestro_rc=0
timeout 600 maestro test "$FRESH_FLOW" \
  --format junit \
  --output "$ART/maestro.xml" \
  > "$ART/maestro.log" 2>&1 || maestro_rc=$?
echo "maestro_exit=$maestro_rc" | tee "$ART/maestro-verdict.txt"
cat "$ART/maestro.log" | tail -n 60 || true

timeout 30 adb exec-out screencap -p > "$ART/after-flow.png" 2>/dev/null || rm -f "$ART/after-flow.png"
if [ "$maestro_rc" -ne 0 ]; then
  mark_fail "maestro exited $maestro_rc"
fi

# 5. Pull Install B's SQLCipher DB into ephemeral temp dir and prove real ciphertext + different key/file than Install A
timeout 30 adb root >/dev/null 2>&1 || true
sleep 1
device_db="/data/data/$APP_ID/files/SQLite/shiftwallet_real.db"
timeout 20 adb shell "ls -la /data/data/$APP_ID/files/SQLite" > "$ART/device-sqlite-ls.txt" 2>&1 || true
timeout 30 adb pull "$device_db" "$TEMP_PULLED/shiftwallet_real.db" > "$ART/adb-pull.log" 2>&1 || {
  mark_fail "failed to pull fresh install DB"
  exit 1
}

install_b_db_sha="$(sha256sum "$TEMP_PULLED/shiftwallet_real.db" | cut -d' ' -f1)"
echo "install_b_db_sha256=$install_b_db_sha" | tee -a "$ART/swbak-transfer.txt"
if [ -n "$install_a_db_sha" ] && [ "$install_a_db_sha" = "$install_b_db_sha" ]; then
  mark_fail "install B DB sha256 unexpectedly matched install A"
fi

check_rc=0
python3 .ci/check-encrypted-db.py "$TEMP_PULLED/shiftwallet_real.db" "$ART/encrypted-db-verdict.txt" || check_rc=$?
if [ "$check_rc" -ne 0 ]; then
  mark_fail "fresh install encrypted DB verification failed (rc=$check_rc)"
fi

if [ "$status" != "PASS" ]; then
  exit 1
fi
exit 0
