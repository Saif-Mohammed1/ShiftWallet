import React, { useEffect, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  type ScrollViewProps,
} from 'react-native';

import { LIGHT_PALETTE, SPACING } from '../theme/tokens';

export interface ScreenShellProps {
  readonly testID?: string;
  readonly children: React.ReactNode;
  /** Extra bottom padding so the final card/button never clips behind the bottom tab bar or keyboard (UX-10 / UX-11). */
  readonly bottomPadding?: number;
  readonly keyboardVerticalOffset?: number;
  readonly scrollProps?: Omit<ScrollViewProps, 'children' | 'style' | 'contentContainerStyle'>;
}

/**
 * Keyboard-aware, SafeArea-padded scrollable screen container (UX-10 / UX-11 / B-019).
 *
 * - On Android, `app.json` already sets `android.softwareKeyboardLayoutMode: "resize"` (`adjustResize`).
 *   Combining `adjustResize` with `KeyboardAvoidingView behavior="height"` causes double-shrinking
 *   and stuck bottom gaps on Android 12–14. Instead, we leave Android KAV behavior undefined and
 *   track `keyboardDidShow`/`keyboardDidHide` to add clean, reversible bottom scroll clearance
 *   (which also protects Android 15/16 edge-to-edge screens).
 * - Sets `keyboardShouldPersistTaps="handled"` so tapping a search result or Save button
 *   while the soft keyboard is visible executes immediately on the first tap (U20).
 */
export function ScreenShell({
  testID,
  children,
  bottomPadding = 96,
  keyboardVerticalOffset = Platform.OS === 'ios' ? 88 : 0,
  scrollProps,
}: ScreenShellProps): React.JSX.Element {
  const [androidKeyboardInset, setAndroidKeyboardInset] = useState(0);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const showSub = Keyboard.addListener('keyboardDidShow', (evt) => {
      const h = evt.endCoordinates?.height ?? 0;
      setAndroidKeyboardInset(h > 0 ? Math.min(h, 360) : 0);
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      setAndroidKeyboardInset(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const effectiveBottomPadding = bottomPadding + (Platform.OS === 'android' ? androidKeyboardInset : 0);

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={keyboardVerticalOffset}
    >
      <ScrollView
        testID={testID}
        style={styles.scroll}
        contentContainerStyle={[styles.container, { paddingBottom: effectiveBottomPadding }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        {...scrollProps}
      >
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
    backgroundColor: LIGHT_PALETTE.background,
  },
  scroll: {
    flex: 1,
    backgroundColor: LIGHT_PALETTE.background,
  },
  container: {
    padding: SPACING.md,
    gap: SPACING.md,
  },
});
