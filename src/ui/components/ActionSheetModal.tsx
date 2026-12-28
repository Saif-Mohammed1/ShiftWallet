import React from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { rowDirectionForLocale, textAlignForLocale } from '../../i18n/direction';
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
  readonly children: React.ReactNode;
}

/**
 * Keyboard-aware bottom sheet modal for progressive disclosure (UX-06 / UX-11).
 * Keeps main screens concise while forms open cleanly with full scroll & keyboard support.
 */
export function ActionSheetModal({
  visible,
  title,
  subtitle,
  locale = 'ar',
  testID,
  closeTestID = 'modal-close-btn',
  onClose,
  children,
}: ActionSheetModalProps): React.JSX.Element {
  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View testID={testID} style={styles.sheet}>
          <View style={[styles.header, { flexDirection: rowDir }]}>
            <View style={styles.headerTitleCol}>
              <Text style={[styles.title, { textAlign: align }]}>{title}</Text>
              {subtitle ? (
                <Text style={[styles.subtitle, { textAlign: align }]}>{subtitle}</Text>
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
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.body}
          >
            {children}
          </ScrollView>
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
    maxHeight: '90%',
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
    borderBottomColor: LIGHT_PALETTE.border,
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
  body: {
    padding: SPACING.md,
    paddingBottom: 40,
    gap: SPACING.md,
  },
});
