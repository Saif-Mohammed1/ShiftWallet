import React, { useContext, useEffect, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { rowDirectionForLocale, textAlignForLocale, writingDirectionForLocale } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../theme/tokens';

export interface ActionSheetModalProps {
  readonly visible: boolean;
  readonly title: string;
  readonly subtitle?: string;
  readonly locale?: AppLocale;
  readonly testID?: string;
  readonly closeTestID?: string;
  readonly onClose: () => void;
  /** Optional sticky footer always pinned above system navigation bar / keyboard (R01). */
  readonly footer?: React.ReactNode;
  readonly children: React.ReactNode;
}

/**
 * Safe-area & keyboard-aware bottom sheet modal (R01 / Section 1 / B-023).
 *
 * Fixes Android 3-button & gesture navigation bar overlap on Android 12–16 edge-to-edge:
 * - Reads real `SafeAreaInsetsContext` (falling back cleanly to zero in standalone tests)
 *   and applies exact bottom inset clearance to both the sheet container and scroll tail.
 * - Avoids combining `adjustResize` with `KeyboardAvoidingView behavior="height"` on Android;
 *   uses a reversible `keyboardDidShow`/`keyboardDidHide` bottom clearance on Android and
 *   `behavior="padding"` on iOS so keyboard open/close never double-shrinks or leaves a stuck gap.
 * - Supports an optional sticky `footer` slot so Save / primary action buttons remain reachable
 *   even on long forms and large font scales.
 */
const FALLBACK_INSETS_CONTEXT = React.createContext<{
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}>({ top: 0, right: 0, bottom: 0, left: 0 });

export function ActionSheetModal({
  visible,
  title,
  subtitle,
  locale = 'ar',
  testID,
  closeTestID = 'modal-close-btn',
  onClose,
  footer,
  children,
}: ActionSheetModalProps): React.JSX.Element {
  const insets =
    useContext(SafeAreaInsetsContext ?? FALLBACK_INSETS_CONTEXT) ?? {
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    };
  const [androidKeyboardHeight, setAndroidKeyboardHeight] = useState(0);

  useEffect(() => {
    if (!visible) {
      setAndroidKeyboardHeight(0);
      return;
    }
    if (Platform.OS !== 'android') return;
    const showSub = Keyboard.addListener('keyboardDidShow', (evt) => {
      const h = evt.endCoordinates?.height ?? 0;
      setAndroidKeyboardHeight(h > 0 ? Math.min(h, 420) : 0);
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      setAndroidKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [visible]);

  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);
  const writingDir = writingDirectionForLocale(locale);

  // On Android edge-to-edge (API 35/36) or 3-button nav (~48dp), Modal windows can draw
  // under the system navigation bar. Always clear `insets.bottom` (min 16dp breathing room),
  // and when the Android soft keyboard is open, shift cleanly above the keyboard without double-shrinking.
  const navBottomClearance = Math.max(insets.bottom, 16);
  const sheetBottomPadding =
    Platform.OS === 'android' && androidKeyboardHeight > 0
      ? androidKeyboardHeight + SPACING.sm
      : navBottomClearance;
  const topSafeMargin = Math.max(insets.top + 12, 24);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent={false}
    >
      <KeyboardAvoidingView
        style={[styles.backdrop, { paddingTop: topSafeMargin }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View
          testID={testID}
          style={[styles.sheet, { paddingBottom: sheetBottomPadding }]}
        >
          <View style={[styles.header, { flexDirection: rowDir }]}>
            <View style={styles.headerTitleCol}>
              <Text style={[styles.title, { textAlign: align, writingDirection: writingDir }]}>
                {title}
              </Text>
              {subtitle ? (
                <Text style={[styles.subtitle, { textAlign: align, writingDirection: writingDir }]}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
            <Pressable
              testID={closeTestID}
              accessibilityRole="button"
              accessibilityLabel={locale === 'ar' ? 'إغلاق' : 'Close'}
              onPress={onClose}
              style={styles.closeBtn}
            >
              <Text style={styles.closeText}>{locale === 'ar' ? 'إغلاق' : 'Close'}</Text>
            </Pressable>
          </View>
          <ScrollView
            style={styles.scroll}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            contentContainerStyle={[
              styles.body,
              { paddingBottom: footer ? SPACING.md : SPACING.lg + 12 },
            ]}
          >
            {children}
          </ScrollView>
          {footer ? (
            <View testID={testID ? `${testID}-footer` : undefined} style={styles.footerContainer}>
              {footer}
            </View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '94%',
    backgroundColor: LIGHT_PALETTE.surface,
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
    borderTopWidth: 1,
    borderColor: LIGHT_PALETTE.border,
  },
  header: {
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    gap: SPACING.sm,
  },
  headerTitleCol: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: TYPOGRAPHY.headingSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  subtitle: {
    fontSize: 12,
    color: LIGHT_PALETTE.textSecondary,
  },
  closeBtn: {
    minHeight: TOUCH_TARGET_MIN_DP,
    minWidth: 64,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
  },
  closeText: {
    fontSize: TYPOGRAPHY.captionSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  // flexShrink is 0 by default in React Native: without this the ScrollView keeps its
  // content height, overflows the 94%-capped sheet, and its lower content (and scroll
  // viewport) ends up behind the soft keyboard / navigation bar on API 35/36
  // edge-to-edge — visible in W8 run 83/84 screenshots. Shrinking keeps the viewport
  // inside the sheet, above the keyboard clearance padding.
  scroll: {
    flexShrink: 1,
  },
  body: {
    padding: SPACING.md,
    gap: SPACING.md,
  },
  footerContainer: {
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
    borderTopWidth: 1,
    borderTopColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.surface,
  },
});
