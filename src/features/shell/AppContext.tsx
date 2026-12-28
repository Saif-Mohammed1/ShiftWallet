import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { arabicAlign } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import { STRINGS } from '../../i18n/strings';
import {
  bootstrapEncryptedDatabase,
  type BootstrappedAppContext,
} from '../../platform/native/bootstrap';
import { safeDiagnosticCode, toUserErrorSentence } from '../../ui/errors/errorSentence';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';

export interface AppRuntimeState {
  readonly context: BootstrappedAppContext;
  readonly locale: AppLocale;
  readonly setLocale: (next: AppLocale) => void;
  readonly revision: number;
  readonly notifyDataChanged: () => void;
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

export interface AppBootstrapProviderProps {
  readonly bootstrap?: () => Promise<BootstrappedAppContext>;
  readonly initialLocale?: AppLocale;
  readonly children: React.ReactNode;
}

/**
 * Bootstraps the SQLCipher-encrypted database once on mount before rendering tabs.
 * Fails closed on any key/cipher/integrity error with a safe diagnostic code
 * and NEVER falls back to an unencrypted database (Mandate #3 / ADR-005).
 */
export function AppBootstrapProvider({
  bootstrap = defaultBootstrap,
  initialLocale = 'ar',
  children,
}: AppBootstrapProviderProps): React.JSX.Element {
  const [locale, setLocale] = useState<AppLocale>(initialLocale);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [bootCtx, setBootCtx] = useState<BootstrappedAppContext | null>(null);
  const [bootError, setBootError] = useState<unknown>(null);
  const [revision, setRevision] = useState(0);

  const bootstrapRef = useRef(bootstrap);
  bootstrapRef.current = bootstrap;
  const activeRunIdRef = useRef(0);
  const mountedRef = useRef(true);
  const currentCtxRef = useRef<BootstrappedAppContext | null>(null);

  const notifyDataChanged = useCallback(() => {
    setRevision((n) => n + 1);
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

    bootstrapRef
      .current()
      .then((result) => {
        if (!mountedRef.current || activeRunIdRef.current !== runId) {
          void result.close();
          return;
        }
        currentCtxRef.current = result;
        setBootCtx(result);
        setRevision((n) => n + 1);
        setStatus('ready');
      })
      .catch((error: unknown) => {
        if (!mountedRef.current || activeRunIdRef.current !== runId) return;
        // Log only the safe diagnostic code (zero secrets or raw SQL).
        console.error('[ShiftWallet] bootstrap failed:', safeDiagnosticCode(error));
        setBootError(error);
        setStatus('error');
      });
  }, []);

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
    const align = locale === 'ar' ? arabicAlign(true) : 'left';
    const sentence = toUserErrorSentence(bootError, locale);
    const code = safeDiagnosticCode(bootError);
    return (
      <View testID="app-bootstrap-error" style={styles.center}>
        <View style={styles.card}>
          <Text testID="bootstrap-error-message" style={[styles.errorTitle, { textAlign: align }]}>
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

  return (
    <AppRuntimeContext.Provider
      value={{
        context: bootCtx,
        locale,
        setLocale,
        revision,
        notifyDataChanged,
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
  buttonText: {
    color: LIGHT_PALETTE.onAccent,
    fontSize: TYPOGRAPHY.bodySize,
    fontWeight: '600',
  },
});
