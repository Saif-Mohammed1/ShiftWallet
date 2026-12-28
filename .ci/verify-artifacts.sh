#!/usr/bin/env bash
#
# Prove the run's artifacts are what they claim to be, and write the manifest the branch carries.
#
# Three runs in a row published a `logcat.txt` of zero bytes beside a `logcat-verdict.txt` reporting
# 1.1, then 2.1, megabytes. The capture was fine; the trap that runs after `adb emu kill` wrote over
# it. Nothing compared the two, so the branch held a file that looked like evidence and was not, and
# the guard that was supposed to catch it lived in a script this path never ran.
#
# This is called from the emulator step's publish and from the publish job, on the directory each of
# them is about to keep. Exit 0 means every claim matched. Exit 1 names what did not.
#
# Usage: bash .ci/verify-artifacts.sh <artifacts-dir>

set -uo pipefail

dir="${1:-artifacts}"
failures=0

if [ ! -d "$dir" ]; then
  echo "artifact_verify=FAIL no directory $dir"
  exit 1
fi

manifest="$dir/artifact-manifest.txt"
: > "$manifest"
file_count=0
while IFS= read -r file; do
  relative="${file#"$dir"/}"
  [ "$relative" = "artifact-manifest.txt" ] && continue
  size="$(stat -c %s "$file" 2>/dev/null || echo unknown)"
  sha="$(sha256sum "$file" 2>/dev/null | cut -d' ' -f1 || echo unknown)"
  echo "ok $relative bytes=$size sha256=$sha" >> "$manifest"
  file_count=$((file_count + 1))
done < <(find "$dir" -type f | sort)
echo "artifact_manifest files=$file_count" >> "$manifest"

# Fail-closed sensitive-file guard: NEVER allow database files, backups, env files,
# private keys, or keystores to enter uploaded CI artifacts or the ci-results branch.
forbidden_files="$(find "$dir" -type f \( \
  -iname '*.db' -o -iname '*.db-wal' -o -iname '*.db-shm' \
  -o -iname '*.sqlite' -o -iname '*.sqlite3' \
  -o -iname '*.swbak' -o -iname '*.mmbak' \
  -o -iname '.env' -o -iname '.env.*' \
  -o -iname '*.keystore' -o -iname '*.jks' \
  -o -iname '*.pem' -o -iname '*.key' -o -iname '*.p12' -o -iname '*.pfx' \
\) | sort)"
if [ -n "$forbidden_files" ]; then
  echo "FAIL forbidden sensitive/database/backup file(s) found inside $dir:"
  echo "$forbidden_files"
  failures=1
fi

# A capture that reported bytes must arrive with them.
if [ -f "$dir/logcat-verdict.txt" ]; then
  claimed="$(sed -n 's/.*bytes=\([0-9][0-9]*\).*/\1/p' "$dir/logcat-verdict.txt" | head -1)"
  actual="$(stat -c %s "$dir/logcat.txt" 2>/dev/null || echo missing)"
  if [ -n "$claimed" ] && [ "$claimed" != "0" ] && [ "$actual" != "$claimed" ]; then
    echo "FAIL logcat.txt: the capture reported $claimed bytes and $actual arrived"
    failures=1
  fi
fi

# Files that are never legitimately empty once they exist. `logcat-at-exit.txt` is not among them:
# it is taken after the emulator is gone and may honestly hold nothing.
for name in logcat.txt maestro.log maestro.xml report.txt; do
  if [ -f "$dir/$name" ] && [ ! -s "$dir/$name" ]; then
    echo "FAIL $name is present and empty"
    failures=1
  fi
done

# Strict ANR audit (Owner Requirement #4): suppressing headless Pixel Launcher ANR dialogs
# must NEVER mask an actual ANR inside com.shiftwallet.app.
if [ -f "$dir/logcat.txt" ] && grep -qiE "ANR in com\.shiftwallet\.app|Application Not Responding.*com\.shiftwallet\.app" "$dir/logcat.txt"; then
  echo "FAIL logcat.txt contains an ANR in com.shiftwallet.app"
  failures=1
fi

# Every flow the run executed leaves its own directory, and each one carries its own evidence: a
# log, Maestro's log and JUnit report, and the flow's own verdict line. A group that reported seven
# flows while five of them left nothing behind would read as seven results and be one.
for flow_dir in "$dir"/flows/*/; do
  [ -d "$flow_dir" ] || continue
  flow_name="$(basename "$flow_dir")"
  for name in flow.log maestro.log maestro.xml flow-verdict.txt; do
    if [ ! -f "$flow_dir/$name" ]; then
      echo "FAIL flows/$flow_name/$name is missing: the flow left no evidence"
      failures=1
    elif [ ! -s "$flow_dir/$name" ]; then
      echo "FAIL flows/$flow_name/$name is present and empty"
      failures=1
    fi
  done
  if [ -f "$flow_dir/flow-verdict.txt" ] && ! grep -q 'status=' "$flow_dir/flow-verdict.txt"; then
    echo "FAIL flows/$flow_name/flow-verdict.txt has no status line"
    failures=1
  fi
done

# Every publish stage writes its verdict into the artifacts. A stage whose caller keeps its `|| true`
# cannot hide a failure that way: the final check reads it and fails the run.
for stage_verdict in "$dir"/publish-verify-*.txt; do
  [ -e "$stage_verdict" ] || continue
  if grep -q '^verdict=FAIL' "$stage_verdict"; then
    stage_name="$(sed -n 's/^stage=//p' "$stage_verdict" | head -1)"
    stage_detail="$(sed -n 's/^detail=//p' "$stage_verdict" | head -1)"
    echo "FAIL a publish stage recorded a failure: stage=${stage_name:-unknown} detail=${stage_detail:-unknown}"
    failures=1
  fi
done

# A run that failed must say so somewhere a person can read.
if [ -f "$dir/device-databases-verdict.txt" ] && ! grep -q 'verdict=' "$dir/device-databases-verdict.txt"; then
  echo "FAIL device-databases-verdict.txt has no verdict line"
  failures=1
fi

if [ "$failures" -eq 0 ]; then
  echo "artifact_verify=ok files=$file_count"
  exit 0
fi
echo "artifact_verify=FAIL files=$file_count"
exit 1
