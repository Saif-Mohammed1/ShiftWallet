import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { parseMajorToMinor, subtractMinor, type MinorUnits } from '../../domain/money/money';
import { rowDirectionForLocale, textAlignForLocale, writingDirectionForLocale } from '../../i18n/direction';
import { getTodayLocalDate, type AppLocale } from '../../i18n/formatDate';
import { formatMoneyDisplay } from '../../i18n/formatMoney';
import type { AccountRecord, LedgerService } from '../../services/ledgerService';
import type { PeopleDebtService, PersonRecord } from '../../services/peopleDebtService';
import type { RefundHoldService } from '../../services/refundHoldService';
import { ActionSheetModal } from '../../ui/components/ActionSheetModal';
import { LabeledField } from '../../ui/components/LabeledField';
import { safeDiagnosticCode, toUserErrorSentence } from '../../ui/errors/errorSentence';
import { useActionLock } from '../../ui/hooks/useActionLock';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';
import type { CategoryItem, TagItem } from './CategoryTagManagerModal';

export type TransactionFormMode = 'EXPENSE' | 'INCOME' | 'TRANSFER' | 'HOLD';
export type ExpenseSubMode = 'SIMPLE' | 'SPLIT' | 'MIXED' | 'SHARED_BILL';

export interface AccountWithBalance extends AccountRecord {
  readonly nativeBalanceMinor: MinorUnits;
}

export interface TransactionFormModalProps {
  readonly visible: boolean;
  readonly initialMode?: TransactionFormMode;
  readonly onClose: () => void;
  readonly onSaved: (info: { readonly localDate: string; readonly mode: TransactionFormMode }) => void;
  readonly ledger: LedgerService;
  readonly peopleDebt?: PeopleDebtService;
  readonly refundHold?: RefundHoldService;
  readonly bookId: string;
  readonly accounts: readonly AccountWithBalance[];
  readonly categories: readonly CategoryItem[];
  readonly tags: readonly TagItem[];
  readonly people: readonly PersonRecord[];
  readonly locale: AppLocale;
  readonly defaultDate?: string;
}

export function TransactionFormModal({
  visible,
  initialMode = 'EXPENSE',
  onClose,
  onSaved,
  ledger,
  peopleDebt,
  refundHold,
  bookId,
  accounts,
  categories,
  tags,
  people,
  locale,
  defaultDate,
}: TransactionFormModalProps): React.JSX.Element {
  const [mode, setMode] = useState<TransactionFormMode>(initialMode);
  const [expenseSubMode, setExpenseSubMode] = useState<ExpenseSubMode>('SIMPLE');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [secondAccountId, setSecondAccountId] = useState<string | null>(null);
  const [amountInput, setAmountInput] = useState('');
  const [secondAmountInput, setSecondAmountInput] = useState('');
  const [fxToAmountInput, setFxToAmountInput] = useState('');
  const [fxFromToBookInput, setFxFromToBookInput] = useState('1');
  const [fxToToBookInput, setFxToToBookInput] = useState('1');
  const [feeInput, setFeeInput] = useState('');
  const [localDate, setLocalDate] = useState(defaultDate ?? getTodayLocalDate());
  const [note, setNote] = useState('');
  const [categorySearch, setCategorySearch] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [secondCategoryId, setSecondCategoryId] = useState<string | null>(null);
  const [selectedTagIds, setSelectedTagIds] = useState<readonly string[]>([]);
  const [sharedPersonId, setSharedPersonId] = useState<string | null>(null);
  const [personalShareInput, setPersonalShareInput] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const { busy, runExclusive } = useActionLock();

  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);
  const writingDir = writingDirectionForLocale(locale);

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
      setCategorySearch('');
      setSelectedCategoryId(null);
      setSecondCategoryId(null);
      setSelectedTagIds([]);
      setPersonalShareInput('');
      setErrorText(null);
      setAccountId((prev) => (prev && accounts.some((a) => a.id === prev) ? prev : (accounts[0]?.id ?? null)));
      setSecondAccountId(accounts[1]?.id ?? null);
      setSharedPersonId(people[0]?.id ?? null);
    }
  }, [visible, initialMode, accounts, people, defaultDate]);

  const catKind: 'EXPENSE' | 'INCOME' = mode === 'INCOME' ? 'INCOME' : 'EXPENSE';
  const relevantCategories = useMemo(() => {
    const q = categorySearch.trim().toLowerCase();
    const ofKind = categories.filter((c) => c.kind === catKind);
    const parentById = new Map(ofKind.filter((c) => c.parentId === null).map((c) => [c.id, c]));
    return ofKind
      .map((c) => {
        const parent = c.parentId ? parentById.get(c.parentId) : null;
        const labelAr = parent ? `${parent.nameAr} / ${c.nameAr}` : c.nameAr;
        const labelEn = parent ? `${parent.nameEn} / ${c.nameEn}` : c.nameEn;
        return { ...c, labelAr, labelEn };
      })
      .filter((c) => {
        if (!q) return true;
        return (
          c.labelAr.toLowerCase().includes(q) ||
          c.labelEn.toLowerCase().includes(q)
        );
      });
  }, [catKind, categories, categorySearch]);

  const toggleTag = (tagId: string) => {
    setSelectedTagIds((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId],
    );
  };

  const selectedAccount = accounts.find((a) => a.id === accountId) ?? null;
  const destinationAccount = accounts.find((a) => a.id === secondAccountId) ?? null;
  const currency = selectedAccount?.currencyCode ?? 'EGP';
  const isCrossCurrencyTransfer =
    mode === 'TRANSFER' &&
    selectedAccount !== null &&
    destinationAccount !== null &&
    selectedAccount.currencyCode !== destinationAccount.currencyCode;

  const disabledReason = useMemo(() => {
    if (accounts.length === 0) {
      return locale === 'ar'
        ? 'أنشئ حسابًا ماليًا أولًا قبل تسجيل أي معاملة.'
        : 'Create a financial account first before recording a transaction.';
    }
    if (!accountId) {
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
            ? 'أدخل التاريخ بصيغة YYYY-MM-DD (مثال: 2026-12-05).'
            : 'Enter date as YYYY-MM-DD (e.g. 2026-12-05).',
        );
        return;
      }
      try {
        const cleanDate = localDate.trim();
        const totalMinor = parseMajorToMinor(amountInput.trim(), 2);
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
          const feeMinor = feeInput.trim() && feeInput.trim() !== '0'
            ? parseMajorToMinor(feeInput.trim(), 2)
            : 0;
          if (isCrossCurrencyTransfer) {
            const toMinor = parseMajorToMinor(fxToAmountInput.trim(), 2);
            // Auto-derive implied FX rate when user leaves default '1' and one side is EGP
            let fromToBook = fxFromToBookInput.trim() || '1';
            let toToBook = fxToToBookInput.trim() || '1';
            if (fromToBook === '1' && toToBook === '1' && totalMinor > 0 && toMinor > 0) {
              if (destinationAccount.currencyCode === 'EGP') {
                fromToBook = (toMinor / totalMinor).toFixed(6);
                toToBook = '1';
              } else if (currency === 'EGP') {
                fromToBook = '1';
                toToBook = (totalMinor / toMinor).toFixed(6);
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
              note: cleanNote || (locale === 'ar' ? 'تحويل بين الحسابات' : 'Account transfer'),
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
          // EXPENSE
          if (expenseSubMode === 'SHARED_BILL' && peopleDebt && sharedPersonId) {
            const personalMinor = parseMajorToMinor(personalShareInput.trim(), 2);
            const owedMinor = subtractMinor(totalMinor, personalMinor);
            await peopleDebt.postSharedBill({
              bookId,
              fundingAccountId: accountId,
              personId: sharedPersonId,
              currencyCode: currency,
              totalPaidMinor: totalMinor,
              personalExpenseMinor: personalMinor,
              owedByPersonMinor: owedMinor,
              categoryId: selectedCategoryId,
              localDate: cleanDate,
              note: cleanNote || (locale === 'ar' ? 'فاتورة مشتركة' : 'Shared bill'),
            });
          } else if (expenseSubMode === 'MIXED' && secondAccountId && secondAccountId !== accountId) {
            const part2Minor = parseMajorToMinor(secondAmountInput.trim(), 2);
            const part1Minor = subtractMinor(totalMinor, part2Minor);
            await ledger.postExpense({
              bookId,
              currencyCode: currency,
              totalAmountMinor: totalMinor,
              fundingSources: [
                { accountId, amountMinor: part1Minor },
                { accountId: secondAccountId, amountMinor: part2Minor },
              ],
              categoryId: selectedCategoryId,
              localDate: cleanDate,
              tagIds: selectedTagIds.length > 0 ? selectedTagIds : undefined,
              note: cleanNote || (locale === 'ar' ? 'مصروف بتمويل مختلط' : 'Mixed-funding expense'),
            });
          } else if (expenseSubMode === 'SPLIT' && selectedCategoryId && secondCategoryId) {
            const part2Minor = parseMajorToMinor(secondAmountInput.trim(), 2);
            const part1Minor = subtractMinor(totalMinor, part2Minor);
            await ledger.postExpense({
              bookId,
              currencyCode: currency,
              totalAmountMinor: totalMinor,
              fundingSources: [{ accountId, amountMinor: totalMinor }],
              splits: [
                { categoryId: selectedCategoryId, amountMinor: part1Minor },
                { categoryId: secondCategoryId, amountMinor: part2Minor },
              ],
              localDate: cleanDate,
              tagIds: selectedTagIds.length > 0 ? selectedTagIds : undefined,
              note: cleanNote || (locale === 'ar' ? 'مصروف مقسّم' : 'Split expense'),
            });
          } else {
            await ledger.postExpense({
              bookId,
              currencyCode: currency,
              totalAmountMinor: totalMinor,
              fundingSources: [{ accountId, amountMinor: totalMinor }],
              categoryId: selectedCategoryId,
              localDate: cleanDate,
              tagIds: selectedTagIds.length > 0 ? selectedTagIds : undefined,
              note: cleanNote || (locale === 'ar' ? 'مصروف' : 'Expense'),
            });
          }
        }

        onSaved({ localDate: cleanDate, mode });
        onClose();
      } catch (err) {
        setErrorText(`${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`);
      }
    });

  return (
    <ActionSheetModal
      visible={visible}
      title={locale === 'ar' ? 'إضافة معاملة جديدة' : 'New Transaction'}
      subtitle={
        locale === 'ar'
          ? 'تسجيل قيد محاسبي متوازن — الإلغاء لا يكتب أي بيانات.'
          : 'Posts a balanced journal entry — cancelling writes zero data.'
      }
      locale={locale}
      testID="txn-form-modal"
      onClose={onClose}
    >
      {/* Mode selector */}
      <View style={[styles.modeRow, { flexDirection: rowDir }]}>
        {(
          [
            ['EXPENSE', 'txn-mode-expense', locale === 'ar' ? 'مصروف' : 'Expense'],
            ['INCOME', 'txn-mode-income', locale === 'ar' ? 'دخل' : 'Income'],
            ['TRANSFER', 'txn-mode-transfer', locale === 'ar' ? 'تحويل' : 'Transfer'],
            ...(refundHold
              ? ([['HOLD', 'txn-mode-hold', locale === 'ar' ? 'حجز مؤقت' : 'Hold']] as const)
              : []),
          ] as const
        ).map(([m, tid, lbl]) => (
          <Pressable
            key={m}
            testID={tid}
            accessibilityRole="button"
            onPress={() => {
              setMode(m);
              setSelectedCategoryId(null);
            }}
            style={[styles.modeBtn, mode === m && styles.modeBtnActive]}
          >
            <Text style={[styles.modeText, mode === m && styles.modeTextActive]}>{lbl}</Text>
          </Pressable>
        ))}
      </View>

      {mode === 'EXPENSE' && (
        <View style={[styles.subModeRow, { flexDirection: rowDir }]}>
          {(
            [
              ['SIMPLE', 'txn-expmode-simple', locale === 'ar' ? 'عادي' : 'Simple'],
              ['SPLIT', 'txn-expmode-split', locale === 'ar' ? 'مقسّم' : 'Split'],
              ['MIXED', 'txn-expmode-mixed', locale === 'ar' ? 'حسابين' : '2 Accounts'],
              ...(peopleDebt
                ? ([['SHARED_BILL', 'txn-expmode-shared', locale === 'ar' ? 'فاتورة مشتركة' : 'Shared Bill']] as const)
                : []),
            ] as const
          ).map(([sm, tid, lbl]) => (
            <Pressable
              key={sm}
              testID={tid}
              onPress={() => setExpenseSubMode(sm)}
              style={[styles.chip, expenseSubMode === sm && styles.chipActive]}
            >
              <Text style={[styles.chipText, expenseSubMode === sm && styles.chipTextActive]}>
                {lbl}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      {errorText && (
        <View testID="txn-form-error" style={styles.errorBanner}>
          <Text style={[styles.errorBannerText, { textAlign: align, writingDirection: writingDir }]}>
            {errorText}
          </Text>
        </View>
      )}

      {/* Account Selector */}
      <View style={styles.block}>
        <Text style={[styles.fieldLabel, { textAlign: align, writingDirection: writingDir }]}>
          {mode === 'INCOME'
            ? locale === 'ar'
              ? 'حساب الاستلام *'
              : 'Destination Account *'
            : mode === 'TRANSFER'
              ? locale === 'ar'
                ? 'من حساب (المصدر) *'
                : 'From Account *'
              : locale === 'ar'
                ? 'الحساب *'
                : 'Account *'}
        </Text>
        <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
          {accounts.map((acc) => {
            const active = acc.id === accountId;
            return (
              <Pressable
                key={acc.id}
                testID={`txn-account-${acc.nameEn}`}
                onPress={() => setAccountId(acc.id)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {locale === 'ar' ? acc.nameAr : acc.nameEn} •{' '}
                  {formatMoneyDisplay(acc.nativeBalanceMinor, 2, acc.currencyCode, locale)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Destination / Second Account for TRANSFER or MIXED */}
      {(mode === 'TRANSFER' || (mode === 'EXPENSE' && expenseSubMode === 'MIXED')) && (
        <View style={styles.block}>
          <Text style={[styles.fieldLabel, { textAlign: align, writingDirection: writingDir }]}>
            {mode === 'TRANSFER'
              ? locale === 'ar'
                ? 'إلى حساب (الوجهة) *'
                : 'To Account *'
              : locale === 'ar'
                ? 'الحساب الثاني للتمويل *'
                : 'Second Funding Account *'}
          </Text>
          <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
            {accounts
              .filter((a) => a.id !== accountId)
              .map((acc) => {
                const active = acc.id === secondAccountId;
                return (
                  <Pressable
                    key={acc.id}
                    testID={`txn-to-account-${acc.nameEn}`}
                    onPress={() => setSecondAccountId(acc.id)}
                    style={[styles.chip, active && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {locale === 'ar' ? acc.nameAr : acc.nameEn}
                    </Text>
                  </Pressable>
                );
              })}
          </View>
        </View>
      )}

      <LabeledField
        label={locale === 'ar' ? 'المبلغ الإجمالي' : 'Total Amount'}
        required
        unit={currency}
        value={amountInput}
        onChangeText={setAmountInput}
        keyboardType="decimal-pad"
        placeholder={locale === 'ar' ? 'مثال: 120' : 'e.g. 120'}
        locale={locale}
        testID="txn-amount-input"
      />

      {mode === 'TRANSFER' && isCrossCurrencyTransfer && destinationAccount && (
        <View testID="txn-fx-exchange-box" style={styles.block}>
          <LabeledField
            label={
              locale === 'ar'
                ? `المبلغ المستلم بعملة الوجهة (${destinationAccount.currencyCode})`
                : `Received Amount (${destinationAccount.currencyCode})`
            }
            required
            unit={destinationAccount.currencyCode}
            value={fxToAmountInput}
            onChangeText={setFxToAmountInput}
            keyboardType="decimal-pad"
            placeholder="5000"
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

      {/* Category & Subcategory Searchable Picker */}
      {(mode === 'EXPENSE' || mode === 'INCOME') && (
        <View style={styles.block}>
          <LabeledField
            label={locale === 'ar' ? 'التصنيف (ابحث أو اختر)' : 'Category (search or pick)'}
            value={categorySearch}
            onChangeText={setCategorySearch}
            placeholder={locale === 'ar' ? 'ابحث مثلًا: فطار، مواصلات، راتب...' : 'Search e.g. Breakfast, Taxi, Salary...'}
            locale={locale}
            testID="txn-category-search-input"
          />
          <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
            {relevantCategories.slice(0, 24).map((c) => {
              const active = c.id === selectedCategoryId;
              return (
                <Pressable
                  key={c.id}
                  testID={`txn-cat-${c.id}`}
                  onPress={() => setSelectedCategoryId(active ? null : c.id)}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {locale === 'ar' ? c.labelAr : c.labelEn}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {mode === 'EXPENSE' && expenseSubMode === 'SPLIT' && (
            <>
              <Text style={[styles.fieldLabel, { textAlign: align }]}>
                {locale === 'ar' ? 'التصنيف الثاني للقسمة' : 'Second Split Category'}
              </Text>
              <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
                {relevantCategories.slice(0, 12).map((c) => (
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
            </>
          )}
        </View>
      )}

      {/* Multi-Tag Picker */}
      {mode !== 'HOLD' && tags.length > 0 && (
        <View style={styles.block}>
          <Text style={[styles.fieldLabel, { textAlign: align }]}>
            {locale === 'ar' ? 'الوسوم (اختياري — متعدد)' : 'Tags (optional — multi-select)'}
          </Text>
          <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
            {tags.map((t) => {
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

      <LabeledField
        label={locale === 'ar' ? 'التاريخ' : 'Date'}
        value={localDate}
        onChangeText={setLocalDate}
        placeholder="YYYY-MM-DD"
        helperText={locale === 'ar' ? 'الصيغة: سنة-شهر-يوم (مثال: 2026-12-05)' : 'Format: YYYY-MM-DD'}
        locale={locale}
        testID="txn-date-input"
      />

      <LabeledField
        label={locale === 'ar' ? 'الملاحظة / الوصف' : 'Note / Description'}
        value={note}
        onChangeText={setNote}
        placeholder={locale === 'ar' ? 'مثال: إفطار قبل الوردية' : 'e.g. Breakfast before shift'}
        locale={locale}
        testID="txn-note-input"
      />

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
    </ActionSheetModal>
  );
}

const styles = StyleSheet.create({
  modeRow: { gap: SPACING.xs },
  modeBtn: {
    flex: 1,
    minHeight: 40,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
  },
  modeBtnActive: {
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderColor: LIGHT_PALETTE.financePrimary,
  },
  modeText: { fontSize: TYPOGRAPHY.captionSize, fontWeight: '600', color: LIGHT_PALETTE.textSecondary },
  modeTextActive: { color: LIGHT_PALETTE.onAccent },
  subModeRow: { gap: SPACING.xs, flexWrap: 'wrap' },
  block: { gap: SPACING.xs },
  fieldLabel: { fontSize: TYPOGRAPHY.captionSize, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  chipWrap: { flexWrap: 'wrap', gap: 6 },
  chip: {
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
  },
  chipActive: {
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderColor: LIGHT_PALETTE.financePrimary,
  },
  chipText: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.textPrimary },
  chipTextActive: { color: LIGHT_PALETTE.onAccent, fontWeight: '600' },
  errorBanner: {
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
    backgroundColor: '#FDF2F2',
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.negative,
  },
  errorBannerText: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.negative, fontWeight: '600' },
  helperHint: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.warning },
  footerRow: { gap: SPACING.sm, marginTop: SPACING.xs },
  saveBtn: {
    flex: 2,
    minHeight: TOUCH_TARGET_MIN_DP,
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.financePrimary,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.md,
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
    paddingHorizontal: SPACING.md,
  },
  btnDisabled: { opacity: 0.45 },
  saveBtnText: { color: LIGHT_PALETTE.onAccent, fontSize: TYPOGRAPHY.bodySize, fontWeight: '700' },
  cancelBtnText: { color: LIGHT_PALETTE.textPrimary, fontSize: TYPOGRAPHY.bodySize, fontWeight: '600' },
});
