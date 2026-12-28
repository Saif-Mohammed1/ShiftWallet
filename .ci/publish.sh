#!/usr/bin/env bash
#
# Push whatever the run has produced so far to the `ci-results` branch.
#
# The run used to publish only at the end, so a failure in the middle took the evidence of
# everything before it with it: ci-6 produced no artifacts at all and cost seventy minutes to tell
# us nothing. Every step now calls this when it finishes, and the emulator step calls it again from
# its EXIT trap, so the newest state of the run is always on the branch even if the step after it
# never starts.
#
# It does not fail the step over a push: publishing is evidence, not a gate. It does fail when the
# evidence is not what it claims to be, because a green light on missing evidence is worse than no
# guard at all (run 40: a log capture of 2.1 MB published as zero bytes, with the guard in a script
# the publishing path never ran).
#
# Usage: bash .ci/publish.sh <stage-name>

set -uo pipefail

stage="${1:-unknown}"
here="$(cd "$(dirname "$0")" && pwd)"

# Every stage writes its own verdict into the artifacts, so the stage's outcome travels with the run
# even though the stage callers keep their `|| true`. The final guard fails the run on any stage that
# recorded a FAIL, which is how a swallowed failure stops being invisible without turning evidence
# into a gate mid-run.
verdict_file="artifacts/publish-verify-$stage.txt"
write_verdict() {
  {
    echo "stage=$stage"
    echo "at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "verdict=$1"
    echo "detail=${2:-none}"
    echo "files_on_disk=$(find artifacts -type f 2>/dev/null | wc -l | tr -d ' ')"
  } > "$verdict_file"
  # The copy, when there is one, carries the verdict to the branch with the rest of the evidence.
  if [ -n "${work:-}" ] && [ -d "$work/artifacts" ]; then
    cp "$verdict_file" "$work/artifacts/" 2>/dev/null || true
  fi
}

# First, before anything is copied and whether or not there is a token: the artifacts have to be
# what they say they are. This writes the manifest the branch carries.
if ! bash "$here/verify-artifacts.sh" artifacts; then
  write_verdict FAIL "the artifacts do not match what they claim"
  echo "publish_verify($stage): FAIL the artifacts do not match what they claim"
  exit 1
fi

if [ -z "${GITHUB_TOKEN:-}" ] || [ -z "${GITHUB_REPOSITORY:-}" ]; then
  write_verdict SKIPPED "no token or repository in the environment"
  echo "publish_now($stage): no token or repository in the environment, nothing published"
  exit 0
fi

work="$(mktemp -d)"
mkdir -p "$work/artifacts"
cp -r artifacts/. "$work/artifacts/" 2>/dev/null || true

# --- what was published, proven against what was on disk -----------------------------------------
# Run 39's logcat-verdict.txt said logcat_capture=ok bytes=1127277 while the logcat.txt on this
# branch was zero bytes: the capture worked and the publish lost it, and nobody noticed because
# nothing compared the two. Publishing is evidence, so the evidence is checked: every file's size is
# compared with its source, and a file that another verdict claims bytes for is not allowed to
# arrive empty. A mismatch is a failure of the run, not a note.
verify_failed=""
{
  echo "publish_manifest($stage)"
  while IFS= read -r source; do
    relative="${source#artifacts/}"
    copy="$work/artifacts/$relative"
    if [ ! -f "$copy" ]; then
      echo "MISSING $relative: on disk but not published"
      verify_failed="missing $relative"
      continue
    fi
    source_bytes="$(stat -c %s "$source" 2>/dev/null || echo unknown)"
    copy_bytes="$(stat -c %s "$copy" 2>/dev/null || echo unknown)"
    if [ "$source_bytes" != "$copy_bytes" ]; then
      echo "TRUNCATED $relative: $source_bytes bytes on disk, $copy_bytes published"
      verify_failed="truncated $relative"
      continue
    fi
    echo "ok $relative bytes=$copy_bytes sha256=$(sha256sum "$copy" | cut -d' ' -f1)"
  done < <(find artifacts -type f | sort)
} > "$work/artifacts/publish-manifest.txt"
cat "$work/artifacts/publish-manifest.txt"

if [ -n "$verify_failed" ]; then
  echo "publish_verify($stage): FAIL $verify_failed"
else
  echo "publish_verify($stage): ok"
fi
# Written before the commit, so the branch carries this stage's verdict alongside its evidence.
write_verdict "$([ -n "$verify_failed" ] && echo FAIL || echo PASS)" "${verify_failed:-every file matched its source}"

{
  echo "commit=${GITHUB_SHA:-unknown}"
  echo "run=${GITHUB_RUN_NUMBER:-unknown}"
  echo "stage=$stage"
  echo "at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "run_url=${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID:-0}"
} > "$work/artifacts/stage.txt"

cd "$work" || exit 0
git init -q
git config user.email "ci@users.noreply.github.com"
git config user.name "android-e2e"
git add -A
if ! git commit -q -m "ci results for ${GITHUB_SHA:-unknown} run ${GITHUB_RUN_NUMBER:-0} stage $stage [skip ci]"; then
  echo "publish_now($stage): nothing to commit"
  exit 0
fi
auth_b64="$(printf 'x-access-token:%s' "${GITHUB_TOKEN}" | base64 -w0)"
if git -c "http.https://github.com/.extraheader=AUTHORIZATION: basic ${auth_b64}" \
  push --force "https://github.com/${GITHUB_REPOSITORY}.git" \
  HEAD:refs/heads/ci-results; then
  echo "publish_now($stage): pushed"
else
  echo "publish_now($stage): push refused; check branch protection or token scope"
  verify_failed="${verify_failed:-push refused}"
  write_verdict FAIL "the push to ci-results was refused"
fi

# The exit status is the verdict, not the push: a stage that lost its evidence must fail the run.
if [ -n "$verify_failed" ]; then
  echo "publish_verify($stage): FAIL $verify_failed"
  exit 1
fi
exit 0
