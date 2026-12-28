import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { parseMajorToMinor } from '../../domain/money/money';
import { arabicAlign } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import { formatMoneyDisplay } from '../../i18n/formatMoney';
import type { BudgetService, BudgetStatus } from '../../services/budgetService';
import type { AccountRecord, BookBalancesSummary, LedgerService } from '../../services/ledgerService';
import type { PeopleDebtService, PersonRecord, PersonStatement } from '../../services/peopleDebtService';
import type { GameyaService } from '../../services/phase4/gameyaService';
import type { ObligationsAndGoalsService } from '../../services/phase4/obligationsAndGoalsService';
import type { ScheduleService } from '../../services/phase4/scheduleService';
import type { WorkExpenseService } from '../../services/phase4/workExpenseService';
import type { ReconciliationService, ReconciliationSessionRecord } from '../../services/reconciliationService';
import type { WorkCoreService } from '../../services/work/workCoreService';
import { safeDiagnosticCode, toUserErrorSentence } from '../../ui/errors/errorSentence';
import { useActionLock } from '../../ui/hooks/useActionLock';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';
import { ObligationsSection } from './ObligationsSection';

export interface FinanceScreenRouteProps {
  readonly ledger: LedgerService;
  readonly peopleDebt?: PeopleDebtService;
  readonly reconciliation?: ReconciliationService;
  readonly budgets?: BudgetService;
  readonly schedules?: ScheduleService;
  readonly gameya?: GameyaService;
  readonly obligationsGoals?: ObligationsAndGoalsService;
  readonly workExpenses?: WorkExpenseService;
  readonly workCore?: WorkCoreService;
  readonly bookId: string;
  readonly locale?: AppLocale;
  readonly revision?: number;
  readonly onDataChanged?: () => void;
}

type FinanceSection = 'ledger' | 'people' | 'budgets' | 'obligations';

/**
 * Real Finance screen wired directly to `LedgerService`, `PeopleDebtService`,
 * `ReconciliationService`, `BudgetService`, and Phase 4 Obligations services over SQLite.
 *
 * Uses synchronous `useActionLock()` mutex so rapid double-taps can never post
 * duplicate transactions (Mandate #2).
 */
export function FinanceScreenRoute({
  ledger,
  peopleDebt,
  reconciliation,
  budgets,
  schedules,
  gameya,
  obligationsGoals,
  workExpenses,
  workCore,
  bookId,
  locale = 'ar',
  revision = 0,
  onDataChanged,
}: FinanceScreenRouteProps): React.JSX.Element {
  const [section, setSection] = useState<FinanceSection>('ledger');
  const [accounts, setAccounts] = useState<readonly AccountRecord[]>([]);
  const [summary, setSummary] = useState<BookBalancesSummary | null>(null);
  const [accountName, setAccountName] = useState('');
  const [openingInput, setOpeningInput] = useState('');
  const [expenseInput, setExpenseInput] = useState('');
  const [expenseNote, setExpenseNote] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [recentTxns, setRecentTxns] = useState<
    readonly { readonly id: string; readonly kind: string; readonly totalAmountMinor: number; readonly note: string | null }[]
  >([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);

  // People & IOUs state
  const [people, setPeople] = useState<readonly PersonRecord[]>([]);
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [personStatement, setPersonStatement] = useState<PersonStatement | null>(null);
  const [personNameInput, setPersonNameInput] = useState('');
  const [debtAmountInput, setDebtAmountInput] = useState('');
  const [offsetConsent, setOffsetConsent] = useState(false);

  // Budgets & Reconciliation state
  const [budgetList, setBudgetList] = useState<readonly BudgetStatus[]>([]);
  const [budgetNameInput, setBudgetNameInput] = useState('');
  const [budgetLimitInput, setBudgetLimitInput] = useState('');
  const [reconActualInput, setReconActualInput] = useState('');
  const [activeRecon, setActiveRecon] = useState<ReconciliationSessionRecord | null>(null);

  const [feedback, setFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);
  const { busy, runExclusive } = useActionLock();

  const align = locale === 'ar' ? arabicAlign(true) : 'left';

  const loadState = useCallback(async () => {
    const [activeAccounts, bookSummary, txns] = await Promise.all([
      ledger.listActiveAccounts(bookId),
      ledger.getBookBalancesSummary(bookId),
      ledger.searchTransactions(bookId, { query: searchQuery, limit: 15 }),
    ]);
    setAccounts(activeAccounts);
    setSummary(bookSummary);
    setRecentTxns(txns);
    setSelectedAccountId((prev) => {
      if (prev && activeAccounts.some((a) => a.id === prev)) return prev;
      return activeAccounts[0]?.id ?? null;
    });

    if (peopleDebt) {
      const pList = await peopleDebt.listPeople(bookId);
      setPeople(pList);
      const nextPersonId =
        selectedPersonId && pList.some((p) => p.id === selectedPersonId)
          ? selectedPersonId
          : (pList[0]?.id ?? null);
      setSelectedPersonId(nextPersonId);
      if (nextPersonId) {
        setPersonStatement(await peopleDebt.getPersonStatement(bookId, nextPersonId, bookSummary.bookCurrency));
      } else {
        setPersonStatement(null);
      }
    }

    if (budgets) {
      setBudgetList(await budgets.listBudgetStatuses(bookId));
    }
  }, [bookId, budgets, ledger, peopleDebt, searchQuery, selectedPersonId]);

  useEffect(() => {
    void loadState();
  }, [loadState, revision]);

  const reportError = useCallback(
    (err: unknown) => {
      setFeedback({
        ok: false,
        text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
      });
    },
    [locale],
  );

  const handleCreateAccount = useCallback(
    () =>
      runExclusive(async () => {
        setFeedback(null);
        try {
          const name = accountName.trim();
          if (!name) {
            setFeedback({
              ok: false,
              text: locale === 'ar' ? 'أدخل اسم الحساب أولًا.' : 'Enter an account name first.',
            });
            return;
          }
          const created = await ledger.createAccount({
            bookId,
            accountClass: 'ASSET',
            subType: 'CASH',
            liquidityClass: 'LIQUID',
            currencyCode: 'EGP',
            nameEn: name,
            nameAr: name,
          });
          const openingTrimmed = openingInput.trim();
          if (openingTrimmed !== '' && openingTrimmed !== '0') {
            const openingMinor = parseMajorToMinor(openingTrimmed, 2);
            await ledger.postOpeningBalance({
              bookId,
              accountId: created.id,
              amountMinor: openingMinor,
              localDate: new Date().toISOString().slice(0, 10),
            });
          }
          setAccountName('');
          setOpeningInput('');
          setSelectedAccountId(created.id);
          await loadState();
          onDataChanged?.();
          setFeedback({
            ok: true,
            text: locale === 'ar' ? 'تم إنشاء الحساب بنجاح.' : 'Account created.',
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [accountName, bookId, ledger, loadState, locale, onDataChanged, openingInput, reportError, runExclusive],
  );

  const handlePostExpense = useCallback(
    () =>
      runExclusive(async () => {
        setFeedback(null);
        try {
          if (!selectedAccountId) {
            setFeedback({
              ok: false,
              text: locale === 'ar' ? 'أنشئ حسابًا أو اختره أولًا.' : 'Select or create an account first.',
            });
            return;
          }
          const amountMinor = parseMajorToMinor(expenseInput, 2);
          await ledger.postExpense({
            bookId,
            currencyCode: 'EGP',
            totalAmountMinor: amountMinor,
            fundingSources: [{ accountId: selectedAccountId, amountMinor }],
            localDate: new Date().toISOString().slice(0, 10),
            note: expenseNote.trim() || 'Expense',
          });
          setExpenseInput('');
          setExpenseNote('');
          await loadState();
          onDataChanged?.();
          setFeedback({
            ok: true,
            text: locale === 'ar' ? 'تم تسجيل المصروف بقيد متوازن.' : 'Balanced expense posted.',
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookId, expenseInput, expenseNote, ledger, loadState, locale, onDataChanged, reportError, runExclusive, selectedAccountId],
  );

  const handleReverseLatest = useCallback(
    () =>
      runExclusive(async () => {
        setFeedback(null);
        const latest = recentTxns[0];
        if (!latest) return;
        try {
          await ledger.reverseTransaction(bookId, latest.id, 'User undo/reversal');
          await loadState();
          onDataChanged?.();
          setFeedback({
            ok: true,
            text: locale === 'ar' ? 'تم عكس آخر معاملة بقيد عكسي موثّق.' : 'Latest transaction reversed.',
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookId, ledger, loadState, locale, onDataChanged, recentTxns, reportError, runExclusive],
  );

  const handleCreatePerson = useCallback(
    () =>
      runExclusive(async () => {
        if (!peopleDebt) return;
        setFeedback(null);
        try {
          const p = await peopleDebt.createPerson({ bookId, name: personNameInput });
          setPersonNameInput('');
          setSelectedPersonId(p.id);
          await loadState();
          onDataChanged?.();
          setFeedback({ ok: true, text: locale === 'ar' ? 'تمت إضافة الشخص.' : 'Person added.' });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookId, loadState, locale, onDataChanged, peopleDebt, personNameInput, reportError, runExclusive],
  );

  const handleDebtAction = useCallback(
    (action: 'lend' | 'recover' | 'borrow' | 'repay' | 'offset') =>
      runExclusive(async () => {
        if (!peopleDebt || !selectedPersonId || !selectedAccountId) return;
        setFeedback(null);
        try {
          const amountMinor = parseMajorToMinor(debtAmountInput, 2);
          const today = new Date().toISOString().slice(0, 10);
          if (action === 'lend') {
            await peopleDebt.lendMoney({
              bookId,
              personId: selectedPersonId,
              fundingAccountId: selectedAccountId,
              currencyCode: 'EGP',
              amountMinor,
              localDate: today,
            });
          } else if (action === 'recover') {
            await peopleDebt.recoverMoney({
              bookId,
              personId: selectedPersonId,
              targetAccountId: selectedAccountId,
              currencyCode: 'EGP',
              amountMinor,
              localDate: today,
            });
          } else if (action === 'borrow') {
            await peopleDebt.borrowMoney({
              bookId,
              personId: selectedPersonId,
              targetAccountId: selectedAccountId,
              currencyCode: 'EGP',
              amountMinor,
              localDate: today,
            });
          } else if (action === 'repay') {
            await peopleDebt.repayMoney({
              bookId,
              personId: selectedPersonId,
              fundingAccountId: selectedAccountId,
              currencyCode: 'EGP',
              amountMinor,
              localDate: today,
            });
          } else {
            await peopleDebt.mutualOffset({
              bookId,
              personId: selectedPersonId,
              currencyCode: 'EGP',
              amountMinor,
              consentConfirmed: offsetConsent,
              localDate: today,
            });
            setOffsetConsent(false);
          }
          setDebtAmountInput('');
          await loadState();
          onDataChanged?.();
          setFeedback({
            ok: true,
            text: locale === 'ar' ? 'تم تسجيل حركة السلف بقيد متوازن.' : 'Debt event posted.',
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookId, debtAmountInput, loadState, locale, offsetConsent, onDataChanged, peopleDebt, reportError, runExclusive, selectedAccountId, selectedPersonId],
  );

  const handleCreateBudget = useCallback(
    () =>
      runExclusive(async () => {
        if (!budgets) return;
        setFeedback(null);
        try {
          const limitMinor = parseMajorToMinor(budgetLimitInput, 2);
          const today = new Date().toISOString().slice(0, 10);
          const monthStart = `${today.slice(0, 7)}-01`;
          const monthEnd = `${today.slice(0, 7)}-31`;
          const name = budgetNameInput.trim() || 'Monthly Budget';
          await budgets.createBudget({
            bookId,
            nameEn: name,
            nameAr: name,
            periodKind: 'MONTHLY',
            currencyCode: 'EGP',
            startDate: monthStart,
            endDate: monthEnd,
            limitMinor,
          });
          setBudgetNameInput('');
          setBudgetLimitInput('');
          await loadState();
          setFeedback({ ok: true, text: locale === 'ar' ? 'تم إنشاء الميزانية.' : 'Budget created.' });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookId, budgetLimitInput, budgetNameInput, budgets, loadState, locale, reportError, runExclusive],
  );

  const handleStartRecon = useCallback(
    () =>
      runExclusive(async () => {
        if (!reconciliation || !selectedAccountId) return;
        setFeedback(null);
        try {
          const actualMinor = parseMajorToMinor(reconActualInput, 2);
          const session = await reconciliation.startSession({
            bookId,
            accountId: selectedAccountId,
            actualBalanceMinor: actualMinor,
            asOfDate: new Date().toISOString().slice(0, 10),
          });
          setActiveRecon(session);
          setFeedback({
            ok: true,
            text:
              session.differenceMinor === 0
                ? locale === 'ar'
                  ? 'الرصيد مطابق تمامًا.'
                  : 'Balances match exactly.'
                : locale === 'ar'
                  ? 'تم رصد فرق للتسوية — راجع ثم أكّد التسوية.'
                  : 'Discrepancy detected — review and confirm adjustment.',
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookId, locale, reconActualInput, reconciliation, reportError, runExclusive, selectedAccountId],
  );

  const handleConfirmRecon = useCallback(
    () =>
      runExclusive(async () => {
        if (!reconciliation || !activeRecon) return;
        setFeedback(null);
        try {
          await reconciliation.confirmAdjustment({
            bookId,
            sessionId: activeRecon.id,
            confirmed: true,
          });
          setActiveRecon(null);
          setReconActualInput('');
          await loadState();
          onDataChanged?.();
          setFeedback({
            ok: true,
            text: locale === 'ar' ? 'تمت التسوية بقيد تسوية منفصل.' : 'Reconciliation adjustment posted.',
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [activeRecon, bookId, loadState, locale, onDataChanged, reconciliation, reportError, runExclusive],
  );

  const liquidFormatted = summary
    ? formatMoneyDisplay(summary.availableLiquidMinor, 2, summary.bookCurrency, locale)
    : '—';
  const netWorthFormatted = summary
    ? formatMoneyDisplay(summary.netWorthMinor, 2, summary.bookCurrency, locale)
    : '—';

  return (
    <ScrollView
      testID="screen-finance"
      style={styles.scroll}
      contentContainerStyle={styles.container}
    >
      <View style={styles.card}>
        <Text testID="screen-finance-title" style={[styles.title, { textAlign: align }]}>
          {locale === 'ar' ? 'المال والأرصدة' : 'Finance & Balances'}
        </Text>
        <View style={styles.summaryRow}>
          <Text style={[styles.label, { textAlign: align }]}>
            {locale === 'ar' ? 'السيولة المتاحة' : 'Available Liquid'}
          </Text>
          <Text testID="finance-available-liquid" style={[styles.amount, { textAlign: align }]}>
            {liquidFormatted}
          </Text>
        </View>
        <View style={styles.summaryRow}>
          <Text style={[styles.label, { textAlign: align }]}>
            {locale === 'ar' ? 'صافي الثروة' : 'Net Worth'}
          </Text>
          <Text testID="finance-net-worth" style={[styles.subAmount, { textAlign: align }]}>
            {netWorthFormatted}
          </Text>
        </View>
        <Text testID="finance-account-count" style={[styles.caption, { textAlign: align }]}>
          {locale === 'ar' ? `عدد الحسابات النشطة: ${accounts.length}` : `Active accounts: ${accounts.length}`}
        </Text>

        <View style={styles.segmentRow}>
          {(
            [
              ['ledger', 'finance-section-ledger', locale === 'ar' ? 'الدفتر' : 'Ledger'],
              ['people', 'finance-section-people', locale === 'ar' ? 'السلف' : 'People'],
              ['budgets', 'finance-section-budgets', locale === 'ar' ? 'الميزانية' : 'Budgets'],
              ['obligations', 'finance-section-obligations', locale === 'ar' ? 'الالتزامات' : 'Plans'],
            ] as const
          ).map(([key, tabTestId, label]) => (
            <Pressable
              key={key}
              testID={tabTestId}
              accessibilityRole="button"
              onPress={() => setSection(key)}
              style={[styles.segmentBtn, section === key && styles.segmentBtnActive]}
            >
              <Text style={[styles.segmentText, section === key && styles.segmentTextActive]}>
                {label}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {feedback !== null && (
        <View
          testID={feedback.ok ? 'finance-feedback-ok' : 'finance-feedback-error'}
          style={[styles.feedbackBox, feedback.ok ? styles.feedbackOk : styles.feedbackErr]}
        >
          <Text style={[styles.feedbackText, { textAlign: align }]}>{feedback.text}</Text>
        </View>
      )}

      {section === 'ledger' && (
        <>
          <View style={styles.card}>
            <Text style={[styles.heading, { textAlign: align }]}>
              {locale === 'ar' ? 'إضافة حساب جديد' : 'Add Account'}
            </Text>
            <TextInput
              testID="finance-account-name-input"
              value={accountName}
              onChangeText={setAccountName}
              placeholder={locale === 'ar' ? 'اسم الحساب (مثلًا: Cash)' : 'Account name (e.g. Cash)'}
              style={[styles.input, { textAlign: align }]}
            />
            <TextInput
              testID="finance-opening-balance-input"
              value={openingInput}
              onChangeText={setOpeningInput}
              keyboardType="decimal-pad"
              placeholder={locale === 'ar' ? 'الرصيد الافتتاحي (اختياري)' : 'Opening balance (optional)'}
              style={[styles.input, { textAlign: align }]}
            />
            <View testID="finance-create-account-btn">
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void handleCreateAccount()}
                style={[styles.button, busy && styles.buttonDisabled]}
              >
                <Text style={styles.buttonText}>
                  {locale === 'ar' ? 'حفظ الحساب' : 'Save Account'}
                </Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={[styles.heading, { textAlign: align }]}>
              {locale === 'ar' ? 'تسجيل مصروف سريع' : 'Quick Expense'}
            </Text>
            <TextInput
              testID="finance-expense-amount-input"
              value={expenseInput}
              onChangeText={setExpenseInput}
              keyboardType="decimal-pad"
              placeholder={locale === 'ar' ? 'المبلغ (مثلًا: 120)' : 'Amount (e.g. 120)'}
              style={[styles.input, { textAlign: align }]}
            />
            <TextInput
              testID="finance-expense-note-input"
              value={expenseNote}
              onChangeText={setExpenseNote}
              placeholder={locale === 'ar' ? 'ملاحظة (اختياري)' : 'Note (optional)'}
              style={[styles.input, { textAlign: align }]}
            />
            <View testID="finance-post-expense-btn">
              <Pressable
                accessibilityRole="button"
                disabled={busy || selectedAccountId === null}
                onPress={() => void handlePostExpense()}
                style={[styles.button, (busy || selectedAccountId === null) && styles.buttonDisabled]}
              >
                <Text style={styles.buttonText}>
                  {locale === 'ar' ? 'تسجيل المصروف' : 'Post Expense'}
                </Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={[styles.heading, { textAlign: align }]}>
              {locale === 'ar' ? 'البحث وآخر المعاملات' : 'Search & Recent Transactions'}
            </Text>
            <TextInput
              testID="finance-search-input"
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={locale === 'ar' ? 'ابحث في الملاحظات...' : 'Search notes...'}
              style={[styles.input, { textAlign: align }]}
            />
            <Text testID="finance-recent-count" style={[styles.caption, { textAlign: align }]}>
              {locale === 'ar' ? `المعاملات المعروضة: ${recentTxns.length}` : `Shown: ${recentTxns.length}`}
            </Text>
            {recentTxns.length > 0 && (
              <View testID="finance-reverse-latest-btn">
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void handleReverseLatest()}
                  style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
                >
                  <Text style={styles.secondaryBtnText}>
                    {locale === 'ar' ? 'عكس آخر معاملة (Undo)' : 'Reverse Latest (Undo)'}
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        </>
      )}

      {section === 'people' && peopleDebt && (
        <View style={styles.card}>
          <Text style={[styles.heading, { textAlign: align }]}>
            {locale === 'ar' ? 'الأشخاص والسلف والمقاصة' : 'People, IOUs & Offset'}
          </Text>
          <TextInput
            testID="people-name-input"
            value={personNameInput}
            onChangeText={setPersonNameInput}
            placeholder={locale === 'ar' ? 'اسم الشخص' : 'Person name'}
            style={[styles.input, { textAlign: align }]}
          />
          <View testID="people-create-btn">
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void handleCreatePerson()}
              style={[styles.button, busy && styles.buttonDisabled]}
            >
              <Text style={styles.buttonText}>
                {locale === 'ar' ? 'إضافة شخص' : 'Add Person'}
              </Text>
            </Pressable>
          </View>

          {personStatement && (
            <View testID="people-statement-box" style={styles.infoBox}>
              <Text testID="people-selected-name" style={[styles.caption, { textAlign: align }]}>
                {personStatement.person.name} ({people.length})
              </Text>
              <Text testID="people-receivable-total" style={[styles.detail, { textAlign: align }]}>
                {locale === 'ar' ? 'لك عنده: ' : 'Receivable: '}
                {formatMoneyDisplay(personStatement.receivableMinor, 2, personStatement.currencyCode, locale)}
              </Text>
              <Text testID="people-liability-total" style={[styles.detail, { textAlign: align }]}>
                {locale === 'ar' ? 'عليه/لك دين: ' : 'Liability: '}
                {formatMoneyDisplay(personStatement.liabilityMinor, 2, personStatement.currencyCode, locale)}
              </Text>
            </View>
          )}

          <TextInput
            testID="people-amount-input"
            value={debtAmountInput}
            onChangeText={setDebtAmountInput}
            keyboardType="decimal-pad"
            placeholder={locale === 'ar' ? 'المبلغ' : 'Amount'}
            style={[styles.input, { textAlign: align }]}
          />

          <View style={styles.actionRow}>
            <View testID="people-lend-btn" style={styles.half}>
              <Pressable
                accessibilityRole="button"
                disabled={busy || !selectedPersonId || !selectedAccountId}
                onPress={() => void handleDebtAction('lend')}
                style={[styles.button, (busy || !selectedPersonId || !selectedAccountId) && styles.buttonDisabled]}
              >
                <Text style={styles.buttonText}>{locale === 'ar' ? 'إقراض' : 'Lend'}</Text>
              </Pressable>
            </View>
            <View testID="people-recover-btn" style={styles.half}>
              <Pressable
                accessibilityRole="button"
                disabled={busy || !selectedPersonId || !selectedAccountId}
                onPress={() => void handleDebtAction('recover')}
                style={[styles.secondaryBtn, (busy || !selectedPersonId || !selectedAccountId) && styles.buttonDisabled]}
              >
                <Text style={styles.secondaryBtnText}>{locale === 'ar' ? 'استرداد' : 'Recover'}</Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.actionRow}>
            <View testID="people-borrow-btn" style={styles.half}>
              <Pressable
                accessibilityRole="button"
                disabled={busy || !selectedPersonId || !selectedAccountId}
                onPress={() => void handleDebtAction('borrow')}
                style={[styles.secondaryBtn, (busy || !selectedPersonId || !selectedAccountId) && styles.buttonDisabled]}
              >
                <Text style={styles.secondaryBtnText}>{locale === 'ar' ? 'اقتراض' : 'Borrow'}</Text>
              </Pressable>
            </View>
            <View testID="people-repay-btn" style={styles.half}>
              <Pressable
                accessibilityRole="button"
                disabled={busy || !selectedPersonId || !selectedAccountId}
                onPress={() => void handleDebtAction('repay')}
                style={[styles.secondaryBtn, (busy || !selectedPersonId || !selectedAccountId) && styles.buttonDisabled]}
              >
                <Text style={styles.secondaryBtnText}>{locale === 'ar' ? 'سداد' : 'Repay'}</Text>
              </Pressable>
            </View>
          </View>

          <View testID="people-offset-consent-toggle">
            <Pressable
              accessibilityRole="button"
              onPress={() => setOffsetConsent((v) => !v)}
              style={styles.secondaryBtn}
            >
              <Text style={styles.secondaryBtnText}>
                {offsetConsent
                  ? locale === 'ar'
                    ? '✓ تم تأكيد موافقة الطرف على المقاصة'
                    : '✓ Mutual Offset Consent Confirmed'
                  : locale === 'ar'
                    ? 'تأكيد موافقة الطرف على المقاصة'
                    : 'Confirm Mutual Offset Consent'}
              </Text>
            </Pressable>
          </View>

          <View testID="people-offset-btn">
            <Pressable
              accessibilityRole="button"
              disabled={busy || !selectedPersonId || !offsetConsent}
              onPress={() => void handleDebtAction('offset')}
              style={[styles.button, (busy || !selectedPersonId || !offsetConsent) && styles.buttonDisabled]}
            >
              <Text style={styles.buttonText}>{locale === 'ar' ? 'تنفيذ المقاصة' : 'Apply Mutual Offset'}</Text>
            </Pressable>
          </View>
        </View>
      )}

      {section === 'budgets' && (
        <>
          {budgets && (
            <View style={styles.card}>
              <Text style={[styles.heading, { textAlign: align }]}>
                {locale === 'ar' ? 'الميزانيات الشهرية' : 'Monthly Budgets'}
              </Text>
              <TextInput
                testID="budget-name-input"
                value={budgetNameInput}
                onChangeText={setBudgetNameInput}
                placeholder={locale === 'ar' ? 'اسم الميزانية' : 'Budget name'}
                style={[styles.input, { textAlign: align }]}
              />
              <TextInput
                testID="budget-limit-input"
                value={budgetLimitInput}
                onChangeText={setBudgetLimitInput}
                keyboardType="decimal-pad"
                placeholder={locale === 'ar' ? 'الحد الأقصى' : 'Limit amount'}
                style={[styles.input, { textAlign: align }]}
              />
              <View testID="budget-create-btn">
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void handleCreateBudget()}
                  style={[styles.button, busy && styles.buttonDisabled]}
                >
                  <Text style={styles.buttonText}>{locale === 'ar' ? 'إنشاء ميزانية' : 'Create Budget'}</Text>
                </Pressable>
              </View>
              {budgetList.map((b) => (
                <View key={b.budget.id} testID={`budget-item-${b.budget.id}`} style={styles.infoBox}>
                  <Text style={[styles.detail, { textAlign: align }]}>
                    {b.budget.nameAr}: {formatMoneyDisplay(b.spentMinor, 2, b.budget.currencyCode, locale)} /{' '}
                    {formatMoneyDisplay(b.budget.limitMinor, 2, b.budget.currencyCode, locale)} ({b.percentUsed}%)
                  </Text>
                </View>
              ))}
            </View>
          )}

          {reconciliation && (
            <View style={styles.card}>
              <Text style={[styles.heading, { textAlign: align }]}>
                {locale === 'ar' ? 'التسوية والمطابقة' : 'Reconciliation'}
              </Text>
              <TextInput
                testID="recon-actual-input"
                value={reconActualInput}
                onChangeText={setReconActualInput}
                keyboardType="decimal-pad"
                placeholder={locale === 'ar' ? 'الرصيد الفعلي المعدود' : 'Actual counted balance'}
                style={[styles.input, { textAlign: align }]}
              />
              <View testID="recon-start-btn">
                <Pressable
                  accessibilityRole="button"
                  disabled={busy || !selectedAccountId}
                  onPress={() => void handleStartRecon()}
                  style={[styles.secondaryBtn, (busy || !selectedAccountId) && styles.buttonDisabled]}
                >
                  <Text style={styles.secondaryBtnText}>
                    {locale === 'ar' ? 'مقارنة بالدفتر' : 'Compare with Ledger'}
                  </Text>
                </Pressable>
              </View>
              {activeRecon && activeRecon.status === 'INVESTIGATING' && (
                <View testID="recon-confirm-btn">
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => void handleConfirmRecon()}
                    style={[styles.button, busy && styles.buttonDisabled]}
                  >
                    <Text style={styles.buttonText}>
                      {locale === 'ar' ? 'تأكيد قيد التسوية' : 'Confirm Adjustment'}
                    </Text>
                  </Pressable>
                </View>
              )}
            </View>
          )}
        </>
      )}

      {section === 'obligations' && (
        <ObligationsSection
          bookId={bookId}
          bookCurrency={summary?.bookCurrency ?? 'EGP'}
          selectedAccountId={selectedAccountId}
          accounts={accounts}
          latestExpenseTransactionId={recentTxns.find((t) => t.kind === 'EXPENSE')?.id ?? null}
          schedules={schedules}
          gameya={gameya}
          obligationsGoals={obligationsGoals}
          workExpenses={workExpenses}
          workCore={workCore}
          locale={locale}
          revision={revision}
          onMutated={async () => {
            await loadState();
            onDataChanged?.();
          }}
          onFeedback={setFeedback}
        />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    backgroundColor: LIGHT_PALETTE.background,
  },
  container: {
    padding: SPACING.md,
    gap: SPACING.md,
  },
  card: {
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  title: {
    fontSize: TYPOGRAPHY.titleSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  heading: {
    fontSize: TYPOGRAPHY.headingSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  summaryRow: {
    gap: SPACING.xs,
  },
  label: {
    fontSize: TYPOGRAPHY.captionSize,
    color: LIGHT_PALETTE.textSecondary,
  },
  amount: {
    fontSize: 24,
    fontWeight: '700',
    color: LIGHT_PALETTE.financePrimary,
    fontVariant: ['tabular-nums'],
  },
  subAmount: {
    fontSize: 18,
    fontWeight: '600',
    color: LIGHT_PALETTE.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  caption: {
    fontSize: TYPOGRAPHY.captionSize,
    color: LIGHT_PALETTE.textSecondary,
  },
  detail: {
    fontSize: TYPOGRAPHY.bodySize,
    color: LIGHT_PALETTE.textPrimary,
  },
  segmentRow: {
    flexDirection: 'row',
    gap: SPACING.xs,
    marginTop: SPACING.xs,
  },
  segmentBtn: {
    flex: 1,
    minHeight: TOUCH_TARGET_MIN_DP,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
  },
  segmentBtnActive: {
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderColor: LIGHT_PALETTE.financePrimary,
  },
  segmentText: {
    fontSize: TYPOGRAPHY.captionSize,
    fontWeight: '600',
    color: LIGHT_PALETTE.textPrimary,
  },
  segmentTextActive: {
    color: LIGHT_PALETTE.onAccent,
  },
  input: {
    minHeight: TOUCH_TARGET_MIN_DP,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    backgroundColor: LIGHT_PALETTE.background,
    color: LIGHT_PALETTE.textPrimary,
    fontSize: TYPOGRAPHY.bodySize,
  },
  button: {
    minHeight: TOUCH_TARGET_MIN_DP,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
  },
  secondaryBtn: {
    minHeight: TOUCH_TARGET_MIN_DP,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    paddingHorizontal: SPACING.md,
  },
  secondaryBtnText: {
    color: LIGHT_PALETTE.textPrimary,
    fontSize: TYPOGRAPHY.captionSize,
    fontWeight: '600',
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  buttonText: {
    color: LIGHT_PALETTE.onAccent,
    fontSize: TYPOGRAPHY.bodySize,
    fontWeight: '600',
  },
  actionRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  half: {
    flex: 1,
  },
  infoBox: {
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    gap: 2,
  },
  feedbackBox: {
    padding: SPACING.md,
    borderRadius: RADIUS.md,
  },
  feedbackOk: {
    backgroundColor: LIGHT_PALETTE.financeSoft,
  },
  feedbackErr: {
    backgroundColor: '#FEE2E2',
  },
  feedbackText: {
    fontSize: TYPOGRAPHY.captionSize,
    color: LIGHT_PALETTE.textPrimary,
    fontWeight: '600',
  },
});
