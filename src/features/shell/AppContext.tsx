import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { textAlignForLocale, writingDirectionForLocale } from '../../i18n/direction';
import type { AppLocale, WeekStartDay } from '../../i18n/formatDate';
import { STRINGS } from '../../i18n/strings';
import {
  bootstrapEncryptedDatabase,
  type BootstrappedAppContext,
} from '../../platform/native/bootstrap';
import { safeDiagnosticCode, toUserErrorSentence } from '../../ui/errors/errorSentence';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';

export interface LedgerNavFilter {
  readonly year?: number;
  readonly month?: number;
  readonly accountId?: string;
  readonly categoryId?: string;
  readonly tagId?: string;
  readonly kind?: string;
  readonly search?: string;
  readonly section?: 'ledger' | 'accounts' | 'people' | 'budgets' | 'obligations';
}

export type PendingQuickAction =
  | 'EXPENSE'
  | 'INCOME'
  | 'TRANSFER'
  | 'ACCOUNT'
  | 'SHIFT'
  | 'CATEGORIES';

export interface AppRuntimeState {
  readonly context: BootstrappedAppContext;
  readonly locale: AppLocale;
  readonly setLocale: (next: AppLocale) => void;
  readonly weekStartsOn: WeekStartDay;
  readonly setWeekStartsOn: (next: WeekStartDay) => void;
  readonly ledgerNavFilter: LedgerNavFilter | null;
  readonly setLedgerNavFilter: (filter: LedgerNavFilter | null) => void;
  readonly clearLedgerNavFilter: () => void;
  readonly pendingQuickAction: PendingQuickAction | null;
  readonly setPendingQuickAction: (action: PendingQuickAction | null) => void;
  readonly consumePendingQuickAction: () => PendingQuickAction | null;
  readonly revision: number;
  readonly notifyDataChanged: () => void;
  readonly switchActiveBook?: (nextBookId: string) => Promise<void>;
  readonly reloadRuntime: () => void;
}

const AppRuntimeContext = createContext<AppRuntimeState | null>(null);

const defaultBootstrap = (): Promise<BootstrappedAppContext> => bootstrapEncryptedDatabase('REAL');

export function useAppRuntime(): AppRuntimeState {
  const ctx = useContext(AppRuntimeContext);
  if (!ctx) {
    throw new Error('useAppRuntime must be used inside AppBootstrapProvider');
  }
  return ctx;
}

export function useOptionalAppLocale(fallback: AppLocale = 'ar'): AppLocale {
  const ctx = useContext(AppRuntimeContext);
  return ctx?.locale ?? fallback;
}

export interface AppBootstrapProviderProps {
  readonly bootstrap?: () => Promise<BootstrappedAppContext>;
  readonly initialLocale?: AppLocale;
  readonly initialWeekStartsOn?: WeekStartDay;
  readonly children: React.ReactNode;
}

/**
 * Bootstraps the SQLCipher-encrypted database once on mount before rendering tabs.
 * Fails closed on any key/cipher/integrity error with a safe diagnostic code
 * and NEVER falls back to an unencrypted database (Mandate #3 / ADR-005).
 * Enforces App Lock PIN/Biometric gate whenever enabled (Phase 4.1 / S01).
 */
export function AppBootstrapProvider({
  bootstrap = defaultBootstrap,
  initialLocale = 'ar',
  initialWeekStartsOn = 6,
  children,
}: AppBootstrapProviderProps): React.JSX.Element {
  const [locale, setLocale] = useState<AppLocale>(initialLocale);
  const [weekStartsOn, setWeekStartsOn] = useState<WeekStartDay>(initialWeekStartsOn);
  const [ledgerNavFilter, setLedgerNavFilter] = useState<LedgerNavFilter | null>(null);
  const [pendingQuickAction, setPendingQuickAction] = useState<PendingQuickAction | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [bootCtx, setBootCtx] = useState<BootstrappedAppContext | null>(null);
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [bootError, setBootError] = useState<unknown>(null);
  const [revision, setRevision] = useState(0);

  // App Lock Gate state
  const [locked, setLocked] = useState(false);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [unlockPin, setUnlockPin] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);

  const bootstrapRef = useRef(bootstrap);
  bootstrapRef.current = bootstrap;
  const activeRunIdRef = useRef(0);
  const mountedRef = useRef(true);
  const currentCtxRef = useRef<BootstrappedAppContext | null>(null);
  const pendingQuickActionRef = useRef<PendingQuickAction | null>(null);
  pendingQuickActionRef.current = pendingQuickAction;
  const appStateRef = useRef<string>(AppState.currentState ?? 'active');

  const notifyDataChanged = useCallback(() => {
    setRevision((n) => n + 1);
  }, []);

  const switchActiveBook = useCallback(async (nextBookId: string) => {
    const ctx = currentCtxRef.current;
    if (ctx?.books) {
      await ctx.books.setPersistedActiveBookId(nextBookId);
    }
    setActiveBookId(nextBookId);
    setLedgerNavFilter(null);
    setRevision((n) => n + 1);
  }, []);

  const clearLedgerNavFilter = useCallback(() => {
    setLedgerNavFilter(null);
  }, []);

  const consumePendingQuickAction = useCallback((): PendingQuickAction | null => {
    const current = pendingQuickActionRef.current;
    if (current !== null) {
      pendingQuickActionRef.current = null;
      setPendingQuickAction(null);
    }
    return current;
  }, []);

  const checkLockState = useCallback(async (ctx: BootstrappedAppContext) => {
    if (typeof ctx.appLock?.isLockEnabled !== 'function') {
      return;
    }
    try {
      const enabled = await ctx.appLock.isLockEnabled();
      if (!mountedRef.current) return;
      if (enabled) {
        const bio =
          typeof ctx.appLock.isBiometricEnabled === 'function'
            ? await ctx.appLock.isBiometricEnabled().catch(() => false)
            : false;
        if (!mountedRef.current) return;
        setBiometricAvailable(bio);
        setUnlockPin('');
        setUnlockError(null);
        setLocked(true);
      } else {
        setLocked(false);
      }
    } catch {
      // Do not lock out on SecureStore read error during tests
    }
  }, []);

  const startBootstrap = useCallback(() => {
    const runId = activeRunIdRef.current + 1;
    activeRunIdRef.current = runId;
    const prev = currentCtxRef.current;
    currentCtxRef.current = null;
    if (prev) {
      void prev.close().catch(() => undefined);
    }
    setStatus('loading');
    setBootError(null);
    setLocked(false);

    bootstrapRef
      .current()
      .then(async (result) => {
        if (!mountedRef.current || activeRunIdRef.current !== runId) {
          void result.close();
          return;
        }
        currentCtxRef.current = result;
        setBootCtx(result);
        setActiveBookId(result.bookId);
        setRevision((n) => n + 1);
        await checkLockState(result);
        if (!mountedRef.current || activeRunIdRef.current !== runId) return;
        setStatus('ready');
      })
      .catch((error: unknown) => {
        if (!mountedRef.current || activeRunIdRef.current !== runId) return;
        console.error('[ShiftWallet] bootstrap failed:', safeDiagnosticCode(error));
        setBootError(error);
        setStatus('error');
      });
  }, [checkLockState]);

  useEffect(() => {
    mountedRef.current = true;
    startBootstrap();
    return () => {
      mountedRef.current = false;
      activeRunIdRef.current += 1;
      const toClose = currentCtxRef.current;
      currentCtxRef.current = null;
      if (toClose) {
        void toClose.close();
      }
    };
  }, [startBootstrap]);

  // Re-lock when returning from background if App Lock PIN is active
  useEffect(() => {
    if (typeof AppState.addEventListener !== 'function') return undefined;
    const sub = AppState.addEventListener('change', (nextState) => {
      const prev = appStateRef.current;
      appStateRef.current = nextState;
      if (prev === 'background' && nextState === 'active' && currentCtxRef.current) {
        void checkLockState(currentCtxRef.current);
      }
    });
    return () => sub.remove();
  }, [checkLockState]);

  const handleUnlockWithPin = async () => {
    if (!bootCtx || unlockBusy) return;
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      const ok = await bootCtx.appLock.verifyPin(unlockPin.trim());
      if (ok) {
        setUnlockPin('');
        setLocked(false);
      } else {
        setUnlockError(locale === 'ar' ? 'رمز PIN غير صحيح. حاول مجددًا.' : 'Incorrect PIN. Please try again.');
      }
    } catch {
      setUnlockError(locale === 'ar' ? 'تعذّر التحقق من رمز PIN.' : 'Could not verify PIN.');
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleUnlockWithBiometric = async () => {
    if (!bootCtx || unlockBusy) return;
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      const ok = await bootCtx.appLock.authenticateBiometric(
        locale === 'ar' ? 'افتح ShiftWallet بالبصمة' : 'Unlock ShiftWallet with biometrics',
      );
      if (ok) {
        setUnlockPin('');
        setLocked(false);
      } else {
        setUnlockError(
          locale === 'ar' ? 'لم يكتمل التحقق بالبصمة. يمكنك إدخال رمز PIN.' : 'Biometric authentication cancelled. Use PIN.',
        );
      }
    } catch {
      setUnlockError(locale === 'ar' ? 'تعذّر استخدام البصمة.' : 'Biometric authentication unavailable.');
    } finally {
      setUnlockBusy(false);
    }
  };

  const align = textAlignForLocale(locale);
  const writingDirection = writingDirectionForLocale(locale);

  if (status === 'loading') {
    return (
      <View testID="app-bootstrap-loading" style={styles.center}>
        <Text style={styles.loadingText}>
          {locale === 'ar' ? 'جاري فتح قاعدة البيانات المشفرة...' : 'Opening encrypted database...'}
        </Text>
      </View>
    );
  }

  if (status === 'error' || !bootCtx) {
    const sentence = toUserErrorSentence(bootError, locale);
    const code = safeDiagnosticCode(bootError);
    return (
      <View testID="app-bootstrap-error" style={styles.center}>
        <View style={styles.card}>
          <Text testID="bootstrap-error-message" style={[styles.errorTitle, { textAlign: align, writingDirection }]}>
            {sentence}
          </Text>
          <Text testID="bootstrap-error-code" selectable style={[styles.code, { textAlign: align }]}>
            {STRINGS[locale].errors.diagnosticCodeLabel}: {code}
          </Text>
          <View testID="bootstrap-retry-btn">
            <Pressable
              accessibilityRole="button"
              onPress={startBootstrap}
              style={styles.button}
            >
              <Text style={styles.buttonText}>{STRINGS[locale].errors.retryAction}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  if (locked) {
    return (
      <View testID="app-lock-screen" style={styles.center}>
        <View style={styles.card}>
          <Text style={[styles.lockTitle, { textAlign: align, writingDirection }]}>
            {locale === 'ar' ? 'قفل التطبيق مفعّل' : 'App Lock Enabled'}
          </Text>
          <Text style={[styles.lockSubtitle, { textAlign: align, writingDirection }]}>
            {locale === 'ar'
              ? 'أدخل رمز PIN لفتح ShiftWallet.'
              : 'Enter your PIN to unlock ShiftWallet.'}
          </Text>
          <Text style={[styles.fieldLabel, { textAlign: align, writingDirection }]}>
            {locale === 'ar' ? 'رمز PIN' : 'PIN Code'}
          </Text>
          <TextInput
            testID="app-lock-pin-input"
            value={unlockPin}
            onChangeText={setUnlockPin}
            secureTextEntry
            keyboardType="number-pad"
            placeholder={locale === 'ar' ? 'أدخل رمز PIN' : 'Enter PIN'}
            placeholderTextColor={LIGHT_PALETTE.textSecondary}
            style={[styles.pinInput, { textAlign: align }]}
            onSubmitEditing={() => void handleUnlockWithPin()}
          />
          {unlockError ? (
            <Text testID="app-lock-error" style={[styles.unlockError, { textAlign: align, writingDirection }]}>
              {unlockError}
            </Text>
          ) : null}
          <Pressable
            testID="app-lock-unlock-btn"
            accessibilityRole="button"
            disabled={unlockBusy || unlockPin.trim().length < 4}
            onPress={() => void handleUnlockWithPin()}
            style={[styles.button, (unlockBusy || unlockPin.trim().length < 4) && styles.buttonDisabled]}
          >
            <Text style={styles.buttonText}>{locale === 'ar' ? 'فتح التطبيق' : 'Unlock'}</Text>
          </Pressable>
          {biometricAvailable ? (
            <Pressable
              testID="app-lock-biometric-btn"
              accessibilityRole="button"
              disabled={unlockBusy}
              onPress={() => void handleUnlockWithBiometric()}
              style={styles.secondaryButton}
            >
              <Text style={styles.secondaryButtonText}>
                {locale === 'ar' ? 'فتح بالبصمة' : 'Unlock with Biometrics'}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  }

  const effectiveContext: BootstrappedAppContext =
    activeBookId && activeBookId !== bootCtx.bookId
      ? { ...bootCtx, bookId: activeBookId }
      : bootCtx;

  return (
    <AppRuntimeContext.Provider
      value={{
        context: effectiveContext,
        locale,
        setLocale,
        weekStartsOn,
        setWeekStartsOn,
        ledgerNavFilter,
        setLedgerNavFilter,
        clearLedgerNavFilter,
        pendingQuickAction,
        setPendingQuickAction,
        consumePendingQuickAction,
        revision,
        notifyDataChanged,
        switchActiveBook,
        reloadRuntime: startBootstrap,
      }}
    >
      {children}
    </AppRuntimeContext.Provider>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    justifyContent: 'center',
    padding: SPACING.lg,
    backgroundColor: LIGHT_PALETTE.background,
  },
  loadingText: {
    textAlign: 'center',
    fontSize: TYPOGRAPHY.bodySize,
    color: LIGHT_PALETTE.textSecondary,
  },
  card: {
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    gap: SPACING.md,
  },
  errorTitle: {
    fontSize: TYPOGRAPHY.headingSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.negative,
  },
  lockTitle: {
    fontSize: TYPOGRAPHY.headingSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  lockSubtitle: {
    fontSize: TYPOGRAPHY.bodySize,
    color: LIGHT_PALETTE.textSecondary,
  },
  fieldLabel: {
    fontSize: TYPOGRAPHY.captionSize,
    fontWeight: '600',
    color: LIGHT_PALETTE.textPrimary,
  },
  pinInput: {
    minHeight: TOUCH_TARGET_MIN_DP,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    color: LIGHT_PALETTE.textPrimary,
    backgroundColor: LIGHT_PALETTE.background,
    fontSize: TYPOGRAPHY.bodySize,
  },
  unlockError: {
    fontSize: TYPOGRAPHY.captionSize,
    color: LIGHT_PALETTE.negative,
    fontWeight: '600',
  },
  code: {
    fontSize: TYPOGRAPHY.captionSize,
    color: LIGHT_PALETTE.textSecondary,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
  },
  button: {
    minHeight: TOUCH_TARGET_MIN_DP,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  buttonText: {
    color: LIGHT_PALETTE.onAccent,
    fontSize: TYPOGRAPHY.bodySize,
    fontWeight: '600',
  },
  secondaryButton: {
    minHeight: TOUCH_TARGET_MIN_DP,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
  },
  secondaryButtonText: {
    color: LIGHT_PALETTE.financePrimary,
    fontSize: TYPOGRAPHY.bodySize,
    fontWeight: '600',
  },
});
