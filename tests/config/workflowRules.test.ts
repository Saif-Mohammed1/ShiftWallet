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
    const triggerBlock = WORKFLOW.slice(0, WORKFLOW.indexOf('permissions:'));
    expect(triggerBlock).toContain('workflow_dispatch:');
    expect(triggerBlock).not.toContain('pull_request:');
    expect(triggerBlock).not.toContain('branches:');
  });

  it('runs pointer git fetch inside an if-conditional so set -e never aborts on missing ref (Lesson 28)', () => {
    expect(WORKFLOW).toContain('if git fetch --depth=1');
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
});
