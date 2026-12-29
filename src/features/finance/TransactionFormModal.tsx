import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { getDefaultCurrencyMinorUnit, parseMajorToMinor, type MinorUnits } from '../../domain/money/money';
import { rowDirectionForLocale, textAlignForLocale, writingDirectionForLocale } from '../../i18n/direction';
import { getTodayLocalDate, type AppLocale, type WeekStartDay } from '../../i18n/formatDate';
import { formatMoneyDisplay } from '../../i18n/formatMoney';
import type { AccountRecord, LedgerService } from '../../services/ledgerService';
import type { PeopleDebtService, PersonRecord } from '../../services/peopleDebtService';
import type { RefundHoldService } from '../../services/refundHoldService';
import { ActionSheetModal } from '../../ui/components/ActionSheetModal';
import { DatePickerField } from '../../ui/components/DatePickerField';
import { LabeledField } from '../../ui/components/LabeledField';
import { safeDiagnosticCode, toUserErrorSentence } from '../../ui/errors/errorSentence';
import { useActionLock } from '../../ui/hooks/useActionLock';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';
import type { CategoryItem, TagItem } from './CategoryTagManagerModal';

export type TransactionFormMode = 'EXPENSE' | 'INCOME' | 'TRANSFER' | 'HOLD';
type ExpenseSubMode = 'SIMPLE' | 'SPLIT' | 'MIXED' | 'SHARED_BILL';

export interface AccountWithBalance extends AccountRecord {
  readonly nativeBalanceMinor: MinorUnits;
  readonly minorUnit?: number;
}

export interface TransactionFormModalProps {
  readonly visible: boolean;
  readonly initialMode: TransactionFormMode;
  readonly defaultDate?: string;
  readonly onClose: () => void;
  readonly ledger: LedgerService;
  readonly peopleDebt?: PeopleDebtService;
  readonly refundHold?: RefundHoldService;
  readonly bookId: string;
  readonly accounts: readonly AccountWithBalance[];
  readonly categories: readonly CategoryItem[];
  readonly tags: readonly TagItem[];
  readonly people: readonly PersonRecord[];
  readonly locale: AppLocale;
  readonly weekStartsOn?: WeekStartDay;
  readonly onSaved: (savedLocalDate: string) => Promise<void> | void;
}

function accountSubTypeShort(subType: string, locale: AppLocale): string {
  const map: Record<string, { ar: string; en: string }> = {
    CASH: { ar: 'نقدي', en: 'Cash' },
    BANK: { ar: 'بنك', en: 'Bank' },
    EWALLET: { ar: 'محفظة', en: 'E-Wallet' },
    SAVINGS: { ar: 'ادخار', en: 'Savings' },
    CARD: { ar: 'بطاقة', en: 'Card' },
    RECEIVABLE: { ar: 'مستحقات', en: 'Receivable' },
    LIABILITY: { ar: 'التزام', en: 'Liability' },
    CUSTODY: { ar: 'أمانة', en: 'Custody' },
    RESTRICTED_REWARDS: { ar: 'مكافآت', en: 'Rewards' },
  };
  const found = map[subType];
  return found ? (locale === 'ar' ? found.ar : found.en) : subType;
}

/**
 * Compact, uncluttered Transaction Form Modal (Section 7 & 8 / R01 / R09):
 * - Progressive 2-step Parent -> Subcategory picker with instant search (no 24-chip inline dump).
 * - Searchable multi-tag picker showing only selected tags inline with quick removal.
 * - Visual DatePickerField (no forced manual date typing, BiDi-safe ISO format).
 * - Disambiguated account labels (`Name • Type • Currency`) selected strictly by `account.id`.
 * - Pre-save confirmation strip + sticky Save/Cancel footer always reachable above nav bar & keyboard.
 * - Preserves entire draft when opening/closing sub-pickers; writes ZERO entries on Cancel.
 */
export function TransactionFormModal({
  visible,
  initialMode,
  defaultDate,
  onClose,
  ledger,
  peopleDebt,
  refundHold,
  bookId,
  accounts,
  categories,
  tags,
  people,
  locale,
  weekStartsOn = 6,
  onSaved,
}: TransactionFormModalProps): React.JSX.Element {
  const [mode, setMode] = useState<TransactionFormMode>(initialMode);
  const [expenseSubMode, setExpenseSubMode] = useState<ExpenseSubMode>('SIMPLE');
  const [accountId, setAccountId] = useState<string | null>(accounts[0]?.id ?? null);
  const [secondAccountId, setSecondAccountId] = useState<string | null>(accounts[1]?.id ?? null);
  const [amountInput, setAmountInput] = useState('');
  const [secondAmountInput, setSecondAmountInput] = useState('');
  const [fxToAmountInput, setFxToAmountInput] = useState('');
  const [fxFromToBookInput, setFxFromToBookInput] = useState('1');
  const [fxToToBookInput, setFxToToBookInput] = useState('1');
  const [feeInput, setFeeInput] = useState('');
  const [localDate, setLocalDate] = useState(defaultDate ?? getTodayLocalDate());
  const [note, setNote] = useState('');

  // Compact Category & Tag pickers (draft preserved when opening/closing pickers!)
  const [categoryPickerOpen, setCategoryPickerOpen] = useState(false);
  const [categorySearch, setCategorySearch] = useState('');
  const [browsingParentId, setBrowsingParentId] = useState<string | null>(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [secondCategoryId, setSecondCategoryId] = useState<string | null>(null);

  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const [tagSearch, setTagSearch] = useState('');
  const [selectedTagIds, setSelectedTagIds] = useState<readonly string[]>([]);

  const [sharedPersonId, setSharedPersonId] = useState<string | null>(null);
  const [personalShareInput, setPersonalShareInput] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const { busy, runExclusive } = useActionLock();

  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);
  const writingDir = writingDirectionForLocale(locale);

  // Reset form ONLY when `visible` transitions from false -> true (never on background accounts refresh!)
  useEffect(() => {
    if (visible) {
      setMode(initialMode);
      setExpenseSubMode('SIMPLE');
      setAmountInput('');
      setSecondAmountInput('');
      setFxToAmountInput('');
      setFxFromToBookInput('1');
      setFxToToBookInput('1');
      setFeeInput('');
      setLocalDate(defaultDate ?? getTodayLocalDate());
      setNote('');
      setCategoryPickerOpen(false);
      setCategorySearch('');
      setBrowsingParentId(null);
      setSelectedCategoryId(null);
      setSecondCategoryId(null);
      setTagPickerOpen(false);
      setTagSearch('');
      setSelectedTagIds([]);
      setPersonalShareInput('');
      setErrorText(null);
      setAccountId((prev) => (prev && accounts.some((a) => a.id === prev) ? prev : (accounts[0]?.id ?? null)));
      setSecondAccountId((prev) =>
        prev && accounts.some((a) => a.id === prev) ? prev : (accounts[1]?.id ?? null),
      );
      setSharedPersonId((prev) => (prev && people.some((p) => p.id === prev) ? prev : (people[0]?.id ?? null)));
    }
    // Intentionally reset draft only when modal opens or initialMode/defaultDate changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, initialMode, defaultDate]);

  const catKind: 'EXPENSE' | 'INCOME' = mode === 'INCOME' ? 'INCOME' : 'EXPENSE';

  const { enrichedCategories, parentCategories, childrenByParent, categoryById } = useMemo(() => {
    const ofKind = categories.filter((c) => c.kind === catKind && !c.archivedAtUtc);
    const parentList = ofKind.filter((c) => c.parentId === null);
    const parentMap = new Map(parentList.map((p) => [p.id, p]));
    const childMap = new Map<string, (CategoryItem & { readonly labelAr: string; readonly labelEn: string })[]>();
    const enriched = ofKind.map((c) => {
      const parent = c.parentId ? parentMap.get(c.parentId) : null;
      const labelAr = parent ? `${parent.nameAr} / ${c.nameAr}` : c.nameAr;
      const labelEn = parent ? `${parent.nameEn} / ${c.nameEn}` : c.nameEn;
      const item = { ...c, labelAr, labelEn };
      if (c.parentId) {
        const arr = childMap.get(c.parentId) ?? [];
        arr.push(item);
        childMap.set(c.parentId, arr);
      }
      return item;
    });
    return {
      enrichedCategories: enriched,
      parentCategories: parentList,
      childrenByParent: childMap,
      categoryById: new Map(enriched.map((c) => [c.id, c])),
    };
  }, [catKind, categories]);

  const searchedCategories = useMemo(() => {
    const q = categorySearch.trim().toLowerCase();
    if (!q) return [];
    return enrichedCategories.filter(
      (c) => c.labelAr.toLowerCase().includes(q) || c.labelEn.toLowerCase().includes(q),
    );
  }, [categorySearch, enrichedCategories]);

  const searchedTags = useMemo(() => {
    const activeTags = tags.filter((t) => !t.archivedAtUtc);
    const q = tagSearch.trim().toLowerCase();
    if (!q) return activeTags;
    return activeTags.filter(
      (t) => t.nameAr.toLowerCase().includes(q) || t.nameEn.toLowerCase().includes(q),
    );
  }, [tagSearch, tags]);

  const toggleTag = (tagId: string) => {
    setSelectedTagIds((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId],
    );
  };

  const selectedAccount = accounts.find((a) => a.id === accountId) ?? null;
  const destinationAccount = accounts.find((a) => a.id === secondAccountId) ?? null;
  const currency = selectedAccount?.currencyCode ?? 'EGP';
  const minorUnit = selectedAccount?.minorUnit ?? getDefaultCurrencyMinorUnit(currency);
  const destMinorUnit =
    destinationAccount?.minorUnit ??
    (destinationAccount ? getDefaultCurrencyMinorUnit(destinationAccount.currencyCode) : 2);

  const isCrossCurrencyTransfer =
    mode === 'TRANSFER' &&
    selectedAccount !== null &&
    destinationAccount !== null &&
    selectedAccount.currencyCode !== destinationAccount.currencyCode;

  const selectedCategoryObj = selectedCategoryId ? categoryById.get(selectedCategoryId) ?? null : null;
  const selectedPersonObj = sharedPersonId ? people.find((p) => p.id === sharedPersonId) ?? null : null;

  const formatAccountChip = (a: AccountWithBalance): string =>
    `${locale === 'ar' ? a.nameAr : a.nameEn} • ${accountSubTypeShort(a.subType, locale)} (${a.currencyCode})`;

  const disabledReason = useMemo(() => {
    if (accounts.length === 0) {
      return locale === 'ar'
        ? 'أنشئ حسابًا ماليًا أولًا قبل تسجيل أي معاملة.'
        : 'Create a financial account first before recording a transaction.';
    }
    if (!accountId || !selectedAccount) {
      return locale === 'ar' ? 'اختر الحساب أولًا.' : 'Select an account first.';
    }
    if (!amountInput.trim()) {
      return locale === 'ar' ? 'أدخل المبلغ للمتابعة.' : 'Enter an amount to continue.';
    }
    if (mode === 'TRANSFER') {
      if (accounts.length < 2) {
        return locale === 'ar'
          ? 'يلزم وجود حسابين على الأقل لإجراء تحويل.'
          : 'At least two accounts are required for a transfer.';
      }
      if (!secondAccountId || secondAccountId === accountId) {
        return locale === 'ar' ? 'اختر حساب وجهة مختلف عن حساب المصدر.' : 'Choose a different destination account.';
      }
      if (isCrossCurrencyTransfer && !fxToAmountInput.trim()) {
        return locale === 'ar'
          ? 'أدخل المبلغ المستلم بعملة حساب الوجهة.'
          : 'Enter the received amount in destination currency.';
      }
    }
    if (mode === 'EXPENSE' && expenseSubMode === 'SHARED_BILL' && !sharedPersonId) {
      return locale === 'ar' ? 'أضف شخصًا في تبويب السلف أولًا لتقسيم فاتورة مشتركة.' : 'Add a person in People tab first.';
    }
    return null;
  }, [
    accountId,
    accounts.length,
    amountInput,
    expenseSubMode,
    fxToAmountInput,
    isCrossCurrencyTransfer,
    locale,
    mode,
    secondAccountId,
    selectedAccount,
    sharedPersonId,
  ]);

  const handleSave = () =>
    runExclusive(async () => {
      setErrorText(null);
      if (disabledReason || !accountId) {
        setErrorText(disabledReason);
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate.trim())) {
        setErrorText(
          locale === 'ar'
            ? 'اختر تاريخًا صحيحًا من منتقي التاريخ.'
            : 'Select a valid calendar date.',
        );
        return;
      }
      try {
        const cleanDate = localDate.trim();
        const totalMinor = parseMajorToMinor(amountInput.trim(), minorUnit);
        const cleanNote = note.trim();

        if (mode === 'INCOME') {
          await ledger.postIncome({
            bookId,
            destinationAccountId: accountId,
            currencyCode: currency,
            amountMinor: totalMinor,
            localDate: cleanDate,
            categoryId: selectedCategoryId,
            tagIds: selectedTagIds.length > 0 ? selectedTagIds : undefined,
            note: cleanNote || (locale === 'ar' ? 'دخل' : 'Income'),
          });
        } else if (mode === 'TRANSFER') {
          if (!secondAccountId || secondAccountId === accountId || !destinationAccount) return;
          const feeMinor =
            feeInput.trim() && feeInput.trim() !== '0'
              ? parseMajorToMinor(feeInput.trim(), minorUnit)
              : 0;
          if (isCrossCurrencyTransfer) {
            const toMinor = parseMajorToMinor(fxToAmountInput.trim(), destMinorUnit);
            let fromToBook = fxFromToBookInput.trim() || '1';
            let toToBook = fxToToBookInput.trim() || '1';
            if (fromToBook === '1' && toToBook === '1' && totalMinor > 0 && toMinor > 0) {
              const fromMajor = totalMinor / Math.pow(10, minorUnit);
              const toMajor = toMinor / Math.pow(10, destMinorUnit);
              if (destinationAccount.currencyCode === 'EGP') {
                fromToBook = (toMajor / fromMajor).toFixed(6);
                toToBook = '1';
              } else if (currency === 'EGP') {
                fromToBook = '1';
                toToBook = (fromMajor / toMajor).toFixed(6);
              }
            }
            await ledger.postFxExchange({
              bookId,
              fromAccountId: accountId,
              fromCurrency: currency,
              fromAmountMinor: totalMinor,
              fromToBookFxRate: fromToBook,
              toAccountId: secondAccountId,
              toCurrency: destinationAccount.currencyCode,
              toAmountMinor: toMinor,
              toToBookFxRate: toToBook,
              feeInFromCurrencyMinor: feeMinor,
              localDate: cleanDate,
              note: cleanNote || (locale === 'ar' ? 'تحويل عملات (FX)' : 'FX currency exchange'),
            });
          } else {
            await ledger.postTransfer({
              bookId,
              fromAccountId: accountId,
              toAccountId: secondAccountId,
              currencyCode: currency,
              amountMinor: totalMinor,
              feeMinor,
              localDate: cleanDate,
              tagIds: selectedTagIds.length > 0 ? selectedTagIds : undefined,
              note: cleanNote || (locale === 'ar' ? 'تحويل بين الحسابات' : 'Transfer'),
            });
          }
        } else if (mode === 'HOLD') {
          if (!refundHold) return;
          await refundHold.placeHold({
            bookId,
            accountId,
            currencyCode: currency,
            amountMinor: totalMinor,
            note: cleanNote || (locale === 'ar' ? 'حجز مؤقت' : 'Pending hold'),
          });
        } else {
          if (expenseSubMode === 'SHARED_BILL' && peopleDebt && sharedPersonId) {
            const personalMinor = parseMajorToMinor(personalShareInput.trim() || '0', minorUnit);
            const owedMinor = totalMinor - personalMinor;
            if (owedMinor <= 0 || personalMinor < 0) {
              setErrorText(
                locale === 'ar'
                  ? 'نصيبك الشخصي يجب أن يكون أقل من إجمالي الفاتورة.'
                  : 'Your personal share must be less than total bill.',
              );
              return;
            }
            await peopleDebt.postSharedBill({
              bookId,
              personId: sharedPersonId,
              fundingAccountId: accountId,
              currencyCode: currency,
              totalPaidMinor: totalMinor,
              personalExpenseMinor: personalMinor,
              owedByPersonMinor: owedMinor,
              localDate: cleanDate,
              categoryId: selectedCategoryId,
              note: cleanNote || (locale === 'ar' ? 'فاتورة مشتركة' : 'Shared bill'),
            });
          } else if (expenseSubMode === 'MIXED' && secondAccountId && secondAccountId !== accountId) {
            const part2Minor = parseMajorToMinor(secondAmountInput.trim() || '0', minorUnit);
            const part1Minor = totalMinor - part2Minor;
            if (part1Minor <= 0 || part2Minor <= 0) {
              setErrorText(
                locale === 'ar'
                  ? 'أدخل مبلغ الحساب الثاني بحيث يكون أقل من الإجمالي وأكبر من صفر.'
                  : 'Second account amount must be > 0 and < total.',
              );
              return;
            }
            await ledger.postExpense({
              bookId,
              currencyCode: currency,
              totalAmountMinor: totalMinor,
              localDate: cleanDate,
              fundingSources: [
                { accountId, amountMinor: part1Minor },
                { accountId: secondAccountId, amountMinor: part2Minor },
              ],
              categoryId: selectedCategoryId,
              note: cleanNote || (locale === 'ar' ? 'مصروف بتمويل مختلط' : 'Mixed-funded expense'),
              tagIds: selectedTagIds.length > 0 ? selectedTagIds : undefined,
            });
          } else if (expenseSubMode === 'SPLIT' && selectedCategoryId && secondCategoryId) {
            const part2Minor = parseMajorToMinor(secondAmountInput.trim() || '0', minorUnit);
            const part1Minor = totalMinor - part2Minor;
            if (part1Minor <= 0 || part2Minor <= 0) {
              setErrorText(
                locale === 'ar'
                  ? 'أدخل مبلغ التصنيف الثاني بحيث يكون أقل من الإجمالي وأكبر من صفر.'
                  : 'Second split amount must be > 0 and < total.',
              );
              return;
            }
            await ledger.postExpense({
              bookId,
              currencyCode: currency,
              totalAmountMinor: totalMinor,
              fundingSources: [{ accountId, amountMinor: totalMinor }],
              localDate: cleanDate,
              splits: [
                { categoryId: selectedCategoryId, amountMinor: part1Minor },
                { categoryId: secondCategoryId, amountMinor: part2Minor },
              ],
              note: cleanNote || (locale === 'ar' ? 'مصروف مقسّم' : 'Split expense'),
              tagIds: selectedTagIds.length > 0 ? selectedTagIds : undefined,
            });
          } else {
            await ledger.postExpense({
              bookId,
              currencyCode: currency,
              totalAmountMinor: totalMinor,
              fundingSources: [{ accountId, amountMinor: totalMinor }],
              localDate: cleanDate,
              categoryId: selectedCategoryId,
              note: cleanNote || (locale === 'ar' ? 'مصروف' : 'Expense'),
              tagIds: selectedTagIds.length > 0 ? selectedTagIds : undefined,
            });
          }
        }

        onClose();
        await onSaved(cleanDate);
      } catch (err) {
        setErrorText(`${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`);
      }
    });

  // Compact pre-save summary text
  const modeLabel =
    mode === 'EXPENSE'
      ? locale === 'ar'
        ? 'مصروف'
        : 'Expense'
      : mode === 'INCOME'
        ? locale === 'ar'
          ? 'دخل'
          : 'Income'
        : mode === 'TRANSFER'
          ? locale === 'ar'
            ? 'تحويل'
            : 'Transfer'
          : locale === 'ar'
            ? 'حجز مؤقت'
            : 'Hold';

  const footerNode = (
    <View style={styles.footerBlock}>
      {/* Pre-save confirmation strip (Section 7) */}
      {selectedAccount && amountInput.trim().length > 0 && (
        <View testID="txn-presave-summary" style={styles.summaryStrip}>
          <Text style={[styles.summaryText, { textAlign: align, writingDirection: writingDir }]}>
            {locale === 'ar'
              ? `${modeLabel} • ${formatAccountChip(selectedAccount)} • ${amountInput.trim()} ${currency}${
                  selectedCategoryObj ? ` • ${selectedCategoryObj.labelAr}` : ''
                }${
                  mode === 'TRANSFER' && destinationAccount
                    ? ` ← ${formatAccountChip(destinationAccount)}`
                    : ''
                }${
                  expenseSubMode === 'SHARED_BILL' && selectedPersonObj
                    ? ` • ${selectedPersonObj.name}`
                    : ''
                }`
              : `${modeLabel} • ${formatAccountChip(selectedAccount)} • ${amountInput.trim()} ${currency}${
                  selectedCategoryObj ? ` • ${selectedCategoryObj.labelEn}` : ''
                }${
                  mode === 'TRANSFER' && destinationAccount
                    ? ` → ${formatAccountChip(destinationAccount)}`
                    : ''
                }${
                  expenseSubMode === 'SHARED_BILL' && selectedPersonObj
                    ? ` • ${selectedPersonObj.name}`
                    : ''
                }`}
          </Text>
        </View>
      )}

      {disabledReason && (
        <Text testID="txn-disabled-reason" style={[styles.helperHint, { textAlign: align, writingDirection: writingDir }]}>
          {disabledReason}
        </Text>
      )}

      <View style={[styles.footerRow, { flexDirection: rowDir }]}>
        <Pressable
          testID="txn-save-btn"
          accessibilityRole="button"
          disabled={busy || disabledReason !== null}
          onPress={() => void handleSave()}
          style={[styles.saveBtn, (busy || disabledReason !== null) && styles.btnDisabled]}
        >
          <Text style={styles.saveBtnText}>
            {locale === 'ar' ? 'حفظ المعاملة' : 'Save Transaction'}
          </Text>
        </Pressable>
        <Pressable
          testID="txn-cancel-btn"
          accessibilityRole="button"
          onPress={onClose}
          style={styles.cancelBtn}
        >
          <Text style={styles.cancelBtnText}>{locale === 'ar' ? 'إلغاء' : 'Cancel'}</Text>
        </Pressable>
      </View>
    </View>
  );

  return (
    <ActionSheetModal
      visible={visible}
      title={locale === 'ar' ? 'تسجيل معاملة جديدة' : 'Record Transaction'}
      subtitle={
        locale === 'ar'
          ? 'قيد محاسبي مزدوج متوازن — الإلغاء لا يكتب شيئًا في الدفتر.'
          : 'Balanced double-entry posting — cancelling writes nothing.'
      }
      locale={locale}
      testID="txn-form-modal"
      footer={footerNode}
      onClose={onClose}
    >
      {/* Mode selector */}
      <View style={[styles.modeRow, { flexDirection: rowDir }]}>
        {(
          [
            ['EXPENSE', 'txn-mode-expense', locale === 'ar' ? 'مصروف' : 'Expense'],
            ['INCOME', 'txn-mode-income', locale === 'ar' ? 'دخل' : 'Income'],
            ['TRANSFER', 'txn-mode-transfer', locale === 'ar' ? 'تحويل' : 'Transfer'],
            ...(refundHold ? ([['HOLD', 'txn-mode-hold', locale === 'ar' ? 'حجز مؤقت' : 'Hold']] as const) : []),
          ] as const
        ).map(([m, tid, lbl]) => (
          <Pressable
            key={m}
            testID={tid}
            accessibilityRole="button"
            onPress={() => {
              setMode(m);
              setSelectedCategoryId(null);
              setBrowsingParentId(null);
              setErrorText(null);
            }}
            style={[styles.modeChip, mode === m && styles.modeChipActive]}
          >
            <Text style={[styles.modeChipText, mode === m && styles.modeChipTextActive]}>{lbl}</Text>
          </Pressable>
        ))}
      </View>

      {mode === 'EXPENSE' && (
        <View style={[styles.subModeRow, { flexDirection: rowDir }]}>
          {(
            [
              ['SIMPLE', 'txn-submode-simple', locale === 'ar' ? 'عادي' : 'Simple'],
              ['SPLIT', 'txn-submode-split', locale === 'ar' ? 'مقسّم' : 'Split'],
              ['MIXED', 'txn-submode-mixed', locale === 'ar' ? 'حسابين' : 'Mixed'],
              ...(peopleDebt ? ([['SHARED_BILL', 'txn-submode-shared', locale === 'ar' ? 'فاتورة مشتركة' : 'Shared']] as const) : []),
            ] as const
          ).map(([sm, tid, lbl]) => (
            <Pressable
              key={sm}
              testID={tid}
              accessibilityRole="button"
              onPress={() => setExpenseSubMode(sm)}
              style={[styles.subModeChip, expenseSubMode === sm && styles.subModeChipActive]}
            >
              <Text style={[styles.subModeText, expenseSubMode === sm && styles.subModeTextActive]}>
                {lbl}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      {errorText && (
        <View testID="txn-form-error" style={styles.errorBox}>
          <Text style={[styles.errorText, { textAlign: align, writingDirection: writingDir }]}>
            {errorText}
          </Text>
        </View>
      )}

      <LabeledField
        label={locale === 'ar' ? 'المبلغ *' : 'Amount *'}
        unit={currency}
        value={amountInput}
        onChangeText={setAmountInput}
        keyboardType="decimal-pad"
        placeholder={minorUnit === 0 ? '100' : minorUnit === 3 ? '0.000' : '0.00'}
        locale={locale}
        testID="txn-amount-input"
      />

      {/* Account Selector (disambiguated with Type & Currency, strictly keyed by account.id!) */}
      <View style={styles.block}>
        <Text style={[styles.fieldLabel, { textAlign: align }]}>
          {mode === 'INCOME'
            ? locale === 'ar'
              ? 'حساب الإيداع *'
              : 'Deposit Account *'
            : mode === 'TRANSFER'
              ? locale === 'ar'
                ? 'من حساب *'
                : 'From Account *'
              : locale === 'ar'
                ? 'الحساب *'
                : 'Account *'}
        </Text>
        <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
          {accounts.map((a) => {
            const active = a.id === accountId;
            return (
              <Pressable
                key={a.id}
                testID={`txn-account-${a.id}`}
                accessibilityRole="button"
                onPress={() => setAccountId(a.id)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {formatAccountChip(a)}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {selectedAccount && (
          <Text style={[styles.helperSmall, { textAlign: align }]}>
            {locale === 'ar' ? 'الرصيد الحالي: ' : 'Current balance: '}
            {formatMoneyDisplay(selectedAccount.nativeBalanceMinor, minorUnit, currency, locale)}
          </Text>
        )}
      </View>

      {/* Destination / Second Account */}
      {(mode === 'TRANSFER' || (mode === 'EXPENSE' && expenseSubMode === 'MIXED')) && (
        <View style={styles.block}>
          <Text style={[styles.fieldLabel, { textAlign: align }]}>
            {mode === 'TRANSFER'
              ? locale === 'ar'
                ? 'إلى حساب *'
                : 'To Account *'
              : locale === 'ar'
                ? 'الحساب الثاني للتمويل *'
                : 'Second Funding Account *'}
          </Text>
          <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
            {accounts
              .filter((a) => a.id !== accountId)
              .map((a) => {
                const active = a.id === secondAccountId;
                return (
                  <Pressable
                    key={a.id}
                    testID={`txn-second-account-${a.id}`}
                    accessibilityRole="button"
                    onPress={() => setSecondAccountId(a.id)}
                    style={[styles.chip, active && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {formatAccountChip(a)}
                    </Text>
                  </Pressable>
                );
              })}
          </View>
        </View>
      )}

      {isCrossCurrencyTransfer && destinationAccount && (
        <View style={styles.block}>
          <LabeledField
            label={
              locale === 'ar'
                ? `المبلغ المستلم بعملة ${destinationAccount.currencyCode} *`
                : `Received Amount in ${destinationAccount.currencyCode} *`
            }
            unit={destinationAccount.currencyCode}
            value={fxToAmountInput}
            onChangeText={setFxToAmountInput}
            keyboardType="decimal-pad"
            placeholder="0"
            helperText={
              locale === 'ar'
                ? `تحويل عملات (${currency} ← ${destinationAccount.currencyCode}) عبر قيد FX متوازن بدون دخل وهمي.`
                : `Cross-currency FX (${currency} → ${destinationAccount.currencyCode}) via balanced FX clearing.`
            }
            locale={locale}
            testID="txn-fx-to-amount-input"
          />
        </View>
      )}

      {mode === 'TRANSFER' && (
        <LabeledField
          label={locale === 'ar' ? 'رسوم التحويل (اختياري)' : 'Transfer Fee (optional)'}
          unit={currency}
          value={feeInput}
          onChangeText={setFeeInput}
          keyboardType="decimal-pad"
          placeholder="0"
          locale={locale}
          testID="txn-fee-input"
        />
      )}

      {mode === 'EXPENSE' && (expenseSubMode === 'SPLIT' || expenseSubMode === 'MIXED') && (
        <LabeledField
          label={
            expenseSubMode === 'MIXED'
              ? locale === 'ar'
                ? 'المبلغ المدفوع من الحساب الثاني'
                : 'Amount from Second Account'
              : locale === 'ar'
                ? 'مبلغ التصنيف الثاني'
                : 'Second Split Category Amount'
          }
          unit={currency}
          value={secondAmountInput}
          onChangeText={setSecondAmountInput}
          keyboardType="decimal-pad"
          placeholder="0"
          locale={locale}
          testID="txn-second-amount-input"
        />
      )}

      {mode === 'EXPENSE' && expenseSubMode === 'SHARED_BILL' && (
        <View style={styles.block}>
          <Text style={[styles.fieldLabel, { textAlign: align }]}>
            {locale === 'ar' ? 'الشخص المشارك في الفاتورة *' : 'Shared With Person *'}
          </Text>
          <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
            {people.map((p) => (
              <Pressable
                key={p.id}
                testID={`txn-shared-person-${p.id}`}
                onPress={() => setSharedPersonId(p.id)}
                style={[styles.chip, sharedPersonId === p.id && styles.chipActive]}
              >
                <Text style={[styles.chipText, sharedPersonId === p.id && styles.chipTextActive]}>
                  {p.name}
                </Text>
              </Pressable>
            ))}
          </View>
          <LabeledField
            label={locale === 'ar' ? 'نصيبك الشخصي (والباقي مستحق لك)' : 'Your Personal Share'}
            unit={currency}
            value={personalShareInput}
            onChangeText={setPersonalShareInput}
            keyboardType="decimal-pad"
            placeholder="0"
            locale={locale}
            testID="txn-personal-share-input"
          />
        </View>
      )}

      {/* Compact 2-Step Searchable Parent -> Subcategory Selector (Section 7) */}
      {(mode === 'EXPENSE' || mode === 'INCOME') && (
        <View style={styles.block}>
          <Text style={[styles.fieldLabel, { textAlign: align }]}>
            {locale === 'ar' ? 'التصنيف' : 'Category'}
          </Text>
          <Pressable
            testID="txn-category-picker-trigger"
            accessibilityRole="button"
            onPress={() => setCategoryPickerOpen((open) => !open)}
            style={[styles.pickerTrigger, { flexDirection: rowDir }]}
          >
            <Text style={[styles.pickerTriggerText, { textAlign: align, writingDirection: writingDir }]}>
              {selectedCategoryObj
                ? locale === 'ar'
                  ? selectedCategoryObj.labelAr
                  : selectedCategoryObj.labelEn
                : locale === 'ar'
                  ? 'اختر التصنيف الرئيسي والفرعي أو ابحث...'
                  : 'Choose parent & subcategory or search...'}
            </Text>
            <Text style={styles.pickerActionText}>
              {categoryPickerOpen
                ? locale === 'ar'
                  ? 'إغلاق'
                  : 'Close'
                : locale === 'ar'
                  ? 'اختيار'
                  : 'Select'}
            </Text>
          </Pressable>

          {/* Search box directly accessible & compact 2-step tree */}
          <LabeledField
            label={locale === 'ar' ? 'بحث مباشر في التصنيفات' : 'Search Categories'}
            value={categorySearch}
            onChangeText={(q) => {
              setCategorySearch(q);
              if (q.trim()) setCategoryPickerOpen(true);
            }}
            placeholder={locale === 'ar' ? 'ابحث مثلًا: إفطار، تاكسي، راتب...' : 'Search e.g. Breakfast, Taxi, Salary...'}
            locale={locale}
            testID="txn-category-search-input"
          />

          {(categoryPickerOpen || categorySearch.trim().length > 0) && (
            <View testID="txn-category-picker-panel" style={styles.pickerPanel}>
              {categorySearch.trim().length > 0 ? (
                searchedCategories.length === 0 ? (
                  <Text style={[styles.helperSmall, { textAlign: align }]}>
                    {locale === 'ar' ? 'لا يوجد تصنيف مطابق.' : 'No matching category.'}
                  </Text>
                ) : (
                  <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
                    {searchedCategories.slice(0, 16).map((c) => {
                      const active = c.id === selectedCategoryId;
                      return (
                        <Pressable
                          key={c.id}
                          testID={`txn-cat-${c.id}`}
                          accessibilityRole="button"
                          onPress={() => {
                            setSelectedCategoryId(c.id);
                            setCategoryPickerOpen(false);
                          }}
                          style={[styles.chip, active && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>
                            {locale === 'ar' ? c.labelAr : c.labelEn}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )
              ) : browsingParentId ? (
                <View style={styles.block}>
                  <Pressable
                    testID="txn-cat-back-parents"
                    onPress={() => setBrowsingParentId(null)}
                    style={styles.backLink}
                  >
                    <Text style={[styles.pickerActionText, { textAlign: align }]}>
                      {locale === 'ar' ? '← العودة للتصنيفات الرئيسية' : '← Back to parent categories'}
                    </Text>
                  </Pressable>
                  <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
                    {(() => {
                      const parentItem = categoryById.get(browsingParentId);
                      const kids = childrenByParent.get(browsingParentId) ?? [];
                      return (
                        <>
                          {parentItem && (
                            <Pressable
                              testID={`txn-cat-${parentItem.id}`}
                              onPress={() => {
                                setSelectedCategoryId(parentItem.id);
                                setCategoryPickerOpen(false);
                              }}
                              style={[
                                styles.chip,
                                selectedCategoryId === parentItem.id && styles.chipActive,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.chipText,
                                  selectedCategoryId === parentItem.id && styles.chipTextActive,
                                ]}
                              >
                                {locale === 'ar'
                                  ? `${parentItem.nameAr} (عام)`
                                  : `${parentItem.nameEn} (General)`}
                              </Text>
                            </Pressable>
                          )}
                          {kids.map((k) => {
                            const active = k.id === selectedCategoryId;
                            return (
                              <Pressable
                                key={k.id}
                                testID={`txn-cat-${k.id}`}
                                onPress={() => {
                                  setSelectedCategoryId(k.id);
                                  setCategoryPickerOpen(false);
                                }}
                                style={[styles.chip, active && styles.chipActive]}
                              >
                                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                                  {locale === 'ar' ? k.labelAr : k.labelEn}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </>
                      );
                    })()}
                  </View>
                </View>
              ) : (
                <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
                  {parentCategories.map((p) => {
                    const kids = childrenByParent.get(p.id) ?? [];
                    const active = selectedCategoryId === p.id;
                    return (
                      <Pressable
                        key={p.id}
                        testID={`txn-cat-parent-${p.id}`}
                        onPress={() => {
                          if (kids.length > 0) {
                            setBrowsingParentId(p.id);
                          } else {
                            setSelectedCategoryId(p.id);
                            setCategoryPickerOpen(false);
                          }
                        }}
                        style={[styles.chip, active && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {locale === 'ar' ? p.nameAr : p.nameEn}
                          {kids.length > 0 ? ` (${kids.length})` : ''}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>
          )}

          {mode === 'EXPENSE' && expenseSubMode === 'SPLIT' && (
            <View style={styles.block}>
              <Text style={[styles.fieldLabel, { textAlign: align }]}>
                {locale === 'ar' ? 'التصنيف الثاني للقسمة' : 'Second Split Category'}
              </Text>
              <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
                {enrichedCategories.slice(0, 10).map((c) => (
                  <Pressable
                    key={`s2-${c.id}`}
                    onPress={() => setSecondCategoryId(c.id)}
                    style={[styles.chip, secondCategoryId === c.id && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, secondCategoryId === c.id && styles.chipTextActive]}>
                      {locale === 'ar' ? c.labelAr : c.labelEn}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}
        </View>
      )}

      {/* Compact Searchable Multi-Tag Selector (Section 7 — never dumps all tags inline) */}
      {mode !== 'HOLD' && tags.length > 0 && (
        <View style={styles.block}>
          <View style={[styles.tagHeaderRow, { flexDirection: rowDir }]}>
            <Text style={[styles.fieldLabel, { textAlign: align }]}>
              {locale === 'ar'
                ? `الوسوم (${selectedTagIds.length})`
                : `Tags (${selectedTagIds.length})`}
            </Text>
            <Pressable
              testID="txn-tag-picker-trigger"
              accessibilityRole="button"
              onPress={() => setTagPickerOpen((v) => !v)}
              style={styles.tagToggleBtn}
            >
              <Text style={styles.pickerActionText}>
                {tagPickerOpen
                  ? locale === 'ar'
                    ? 'إخفاء الوسوم'
                    : 'Hide Tags'
                  : locale === 'ar'
                    ? '+ اختيار وسوم'
                    : '+ Pick Tags'}
              </Text>
            </Pressable>
          </View>

          {selectedTagIds.length > 0 && (
            <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
              {selectedTagIds.map((tid) => {
                const t = tags.find((x) => x.id === tid);
                if (!t) return null;
                return (
                  <Pressable
                    key={t.id}
                    testID={`txn-selected-tag-${t.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={
                      locale === 'ar' ? `إزالة الوسم ${t.nameAr}` : `Remove tag ${t.nameEn}`
                    }
                    onPress={() => toggleTag(t.id)}
                    style={[styles.chip, styles.chipActive]}
                  >
                    <Text style={[styles.chipText, styles.chipTextActive]}>
                      #{locale === 'ar' ? t.nameAr : t.nameEn} ×
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}

          {tagPickerOpen && (
            <View style={styles.pickerPanel}>
              <LabeledField
                label={locale === 'ar' ? 'بحث في الوسوم' : 'Search Tags'}
                value={tagSearch}
                onChangeText={setTagSearch}
                placeholder={locale === 'ar' ? 'ابحث عن وسم...' : 'Search tags...'}
                locale={locale}
                testID="txn-tag-search-input"
              />
              <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
                {searchedTags.slice(0, 12).map((t) => {
                  const active = selectedTagIds.includes(t.id);
                  return (
                    <Pressable
                      key={t.id}
                      testID={`txn-tag-${t.id}`}
                      onPress={() => toggleTag(t.id)}
                      style={[styles.chip, active && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        #{locale === 'ar' ? t.nameAr : t.nameEn}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}
        </View>
      )}

      {/* Visual Date Picker (Section 8) */}
      <DatePickerField
        label={locale === 'ar' ? 'التاريخ' : 'Date'}
        value={localDate}
        onChange={setLocalDate}
        locale={locale}
        weekStartsOn={weekStartsOn}
        testID="txn-date-input"
      />

      <LabeledField
        label={locale === 'ar' ? 'الملاحظة / الوصف' : 'Note / Description'}
        value={note}
        onChangeText={setNote}
        placeholder={locale === 'ar' ? 'مثال: وجبة قبل الوردية' : 'e.g. Meal before shift'}
        locale={locale}
        testID="txn-note-input"
      />
    </ActionSheetModal>
  );
}

const styles = StyleSheet.create({
  modeRow: { gap: SPACING.xs },
  modeChip: {
    flex: 1,
    minHeight: 40,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
  },
  modeChipActive: {
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderColor: LIGHT_PALETTE.financePrimary,
  },
  modeChipText: { fontSize: TYPOGRAPHY.captionSize, fontWeight: '600', color: LIGHT_PALETTE.textSecondary },
  modeChipTextActive: { color: LIGHT_PALETTE.onAccent },
  subModeRow: { gap: SPACING.xs, flexWrap: 'wrap' },
  subModeChip: {
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
  },
  subModeChipActive: {
    borderColor: LIGHT_PALETTE.workAccent,
    backgroundColor: LIGHT_PALETTE.workSoft,
  },
  subModeText: { fontSize: 12, fontWeight: '600', color: LIGHT_PALETTE.textSecondary },
  subModeTextActive: { color: LIGHT_PALETTE.workAccent },
  errorBox: {
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.negative,
    backgroundColor: '#FDF2F2',
  },
  errorText: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.negative, fontWeight: '600' },
  block: { gap: 6 },
  fieldLabel: { fontSize: TYPOGRAPHY.captionSize, fontWeight: '600', color: LIGHT_PALETTE.textPrimary },
  helperSmall: { fontSize: 12, color: LIGHT_PALETTE.textSecondary },
  pickerTrigger: {
    minHeight: TOUCH_TARGET_MIN_DP,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  pickerTriggerText: { flex: 1, fontSize: TYPOGRAPHY.bodySize, color: LIGHT_PALETTE.textPrimary, fontWeight: '500' },
  pickerActionText: { fontSize: 12, fontWeight: '700', color: LIGHT_PALETTE.financePrimary },
  pickerPanel: {
    padding: SPACING.sm,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
    gap: SPACING.xs,
  },
  backLink: { paddingVertical: 4 },
  tagHeaderRow: { alignItems: 'center', justifyContent: 'space-between' },
  tagToggleBtn: {
    minHeight: 34,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.financeSoft,
    justifyContent: 'center',
  },
  chipWrap: { flexWrap: 'wrap', gap: SPACING.xs },
  chip: {
    minHeight: 36,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    justifyContent: 'center',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.surface,
  },
  chipActive: {
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderColor: LIGHT_PALETTE.financePrimary,
  },
  chipText: { fontSize: TYPOGRAPHY.captionSize, fontWeight: '600', color: LIGHT_PALETTE.textPrimary },
  chipTextActive: { color: LIGHT_PALETTE.onAccent },
  footerBlock: { gap: SPACING.xs },
  summaryStrip: {
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.financeSoft,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.financePrimary,
  },
  summaryText: { fontSize: 12, fontWeight: '600', color: LIGHT_PALETTE.financePrimary },
  helperHint: { fontSize: 12, color: '#B45309', fontWeight: '600' },
  footerRow: { gap: SPACING.sm },
  saveBtn: {
    flex: 2,
    minHeight: TOUCH_TARGET_MIN_DP,
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.financePrimary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cancelBtn: {
    flex: 1,
    minHeight: TOUCH_TARGET_MIN_DP,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    justifyContent: 'center',
    alignItems: 'center',
  },
  btnDisabled: { opacity: 0.45 },
  saveBtnText: { color: LIGHT_PALETTE.onAccent, fontSize: TYPOGRAPHY.bodySize, fontWeight: '700' },
  cancelBtnText: { color: LIGHT_PALETTE.textPrimary, fontSize: TYPOGRAPHY.bodySize, fontWeight: '600' },
});
