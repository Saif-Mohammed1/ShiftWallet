import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '../../');
const WORKFLOW = readFileSync(join(ROOT, '.github/workflows/android-e2e.yml'), 'utf8');
const FLOW_SCRIPT = readFileSync(join(ROOT, '.ci/run-one-flow.sh'), 'utf8');

describe('Android E2E workflow & harness safety guards (ported from Language Notebook)', () => {
  it('evaluates APK hashFiles exactly once and passes it as a build job output (Lesson 29)', () => {
    const evaluations = WORKFLOW.split("hashFiles('src/**'").length - 1;
    expect(evaluations).toBe(1);
    expect(WORKFLOW).toContain('inputs_hash: ${{ steps.inputs.outputs.hash }}');
    expect(WORKFLOW).toContain('needs.build.outputs.inputs_hash');
  });

  it('never runs Android E2E automatically on branch pushes or pull requests (quota protection)', () => {
    const triggerBlock = WORKFLOW.slice(0, WORKFLOW.search(/^permissions:/m));
    expect(triggerBlock).toContain('workflow_dispatch:');
    expect(triggerBlock).not.toContain('pull_request:');
    expect(triggerBlock).not.toContain('branches:');
  });

  it('runs pointer git fetch inside an if-conditional so set -e never aborts on missing ref (Lesson 28)', () => {
    expect(WORKFLOW).toMatch(/if git[\s\S]{0,160}fetch --depth=1/);
  });

  it('requires actions: read and contents: write for cross-run APK reuse and ci-results publishing', () => {
    expect(WORKFLOW).toContain('actions: read');
    expect(WORKFLOW).toContain('contents: write');
  });

  it('verifies android:allowBackup="false" and expo.sqlite.useSQLCipher=true on prebuild', () => {
    expect(WORKFLOW).toContain('android:allowBackup="false"');
    expect(WORKFLOW).toContain('expo.sqlite.useSQLCipher=true');
  });

  it('never creates an AVD or boots an emulator inside .ci/run-one-flow.sh (fixes Language Notebook d433be8 bug)', () => {
    expect(FLOW_SCRIPT).not.toContain('avdmanager create avd');
    expect(FLOW_SCRIPT).not.toContain('emulator -avd');
  });

  it('re-asserts adb root at point of use and pulls shiftwallet_real.db into check-encrypted-db.py (Lesson 40)', () => {
    expect(FLOW_SCRIPT).toContain('adb root');
    expect(FLOW_SCRIPT).toContain('adb shell id -u');
    expect(FLOW_SCRIPT).toContain('check-encrypted-db.py');
  });

  it('pins react-native-worklets to 0.14.2 to prevent B-001 C++ WORKLETS_STABLE_API_TARGET failure', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      overrides?: Record<string, string>;
    };
    const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as {
      packages?: Record<string, { version?: string }>;
    };
    expect(pkg.overrides?.['react-native-worklets']).toBe('0.14.2');
    expect(lock.packages?.['node_modules/react-native-worklets']?.version).toBe('0.14.2');
  });

  it('guards sdkmanager SIGPIPE and unbound $work in publish.sh (B-002)', () => {
    const publishSh = readFileSync(join(ROOT, '.ci/publish.sh'), 'utf8');
    expect(publishSh).toContain('${work:-}');
    expect(WORKFLOW).toContain('( yes || true ) | timeout 900 sdkmanager');
  });

  it('never calls expo-sqlite withExclusiveTransactionAsync in ExpoSqliteDriver (B-003 SQLCipher)', () => {
    const driverSrc = readFileSync(join(ROOT, 'src/platform/native/expoSqliteDriver.ts'), 'utf8');
    expect(driverSrc).not.toContain('.withExclusiveTransactionAsync(');
    expect(driverSrc).toContain("execAsync('BEGIN IMMEDIATE')");
  });

  it('suppresses Android system ANR dialogs before running Maestro flows (B-006)', () => {
    expect(WORKFLOW).toContain('settings put global hide_error_dialogs 1');
    expect(WORKFLOW).toContain('settings put secure anr_show_background 0');
  });

  it('runs all isolated Phase 2 & Phase 3 scenarios in one emulator boot including fresh-install restore', () => {
    expect(WORKFLOW).toContain('phase2-sqlcipher-smoke.yaml');
    expect(WORKFLOW).toContain('phase2-finance-people-budgets.yaml');
    expect(WORKFLOW).toContain('phase3-work-payroll.yaml');
    expect(WORKFLOW).toContain('phase2-backup-restore.yaml');
    expect(WORKFLOW).toContain('run-fresh-install-restore.sh');
  });

  it('supports arm64-v8a Release APK verification and keeps upload/download artifact names aligned (Requirement #7)', () => {
    expect(WORKFLOW).toContain('arm64-v8a');
    expect(WORKFLOW).toContain('-PreactNativeArchitectures="${TARGET_ABI}"');
    expect(WORKFLOW).toContain('lib/${TARGET_ABI}/libexpo-sqlite\\.so');
    const artifactMatches = WORKFLOW.match(/name:\s*apk-\$\{\{\s*env\.TARGET_ABI\s*\}\}-\$\{\{\s*github\.sha\s*\}\}/g) ?? [];
    expect(artifactMatches.length).toBeGreaterThanOrEqual(2);
  });

  it('audits logcat.txt explicitly for com.shiftwallet.app ANRs instead of relying on dialog suppression (Requirement #4)', () => {
    const verifyScript = readFileSync(join(ROOT, '.ci/verify-artifacts.sh'), 'utf8');
    expect(verifyScript).toContain('ANR in com\\.shiftwallet\\.app');
  });

  it('enforces least-privilege permissions, pinned 40-char Action commit SHAs, and standard ubuntu-latest runners across all workflows', () => {
    const ciWorkflow = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');
    for (const [name, content] of [
      ['ci.yml', ciWorkflow],
      ['android-e2e.yml', WORKFLOW],
    ] as const) {
      // Top-level permissions must be explicitly empty (least privilege)
      expect(content).toMatch(/^permissions:\s*\{\}/m);
      // Standard GitHub-hosted runner only (never paid larger runners)
      const runsOnMatches = content.match(/runs-on:\s*(\S+)/g) ?? [];
      expect(runsOnMatches.length).toBeGreaterThan(0);
      for (const m of runsOnMatches) {
        expect(m).toBe('runs-on: ubuntu-latest');
      }
      // Every `uses:` must pin a 40-char hex commit SHA
      const usesLines = content.match(/uses:\s*\S+/g) ?? [];
      expect(usesLines.length).toBeGreaterThan(0);
      for (const line of usesLines) {
        expect(`${name}: ${line}`).toMatch(/@[0-9a-f]{40}\b/);
      }
      // Never trigger on pull_request_target
      expect(content).not.toContain('pull_request_target');
    }

    // Strict least-privilege: `build` and `emulator` jobs must be READ-ONLY (`contents: read`),
    // while ONLY the isolated `publish` job holds `contents: write`.
    const buildSection = WORKFLOW.slice(WORKFLOW.indexOf('  build:'), WORKFLOW.indexOf('  emulator:'));
    const emulatorSection = WORKFLOW.slice(WORKFLOW.indexOf('  emulator:'), WORKFLOW.indexOf('  publish:'));
    const publishSection = WORKFLOW.slice(WORKFLOW.indexOf('  publish:'));
    expect(buildSection).toContain('contents: read');
    expect(buildSection).not.toContain('contents: write');
    expect(emulatorSection).toContain('contents: read');
    expect(emulatorSection).not.toContain('contents: write');
    expect(publishSection).toContain('contents: write');
  });

  it('prevents workflow script injection, curl-pipe-bash, URL-embedded tokens, and DB/backup uploads in CI artifacts', () => {
    const publishSh = readFileSync(join(ROOT, '.ci/publish.sh'), 'utf8');
    const freshSh = readFileSync(join(ROOT, '.ci/run-fresh-install-restore.sh'), 'utf8');
    const verifySh = readFileSync(join(ROOT, '.ci/verify-artifacts.sh'), 'utf8');

    // No inline ${{ inputs.* }} inside shell run blocks (only env/if)
    expect(WORKFLOW).not.toContain('target_flow="${{ inputs.flow');
    // Strict allowlist present and pinned Maestro SHA-256 verification (zero curl | bash)
    expect(WORKFLOW).toContain('sha256sum -c -');
    expect(WORKFLOW).not.toContain('get.maestro.mobile.dev');
    // Zero GITHUB_TOKEN embedded directly in git remote URLs
    expect(WORKFLOW).not.toContain('x-access-token:${GITHUB_TOKEN}@');
    expect(publishSh).not.toContain('x-access-token:${GITHUB_TOKEN}@');
    // Pulled DBs and .swbak backups must stay in mktemp outside artifacts/ and be blocked by verify-artifacts.sh
    expect(FLOW_SCRIPT).not.toContain('$ART/pulled');
    expect(freshSh).not.toContain('$ART/pulled');
    expect(verifySh).toContain("*.db");
    expect(verifySh).toContain("*.swbak");
    expect(verifySh).toContain("*.mmbak");
    expect(verifySh).toContain("*.keystore");
  });

  it('W8 gates: API 36 emulator, signer identity, version identity, fail-closed artifact uploads', () => {
    expect(WORKFLOW).toContain("ANDROID_API: '36'");
    expect(WORKFLOW).toContain(
      "EXPECTED_SIGNER_CERT_SHA256: 'fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c'",
    );
    expect(WORKFLOW).toContain('certificate SHA-256 digest: ${EXPECTED_SIGNER_CERT_SHA256}');
    expect(WORKFLOW).toContain(`versionCode='9'`);
    expect(WORKFLOW).toContain(`versionName='0.5.1'`);
    expect(WORKFLOW).toContain(`versionName='0.5.0'`);
    // No artifact/log upload may run when sensitive-file verification failed.
    expect(WORKFLOW).toContain("steps.verify-build-artifacts.outcome == 'success'");
    expect(WORKFLOW).toContain("steps.verify-emulator-artifacts.outcome == 'success'");
    const uploadBlocks = WORKFLOW.match(/uses: actions\/upload-artifact@[0-9a-f]{40}/g) ?? [];
    expect(uploadBlocks.length).toBeGreaterThan(0);
    expect(WORKFLOW).not.toMatch(/- name: Upload[^\n]*\n\s+if: always\(\)\n/);
    // W8 final regression gate includes backup/restore and fresh-install restore.
    expect(WORKFLOW).toContain('w8-regression');
    expect(WORKFLOW).toContain('phase51-overtime-daynote.yaml');
  });
});
