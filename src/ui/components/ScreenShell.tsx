import React from 'react';
import {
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
 * Keyboard-aware, SafeArea-padded scrollable screen container (UX-10 / UX-11).
 *
 * - Pairs with `android.softwareKeyboardLayoutMode: "resize"` in `app.json`.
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
  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={keyboardVerticalOffset}
    >
      <ScrollView
        testID={testID}
        style={styles.scroll}
        contentContainerStyle={[styles.container, { paddingBottom: bottomPadding }]}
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
