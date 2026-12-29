import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { getDefaultCurrencyMinorUnit } from '../../domain/money/money';
import { normalizeSearchText } from '../../domain/search/normalizeText';
import { rowDirectionForLocale, textAlignForLocale } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import { formatMoneyDisplay } from '../../i18n/formatMoney';
import type { AccountGroupRecord, AccountRecord } from '../../services/ledgerService';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../theme/tokens';

export interface PickerAccountItem extends AccountRecord {
  readonly nativeBalanceMinor?: number;
  readonly balanceMinor?: number;
}

export interface AccountPickerFieldProps {
  readonly label: string;
  readonly accounts: readonly PickerAccountItem[];
  readonly accountGroups: readonly AccountGroupRecord[];
  readonly selectedAccountId: string | null;
  readonly onSelectAccount: (accountId: string) => void;
  readonly locale: AppLocale;
  readonly excludeAccountId?: string | null;
  readonly triggerTestID?: string;
  readonly searchTestID?: string;
  readonly itemTestIDPrefix?: string;
  readonly showSelectedBalance?: boolean;
  readonly accentColor?: string;
}

const SUBTYPE_LABELS: Readonly<Record<string, { ar: string; en: string }>> = {
  CASH: { ar: 'نقدي', en: 'Cash' },
  BANK: { ar: 'بنك', en: 'Bank' },
  EWALLET: { ar: 'محفظة', en: 'E-Wallet' },
  SAVINGS: { ar: 'ادخار', en: 'Savings' },
  CARD: { ar: 'بطاقة', en: 'Card' },
  CREDIT_CARD: { ar: 'بطاقة', en: 'Card' },
  RECEIVABLE: { ar: 'مستحقات', en: 'Receivable' },
  LIABILITY: { ar: 'التزام', en: 'Liability' },
  CUSTODY: { ar: 'أمانة', en: 'Custody' },
  CUSTODIAL: { ar: 'أمانة', en: 'Custodial' },
  RESTRICTED_REWARDS: { ar: 'مكافآت', en: 'Rewards' },
  REWARD_POINTS: { ar: 'مكافآت', en: 'Rewards' },
};

function subtypeLabel(subType: string, locale: AppLocale): string {
  const entry = SUBTYPE_LABELS[subType];
  if (!entry) return subType;
  return locale === 'ar' ? entry.ar : entry.en;
}

function resolveAccountBalanceMinor(acc: PickerAccountItem): number | null {
  if (typeof acc.nativeBalanceMinor === 'number') return acc.nativeBalanceMinor;
  if (typeof acc.balanceMinor === 'number') return acc.balanceMinor;
  return null;
}

interface AccountGroupBucket {
  readonly id: string;
  readonly label: string;
  readonly color: string;
  readonly accounts: readonly PickerAccountItem[];
}

/**
 * Grouped, Collapsible, Searchable Account Picker (v0.4.3):
 * - Mirrors the Category Picker UX: compact summary trigger -> searchable hierarchical Group -> Account selector.
 * - Strictly keyed by `account.id` (zero ambiguity when two accounts share the same name).
 * - Displays per-group account count and each account's exact balance with currency-accurate minor units.
 */
export function AccountPickerField({
  label,
  accounts,
  accountGroups,
  selectedAccountId,
  onSelectAccount,
  locale,
  excludeAccountId = null,
  triggerTestID,
  searchTestID,
  itemTestIDPrefix,
  showSelectedBalance = true,
  accentColor = LIGHT_PALETTE.financePrimary,
}: AccountPickerFieldProps): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [expandedGroupIds, setExpandedGroupIds] = useState<Readonly<Record<string, boolean>>>({});

  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);

  const visibleAccounts = useMemo(
    () => accounts.filter((a) => !a.archivedAtUtc && a.id !== excludeAccountId),
    [accounts, excludeAccountId],
  );

  const groupMap = useMemo(
    () => new Map(accountGroups.map((g) => [g.id, g])),
    [accountGroups],
  );

  const selectedAccount = useMemo(
    () => visibleAccounts.find((a) => a.id === selectedAccountId) ?? null,
    [selectedAccountId, visibleAccounts],
  );

  const selectedSummary = useMemo(() => {
    if (!selectedAccount) {
      return locale === 'ar' ? 'اختر المجموعة والحساب...' : 'Choose group & account...';
    }
    const grp = selectedAccount.groupId ? groupMap.get(selectedAccount.groupId) : null;
    const grpPrefix = grp ? `${locale === 'ar' ? grp.nameAr : grp.nameEn} / ` : '';
    const accName = locale === 'ar' ? selectedAccount.nameAr : selectedAccount.nameEn;
    return `${grpPrefix}${accName} • ${subtypeLabel(selectedAccount.subType, locale)} (${selectedAccount.currencyCode})`;
  }, [groupMap, locale, selectedAccount]);

  const buckets = useMemo((): readonly AccountGroupBucket[] => {
    const q = normalizeSearchText(search);
    const activeGroups = accountGroups
      .filter((g) => !g.archivedAtUtc)
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder);

    const byGroup = new Map<string, PickerAccountItem[]>();
    const ungrouped: PickerAccountItem[] = [];

    for (const acc of visibleAccounts) {
      const grp = acc.groupId ? groupMap.get(acc.groupId) : null;
      const matches =
        !q ||
        normalizeSearchText(
          `${acc.nameAr} ${acc.nameEn} ${acc.currencyCode} ${acc.subType} ${subtypeLabel(acc.subType, 'ar')} ${subtypeLabel(acc.subType, 'en')} ${grp ? `${grp.nameAr} ${grp.nameEn}` : ''}`,
        ).includes(q);
      if (!matches) continue;

      if (acc.groupId && grp && !grp.archivedAtUtc) {
        const list = byGroup.get(acc.groupId) ?? [];
        list.push(acc);
        byGroup.set(acc.groupId, list);
      } else {
        ungrouped.push(acc);
      }
    }

    const result: AccountGroupBucket[] = [];
    for (const g of activeGroups) {
      const list = byGroup.get(g.id);
      if (list && list.length > 0) {
        result.push({
          id: g.id,
          label: locale === 'ar' ? g.nameAr : g.nameEn,
          color: g.color ?? accentColor,
          accounts: list,
        });
      }
    }
    if (ungrouped.length > 0) {
      result.push({
        id: '__ungrouped__',
        label: locale === 'ar' ? 'حسابات بدون مجموعة' : 'Ungrouped Accounts',
        color: LIGHT_PALETTE.textSecondary,
        accounts: ungrouped,
      });
    }
    return result;
  }, [accentColor, accountGroups, groupMap, locale, search, visibleAccounts]);

  const isGroupExpanded = (bucketId: string): boolean => {
    if (search.trim().length > 0) return true;
    if (buckets.length === 1) return true;
    if (expandedGroupIds[bucketId] !== undefined) return Boolean(expandedGroupIds[bucketId]);
    // Auto-expand the group containing the currently selected account
    const selectedBucketId =
      selectedAccount?.groupId && groupMap.get(selectedAccount.groupId) && !groupMap.get(selectedAccount.groupId)!.archivedAtUtc
        ? selectedAccount.groupId
        : '__ungrouped__';
    return bucketId === selectedBucketId;
  };

  const toggleGroup = (bucketId: string) => {
    setExpandedGroupIds((prev) => ({
      ...prev,
      [bucketId]: !isGroupExpanded(bucketId),
    }));
  };

  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { textAlign: align }]}>{label}</Text>
      <Pressable
        testID={triggerTestID}
        accessibilityRole="button"
        onPress={() => setOpen((prev) => !prev)}
        style={[
          styles.trigger,
          open && { borderColor: accentColor, backgroundColor: '#F0FDFA' },
          { flexDirection: rowDir },
        ]}
      >
        <Text
          numberOfLines={1}
          style={[
            styles.triggerText,
            !selectedAccount && styles.triggerPlaceholder,
            { textAlign: align },
          ]}
        >
          {selectedSummary}
        </Text>
        <Text style={[styles.triggerAction, { color: accentColor }]}>
          {open
            ? locale === 'ar'
              ? 'إغلاق ▲'
              : 'Close ▲'
            : locale === 'ar'
              ? 'تغيير ▼'
              : 'Change ▼'}
        </Text>
      </Pressable>

      {showSelectedBalance &&
        selectedAccount &&
        resolveAccountBalanceMinor(selectedAccount) !== null && (
          <Text style={[styles.balanceHint, { textAlign: align }]}>
            {locale === 'ar' ? 'الرصيد الحالي:' : 'Current balance:'}{' '}
            {formatMoneyDisplay(
              resolveAccountBalanceMinor(selectedAccount)!,
              getDefaultCurrencyMinorUnit(selectedAccount.currencyCode),
              selectedAccount.currencyCode,
              locale,
            )}
          </Text>
        )}

      {open && (
        <View style={styles.panel}>
          <TextInput
            testID={searchTestID}
            value={search}
            onChangeText={setSearch}
            placeholder={
              locale === 'ar'
                ? 'ابحث باسم الحساب أو المجموعة أو العملة...'
                : 'Search account, group, type, or currency...'
            }
            placeholderTextColor={LIGHT_PALETTE.textSecondary}
            style={[styles.searchInput, { textAlign: align }]}
          />

          {buckets.length === 0 ? (
            <Text style={[styles.emptyText, { textAlign: align }]}>
              {locale === 'ar' ? 'لا توجد حسابات مطابقة.' : 'No matching accounts.'}
            </Text>
          ) : (
            <View style={styles.groupList}>
              {buckets.map((bucket) => {
                const expanded = isGroupExpanded(bucket.id);
                return (
                  <View key={bucket.id} style={styles.groupCard}>
                    <Pressable
                      testID={
                        itemTestIDPrefix
                          ? `${itemTestIDPrefix}-group-${bucket.id}`
                          : undefined
                      }
                      accessibilityRole="button"
                      onPress={() => toggleGroup(bucket.id)}
                      style={[styles.groupHeader, { flexDirection: rowDir }]}
                    >
                      <View style={[styles.groupTitleRow, { flexDirection: rowDir }]}>
                        <View style={[styles.groupDot, { backgroundColor: bucket.color }]} />
                        <Text style={[styles.groupTitle, { textAlign: align }]}>
                          {bucket.label} ({bucket.accounts.length})
                        </Text>
                      </View>
                      <Text style={styles.chevron}>{expanded ? '▾' : '▸'}</Text>
                    </Pressable>

                    {expanded && (
                      <View style={styles.accountList}>
                        {bucket.accounts.map((acc) => {
                          const active = acc.id === selectedAccountId;
                          const accName = locale === 'ar' ? acc.nameAr : acc.nameEn;
                          const balMinor = resolveAccountBalanceMinor(acc);
                          return (
                            <Pressable
                              key={acc.id}
                              testID={
                                itemTestIDPrefix
                                  ? `${itemTestIDPrefix}-${acc.id}`
                                  : undefined
                              }
                              accessibilityRole="button"
                              onPress={() => {
                                onSelectAccount(acc.id);
                                setOpen(false);
                                setSearch('');
                              }}
                              style={[
                                styles.accountRow,
                                active && {
                                  backgroundColor: accentColor,
                                  borderColor: accentColor,
                                },
                                { flexDirection: rowDir },
                              ]}
                            >
                              <View style={styles.accountMeta}>
                                <Text
                                  style={[
                                    styles.accountName,
                                    active && styles.accountNameActive,
                                    { textAlign: align },
                                  ]}
                                >
                                  {`${accName} • ${subtypeLabel(acc.subType, locale)} (${acc.currencyCode})`}
                                </Text>
                              </View>
                              {balMinor !== null && (
                                <Text
                                  style={[
                                    styles.accountBal,
                                    active && styles.accountNameActive,
                                  ]}
                                >
                                  {formatMoneyDisplay(
                                    balMinor,
                                    getDefaultCurrencyMinorUnit(acc.currencyCode),
                                    acc.currencyCode,
                                    locale,
                                  )}
                                </Text>
                              )}
                            </Pressable>
                          );
                        })}
                      </View>
                    )}
                  </View>
                );
              })}
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 4,
  },
  label: {
    fontSize: TYPOGRAPHY.captionSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textSecondary,
  },
  trigger: {
    minHeight: TOUCH_TARGET_MIN_DP,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.background,
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.xs,
  },
  triggerText: {
    flex: 1,
    fontSize: TYPOGRAPHY.bodySize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  triggerPlaceholder: {
    color: LIGHT_PALETTE.textSecondary,
    fontWeight: '500',
  },
  triggerAction: {
    fontSize: 12,
    fontWeight: '700',
  },
  balanceHint: {
    fontSize: 12,
    color: LIGHT_PALETTE.textSecondary,
  },
  panel: {
    marginTop: 2,
    padding: SPACING.sm,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.surface,
    gap: SPACING.xs,
  },
  searchInput: {
    minHeight: 40,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.background,
    paddingHorizontal: SPACING.sm,
    fontSize: 13,
    color: LIGHT_PALETTE.textPrimary,
  },
  emptyText: {
    fontSize: 12,
    color: LIGHT_PALETTE.textSecondary,
    paddingVertical: SPACING.xs,
  },
  groupList: {
    gap: SPACING.xs,
  },
  groupCard: {
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
    backgroundColor: LIGHT_PALETTE.background,
  },
  groupHeader: {
    minHeight: 40,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  groupTitleRow: {
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  groupDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  groupTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
    flex: 1,
  },
  chevron: {
    fontSize: 14,
    fontWeight: '700',
    color: LIGHT_PALETTE.textSecondary,
  },
  accountList: {
    backgroundColor: LIGHT_PALETTE.surface,
    padding: 6,
    gap: 6,
    borderTopWidth: 1,
    borderTopColor: LIGHT_PALETTE.border,
  },
  accountRow: {
    minHeight: 40,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.background,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.xs,
  },
  accountMeta: {
    flex: 1,
  },
  accountName: {
    fontSize: 13,
    fontWeight: '600',
    color: LIGHT_PALETTE.textPrimary,
  },
  accountBal: {
    fontSize: 12,
    fontWeight: '700',
    color: LIGHT_PALETTE.textSecondary,
  },
  accountNameActive: {
    color: '#FFFFFF',
  },
});
