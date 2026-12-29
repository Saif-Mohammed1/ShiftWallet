import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { rowDirectionForLocale, textAlignForLocale, writingDirectionForLocale } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import type { CurrencyRecord } from '../../services/ledgerService';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../theme/tokens';
import { ActionSheetModal } from './ActionSheetModal';
import { LabeledField } from './LabeledField';

export interface CurrencyPickerModalProps {
  readonly visible: boolean;
  readonly currencies: readonly CurrencyRecord[];
  readonly selectedCode: string;
  readonly locale?: AppLocale;
  readonly onSelect: (code: string) => void;
  readonly onClose: () => void;
}

/**
 * Searchable ISO-4217 currency selector displaying ONLY engine-supported currencies
 * with exact minor-unit precision (0, 2, or 3 decimals — Section 6 / R08).
 */
export function CurrencyPickerModal({
  visible,
  currencies,
  selectedCode,
  locale = 'ar',
  onSelect,
  onClose,
}: CurrencyPickerModalProps): React.JSX.Element {
  const [query, setQuery] = useState('');
  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);
  const writingDir = writingDirectionForLocale(locale);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return currencies;
    return currencies.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        c.nameEn.toLowerCase().includes(q) ||
        c.nameAr.toLowerCase().includes(q) ||
        c.symbol.toLowerCase().includes(q),
    );
  }, [currencies, query]);

  return (
    <ActionSheetModal
      visible={visible}
      title={locale === 'ar' ? 'اختيار العملة' : 'Select Currency'}
      subtitle={
        locale === 'ar'
          ? `${currencies.length} عملة مدعومة بدقة الوحدات الصغرى المعتمدة في المحرك`
          : `${currencies.length} engine-supported currencies with exact ISO minor units`
      }
      locale={locale}
      testID="currency-picker-modal"
      onClose={() => {
        setQuery('');
        onClose();
      }}
    >
      <LabeledField
        label={locale === 'ar' ? 'بحث عن عملة' : 'Search Currency'}
        value={query}
        onChangeText={setQuery}
        placeholder={locale === 'ar' ? 'ابحث مثلًا: EGP، USD، دينار، يورو، KWD...' : 'Search e.g. EGP, USD, KWD, JPY...'}
        locale={locale}
        testID="currency-search-input"
      />

      {filtered.length === 0 ? (
        <Text style={[styles.empty, { textAlign: align, writingDirection: writingDir }]}>
          {locale === 'ar' ? 'لا توجد عملة مطابقة.' : 'No matching currency.'}
        </Text>
      ) : (
        <View style={styles.list}>
          {filtered.map((cur) => {
            const active = cur.code === selectedCode;
            return (
              <Pressable
                key={cur.code}
                testID={`currency-opt-${cur.code}`}
                accessibilityRole="button"
                onPress={() => {
                  onSelect(cur.code);
                  setQuery('');
                  onClose();
                }}
                style={[styles.row, { flexDirection: rowDir }, active && styles.rowActive]}
              >
                <View style={styles.infoCol}>
                  <Text
                    style={[
                      styles.name,
                      { textAlign: align, writingDirection: writingDir },
                      active && styles.nameActive,
                    ]}
                  >
                    {locale === 'ar' ? cur.nameAr : cur.nameEn}
                  </Text>
                  <Text style={[styles.meta, { textAlign: align }]}>
                    {cur.code} ({cur.symbol}) •{' '}
                    {locale === 'ar'
                      ? cur.minorUnit === 0
                        ? 'بدون كسور'
                        : `${cur.minorUnit} منازل عشرية`
                      : `${cur.minorUnit} decimals`}
                  </Text>
                </View>
                <View style={[styles.codeBadge, active && styles.codeBadgeActive]}>
                  <Text style={[styles.codeText, active && styles.codeTextActive]}>{cur.code}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      )}
    </ActionSheetModal>
  );
}

const styles = StyleSheet.create({
  list: { gap: SPACING.xs },
  empty: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.textSecondary, paddingVertical: SPACING.md },
  row: {
    minHeight: TOUCH_TARGET_MIN_DP,
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs + 2,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  rowActive: {
    borderColor: LIGHT_PALETTE.financePrimary,
    backgroundColor: LIGHT_PALETTE.financeSoft,
  },
  infoCol: { flex: 1, gap: 2 },
  name: { fontSize: TYPOGRAPHY.bodySize, fontWeight: '600', color: LIGHT_PALETTE.textPrimary },
  nameActive: { color: LIGHT_PALETTE.financePrimary, fontWeight: '700' },
  meta: { fontSize: 12, color: LIGHT_PALETTE.textSecondary },
  codeBadge: {
    paddingHorizontal: SPACING.sm,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
  },
  codeBadgeActive: { backgroundColor: LIGHT_PALETTE.financePrimary },
  codeText: { fontSize: 12, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  codeTextActive: { color: LIGHT_PALETTE.onAccent },
});
