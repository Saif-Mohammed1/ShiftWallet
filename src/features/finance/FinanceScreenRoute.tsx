import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { parseMajorToMinor } from '../../domain/money/money';
import { arabicAlign } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import { formatMoneyDisplay } from '../../i18n/formatMoney';
import type { AccountRecord, BookBalancesSummary, LedgerService } from '../../services/ledgerService';
import { safeDiagnosticCode, toUserErrorSentence } from '../../ui/errors/errorSentence';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';

export interface FinanceScreenRouteProps {
  readonly ledger: LedgerService;
  readonly bookId: string;
  readonly locale?: AppLocale;
  readonly revision?: number;
  readonly onDataChanged?: () => void;
}

/**
 * Real Finance screen wired directly to `LedgerService` over SQLite (Lesson 17:
 * the exact component rendered on Android is exercised in Jest against a real DB file).
 * Supports creating an account with opening balance and recording a balanced expense,
 * deriving all displayed balances strictly from `journal_postings`.
 */
export function FinanceScreenRoute({
  ledger,
  bookId,
  locale = 'ar',
  revision = 0,
  onDataChanged,
}: FinanceScreenRouteProps): React.JSX.Element {
  const [accounts, setAccounts] = useState<readonly AccountRecord[]>([]);
  const [summary, setSummary] = useState<BookBalancesSummary | null>(null);
  const [accountName, setAccountName] = useState('');
  const [openingInput, setOpeningInput] = useState('');
  const [expenseInput, setExpenseInput] = useState('');
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);

  const align = locale === 'ar' ? arabicAlign(true) : 'left';

  const loadState = useCallback(async () => {
    const [activeAccounts, bookSummary] = await Promise.all([
      ledger.listActiveAccounts(bookId),
      ledger.getBookBalancesSummary(bookId),
    ]);
    setAccounts(activeAccounts);
    setSummary(bookSummary);
    setSelectedAccountId((prev) => {
      if (prev && activeAccounts.some((a) => a.id === prev)) return prev;
      return activeAccounts[0]?.id ?? null;
    });
  }, [bookId, ledger]);

  useEffect(() => {
    void loadState();
  }, [loadState, revision]);

  const handleCreateAccount = useCallback(async () => {
    if (busy) return;
    setBusy(true);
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
      setFeedback({
        ok: false,
        text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
      });
    } finally {
      setBusy(false);
    }
  }, [accountName, bookId, busy, ledger, loadState, locale, onDataChanged, openingInput]);

  const handlePostExpense = useCallback(async () => {
    if (busy) return;
    setBusy(true);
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
        note: 'Expense',
      });
      setExpenseInput('');
      await loadState();
      onDataChanged?.();
      setFeedback({
        ok: true,
        text: locale === 'ar' ? 'تم تسجيل المصروف بقيد متوازن.' : 'Balanced expense posted.',
      });
    } catch (err) {
      setFeedback({
        ok: false,
        text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
      });
    } finally {
      setBusy(false);
    }
  }, [bookId, busy, expenseInput, ledger, loadState, locale, onDataChanged, selectedAccountId]);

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
      </View>

      {feedback !== null && (
        <View
          testID={feedback.ok ? 'finance-feedback-ok' : 'finance-feedback-error'}
          style={[styles.feedbackBox, feedback.ok ? styles.feedbackOk : styles.feedbackErr]}
        >
          <Text style={[styles.feedbackText, { textAlign: align }]}>{feedback.text}</Text>
        </View>
      )}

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
    padding: SPACING.lg,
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
  buttonDisabled: {
    opacity: 0.5,
  },
  buttonText: {
    color: LIGHT_PALETTE.onAccent,
    fontSize: TYPOGRAPHY.bodySize,
    fontWeight: '600',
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
