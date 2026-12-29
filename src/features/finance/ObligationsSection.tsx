import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { getDefaultCurrencyMinorUnit, parseMajorToMinor } from '../../domain/money/money';
import { rowDirectionForLocale, textAlignForLocale } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import { formatMoneyDisplay } from '../../i18n/formatMoney';
import type { AccountRecord } from '../../services/ledgerService';
import type { GameyaCircleStatus, GameyaService } from '../../services/phase4/gameyaService';
import type {
  InstallmentPlanStatus,
  ObligationsAndGoalsService,
  SavingsGoalStatus,
} from '../../services/phase4/obligationsAndGoalsService';
import type {
  ScheduledOccurrenceRecord,
  ScheduleRecord,
  ScheduleService,
} from '../../services/phase4/scheduleService';
import type { WorkExpenseService } from '../../services/phase4/workExpenseService';
import type { WorkCoreService } from '../../services/work/workCoreService';
import { LabeledField } from '../../ui/components/LabeledField';
import { safeDiagnosticCode, toUserErrorSentence } from '../../ui/errors/errorSentence';
import { useActionLock } from '../../ui/hooks/useActionLock';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';

export interface ObligationsSectionProps {
  readonly bookId: string;
  readonly bookCurrency: string;
  readonly selectedAccountId: string | null;
  readonly accounts: readonly AccountRecord[];
  readonly latestExpenseTransactionId: string | null;
  readonly schedules?: ScheduleService;
  readonly gameya?: GameyaService;
  readonly obligationsGoals?: ObligationsAndGoalsService;
  readonly workExpenses?: WorkExpenseService;
  readonly workCore?: WorkCoreService;
  readonly locale: AppLocale;
  readonly revision: number;
  readonly onMutated: () => Promise<void>;
  readonly onFeedback: (fb: { readonly ok: boolean; readonly text: string } | null) => void;
}

/**
 * Phase 4 Finance Obligations Sub-Tab:
 * - Bills, Subscriptions & Recurring Schedules (`F13 / T17, T18, T48`)
 * - Egyptian Gameya Savings Circles (`F16 / T11`)
 * - Installment Plans & Allocated Savings Goals
 * - Link Latest Expense to Active Work Job (`X03 / T35`)
 */
export function ObligationsSection({
  bookId,
  bookCurrency,
  selectedAccountId,
  latestExpenseTransactionId,
  schedules,
  gameya,
  obligationsGoals,
  workExpenses,
  workCore,
  locale,
  revision,
  onMutated,
  onFeedback,
}: ObligationsSectionProps): React.JSX.Element {
  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);
  const { busy, runExclusive } = useActionLock();

  // Schedules
  const [scheduleList, setScheduleList] = useState<readonly ScheduleRecord[]>([]);
  const [occurrences, setOccurrences] = useState<readonly ScheduledOccurrenceRecord[]>([]);
  const [billName, setBillName] = useState('');
  const [billAmount, setBillAmount] = useState('');

  // Gameya
  const [circles, setCircles] = useState<readonly GameyaCircleStatus[]>([]);
  const [gameyaName, setGameyaName] = useState('');
  const [gameyaInstallment, setGameyaInstallment] = useState('');
  const [gameyaTurns, setGameyaTurns] = useState('10');
  const [gameyaMyTurn, setGameyaMyTurn] = useState('4');

  // Installments & Goals
  const [plans, setPlans] = useState<readonly InstallmentPlanStatus[]>([]);
  const [goals, setGoals] = useState<readonly SavingsGoalStatus[]>([]);
  const [goalName, setGoalName] = useState('');
  const [goalTarget, setGoalTarget] = useState('');
  const [goalContrib, setGoalContrib] = useState('');
  const [instName, setInstName] = useState('');
  const [instPrincipal, setInstPrincipal] = useState('');

  const fmt = (minor: number) =>
    formatMoneyDisplay(minor, getDefaultCurrencyMinorUnit(bookCurrency), bookCurrency, locale);

  const loadLocal = useCallback(async () => {
    if (schedules) {
      const [sList, oList] = await Promise.all([
        schedules.listSchedules(bookId),
        schedules.listOccurrences(bookId),
      ]);
      setScheduleList(sList);
      setOccurrences(oList);
    }
    if (gameya) {
      setCircles(await gameya.listCircles(bookId));
    }
    if (obligationsGoals) {
      const [pList, gList] = await Promise.all([
        obligationsGoals.listInstallmentPlans(bookId),
        obligationsGoals.listSavingsGoals(bookId),
      ]);
      setPlans(pList);
      setGoals(gList);
    }
  }, [bookId, gameya, obligationsGoals, schedules]);

  useEffect(() => {
    void loadLocal();
  }, [loadLocal, revision]);

  const reportError = useCallback(
    (err: unknown) => {
      onFeedback({
        ok: false,
        text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
      });
    },
    [locale, onFeedback],
  );

  // 1. Recurring Bills
  const handleCreateBill = useCallback(
    () =>
      runExclusive(async () => {
        if (!schedules || !selectedAccountId) return;
        onFeedback(null);
        try {
          const amountMinor = parseMajorToMinor(billAmount, 2);
          await schedules.createSchedule({
            bookId,
            nameEn: billName.trim() || 'Monthly Bill',
            nameAr: billName.trim() || 'فاتورة شهرية',
            kind: 'EXPENSE',
            frequency: 'MONTHLY',
            anchorDate: '2026-12-01',
            amountMinor,
            currencyCode: bookCurrency,
            sourceAccountId: selectedAccountId,
          });
          setBillName('');
          setBillAmount('');
          await loadLocal();
          await onMutated();
          onFeedback({ ok: true, text: locale === 'ar' ? 'تم إنشاء الفاتورة المتكررة.' : 'Recurring bill created.' });
        } catch (err) {
          reportError(err);
        }
      }),
    [billAmount, billName, bookCurrency, bookId, loadLocal, locale, onFeedback, onMutated, reportError, runExclusive, schedules, selectedAccountId],
  );

  const handleGenerateBills = useCallback(
    () =>
      runExclusive(async () => {
        if (!schedules) return;
        onFeedback(null);
        try {
          const res = await schedules.generateOccurrencesUpTo(bookId, '2026-12-31');
          await loadLocal();
          await onMutated();
          onFeedback({
            ok: true,
            text:
              locale === 'ar'
                ? `تمت جدولة الفواتير بدون تكرار (جديد: ${res.createdCount}).`
                : `Occurrences materialized without duplicates (created: ${res.createdCount}).`,
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookId, loadLocal, locale, onFeedback, onMutated, reportError, runExclusive, schedules],
  );

  const handlePostNextBill = useCallback(
    () =>
      runExclusive(async () => {
        if (!schedules) return;
        const planned = occurrences.find((o) => o.status === 'PLANNED');
        if (!planned) return;
        onFeedback(null);
        try {
          const res = await schedules.postOccurrence({ occurrenceId: planned.id });
          await loadLocal();
          await onMutated();
          onFeedback({
            ok: true,
            text: res.deduplicated
              ? locale === 'ar'
                ? 'تم ترحيل الفاتورة مسبقًا (منع تكرار).'
                : 'Occurrence already posted (deduplicated).'
              : locale === 'ar'
                ? 'تم دفع الفاتورة بقيد متوازن.'
                : 'Bill occurrence posted.',
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [loadLocal, locale, occurrences, onFeedback, onMutated, reportError, runExclusive, schedules],
  );

  const handleSkipNextBill = useCallback(
    () =>
      runExclusive(async () => {
        if (!schedules) return;
        const planned = occurrences.find((o) => o.status === 'PLANNED');
        if (!planned) return;
        onFeedback(null);
        try {
          await schedules.skipOccurrence(planned.id, 'Skipped by user');
          await loadLocal();
          await onMutated();
          onFeedback({ ok: true, text: locale === 'ar' ? 'تم تخطي الاستحقاق بنجاح.' : 'Occurrence skipped.' });
        } catch (err) {
          reportError(err);
        }
      }),
    [loadLocal, locale, occurrences, onFeedback, onMutated, reportError, runExclusive, schedules],
  );

  // 2. Egyptian Gameya
  const handleCreateGameya = useCallback(
    () =>
      runExclusive(async () => {
        if (!gameya) return;
        onFeedback(null);
        try {
          const instMinor = parseMajorToMinor(gameyaInstallment, 2);
          await gameya.createCircle({
            bookId,
            nameEn: gameyaName.trim() || 'Family Gameya',
            nameAr: gameyaName.trim() || 'جمعية العائلة',
            currencyCode: bookCurrency,
            installmentMinor: instMinor,
            totalInstallments: Number.parseInt(gameyaTurns, 10) || 10,
            myTurnIndex: Number.parseInt(gameyaMyTurn, 10) || 4,
            startDate: '2026-10-01',
          });
          setGameyaName('');
          setGameyaInstallment('');
          await loadLocal();
          await onMutated();
          onFeedback({ ok: true, text: locale === 'ar' ? 'تم إنشاء الجمعية بنجاح.' : 'Gameya circle created.' });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookCurrency, bookId, gameya, gameyaInstallment, gameyaMyTurn, gameyaName, gameyaTurns, loadLocal, locale, onFeedback, onMutated, reportError, runExclusive],
  );

  const activeCircle = circles[0] ?? null;

  const handlePayGameyaTurn = useCallback(
    () =>
      runExclusive(async () => {
        if (!gameya || !activeCircle || !selectedAccountId) return;
        const nextPending = activeCircle.installments.find((i) => i.status !== 'PAID');
        if (!nextPending) return;
        onFeedback(null);
        try {
          await gameya.payInstallment({
            circleId: activeCircle.circle.id,
            turnNumber: nextPending.turnNumber,
            fundingAccountId: selectedAccountId,
            localDate: '2026-12-01',
          });
          await loadLocal();
          await onMutated();
          onFeedback({
            ok: true,
            text:
              locale === 'ar'
                ? `تم دفع قسط الجمعية رقم ${nextPending.turnNumber} (دون احتسابه مصروفًا استهلاكيًا).`
                : `Gameya turn #${nextPending.turnNumber} paid (zero consumer expense).`,
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [activeCircle, gameya, loadLocal, locale, onFeedback, onMutated, reportError, runExclusive, selectedAccountId],
  );

  const handleRecordGameyaPayout = useCallback(
    () =>
      runExclusive(async () => {
        if (!gameya || !activeCircle || !selectedAccountId) return;
        onFeedback(null);
        try {
          await gameya.recordPayout({
            circleId: activeCircle.circle.id,
            depositAccountId: selectedAccountId,
            payoutDate: '2026-12-05',
          });
          await loadLocal();
          await onMutated();
          onFeedback({
            ok: true,
            text:
              locale === 'ar'
                ? 'تم استلام قبض الجمعية وتسوية الحق والالتزام (دون دخل وهمي).'
                : 'Gameya payout recorded (receivable zeroed, remaining booked as liability).',
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [activeCircle, gameya, loadLocal, locale, onFeedback, onMutated, reportError, runExclusive, selectedAccountId],
  );

  // 3. Savings Goals & Installment Plans
  const handleCreateGoal = useCallback(
    () =>
      runExclusive(async () => {
        if (!obligationsGoals) return;
        onFeedback(null);
        try {
          const targetMinor = parseMajorToMinor(goalTarget, 2);
          await obligationsGoals.createSavingsGoal({
            bookId,
            nameEn: goalName.trim() || 'Emergency Fund',
            nameAr: goalName.trim() || 'صندوق الطوارئ',
            currencyCode: bookCurrency,
            targetMinor,
          });
          setGoalName('');
          setGoalTarget('');
          await loadLocal();
          await onMutated();
          onFeedback({ ok: true, text: locale === 'ar' ? 'تم إنشاء هدف الادخار.' : 'Savings goal created.' });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookCurrency, bookId, goalName, goalTarget, loadLocal, locale, obligationsGoals, onFeedback, onMutated, reportError, runExclusive],
  );

  const activeGoal = goals[0] ?? null;
  const handleContributeGoal = useCallback(
    () =>
      runExclusive(async () => {
        if (!obligationsGoals || !activeGoal || !selectedAccountId) return;
        onFeedback(null);
        try {
          const amountMinor = parseMajorToMinor(goalContrib, 2);
          await obligationsGoals.contributeToGoal({
            goalId: activeGoal.id,
            fundingAccountId: selectedAccountId,
            amountMinor,
            localDate: '2026-12-06',
          });
          setGoalContrib('');
          await loadLocal();
          await onMutated();
          onFeedback({
            ok: true,
            text: locale === 'ar' ? 'تم التحويل لهدف الادخار (منفصل عن السيولة الحرة).' : 'Goal contribution transferred.',
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [activeGoal, goalContrib, loadLocal, locale, obligationsGoals, onFeedback, onMutated, reportError, runExclusive, selectedAccountId],
  );

  const handleCreateInstallment = useCallback(
    () =>
      runExclusive(async () => {
        if (!obligationsGoals) return;
        onFeedback(null);
        try {
          const principalMinor = parseMajorToMinor(instPrincipal, 2);
          await obligationsGoals.createInstallmentPlan({
            bookId,
            nameEn: instName.trim() || 'Device Plan',
            nameAr: instName.trim() || 'قسط جهاز',
            currencyCode: bookCurrency,
            principalMinor,
            totalInstallments: 4,
            startDate: '2026-12-01',
          });
          setInstName('');
          setInstPrincipal('');
          await loadLocal();
          await onMutated();
          onFeedback({ ok: true, text: locale === 'ar' ? 'تم إنشاء خطة الأقساط.' : 'Installment plan created.' });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookCurrency, bookId, instName, instPrincipal, loadLocal, locale, obligationsGoals, onFeedback, onMutated, reportError, runExclusive],
  );

  const activePlan = plans[0] ?? null;
  const handlePayInstallment = useCallback(
    () =>
      runExclusive(async () => {
        if (!obligationsGoals || !activePlan || !selectedAccountId) return;
        const nextPending = activePlan.payments.find((p) => p.status !== 'PAID');
        if (!nextPending) return;
        onFeedback(null);
        try {
          await obligationsGoals.payInstallment({
            planId: activePlan.id,
            installmentNumber: nextPending.installmentNumber,
            fundingAccountId: selectedAccountId,
            localDate: '2026-12-07',
          });
          await loadLocal();
          await onMutated();
          onFeedback({ ok: true, text: locale === 'ar' ? 'تم سداد القسط وخفض الالتزام.' : 'Installment paid.' });
        } catch (err) {
          reportError(err);
        }
      }),
    [activePlan, loadLocal, locale, obligationsGoals, onFeedback, onMutated, reportError, runExclusive, selectedAccountId],
  );

  // 4. Link latest expense to first active work job (X03)
  const handleLinkLatestWorkExpense = useCallback(
    () =>
      runExclusive(async () => {
        if (!workExpenses || !workCore || !latestExpenseTransactionId) return;
        onFeedback(null);
        try {
          const jobs = await workCore.listJobs(bookId);
          const firstJob = jobs[0];
          if (!firstJob) {
            onFeedback({
              ok: false,
              text: locale === 'ar' ? 'أنشئ وظيفة أولًا لربط مصاريف العمل.' : 'Create a work job first.',
            });
            return;
          }
          await workExpenses.linkExpenseToWork({
            bookId,
            transactionId: latestExpenseTransactionId,
            jobId: firstJob.id,
            expenseKind: 'COMMUTE',
          });
          await onMutated();
          onFeedback({
            ok: true,
            text:
              locale === 'ar'
                ? 'تم ربط آخر مصروف بوظيفة العمل (بدون مضاعفة في الدفتر).'
                : 'Latest expense linked to work job (zero double counting).',
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookId, latestExpenseTransactionId, locale, onFeedback, onMutated, reportError, runExclusive, workCore, workExpenses],
  );

  const plannedCount = occurrences.filter((o) => o.status === 'PLANNED').length;
  const postedCount = occurrences.filter((o) => o.status === 'POSTED').length;

  return (
    <>
      {/* 1. Bills & Recurring Schedules */}
      <View style={styles.card}>
        <Text style={[styles.heading, { textAlign: align }]}>
          {locale === 'ar' ? 'الفواتير والاشتراكات المتكررة' : 'Recurring Bills & Schedules'}
        </Text>
        <Text testID="bill-summary-text" style={[styles.caption, { textAlign: align }]}>
          {locale === 'ar'
            ? `قوالب: ${scheduleList.length} | مجدول: ${plannedCount} | مرحّل: ${postedCount}`
            : `Schedules: ${scheduleList.length} | Planned: ${plannedCount} | Posted: ${postedCount}`}
        </Text>
        <LabeledField
          label={locale === 'ar' ? 'اسم الفاتورة أو الاشتراك' : 'Bill or Subscription Name'}
          value={billName}
          onChangeText={setBillName}
          placeholder={locale === 'ar' ? 'مثلاً: إيجار أو إنترنت' : 'e.g. Rent or Internet'}
          locale={locale}
          testID="bill-name-input"
        />
        <LabeledField
          label={locale === 'ar' ? 'قيمة الفاتورة' : 'Bill Amount'}
          unit={bookCurrency}
          value={billAmount}
          onChangeText={setBillAmount}
          keyboardType="decimal-pad"
          placeholder="1000"
          locale={locale}
          testID="bill-amount-input"
        />
        <View style={[styles.actionRow, { flexDirection: rowDir }]}>
          <View testID="bill-create-btn" style={styles.half}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void handleCreateBill()}
              style={[styles.button, busy && styles.buttonDisabled]}
            >
              <Text style={styles.buttonText}>{locale === 'ar' ? 'إنشاء فاتورة' : 'Add Bill'}</Text>
            </Pressable>
          </View>
          <View testID="bill-generate-btn" style={styles.half}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void handleGenerateBills()}
              style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
            >
              <Text style={styles.secondaryBtnText}>
                {locale === 'ar' ? 'توليد الاستحقاقات' : 'Materialize'}
              </Text>
            </Pressable>
          </View>
        </View>
        <View style={[styles.actionRow, { flexDirection: rowDir }]}>
          <View testID="bill-post-btn" style={styles.half}>
            <Pressable
              accessibilityRole="button"
              disabled={busy || plannedCount === 0}
              onPress={() => void handlePostNextBill()}
              style={[styles.button, (busy || plannedCount === 0) && styles.buttonDisabled]}
            >
              <Text style={styles.buttonText}>{locale === 'ar' ? 'دفع الفاتورة' : 'Pay Bill'}</Text>
            </Pressable>
          </View>
          <View testID="bill-skip-btn" style={styles.half}>
            <Pressable
              accessibilityRole="button"
              disabled={busy || plannedCount === 0}
              onPress={() => void handleSkipNextBill()}
              style={[styles.secondaryBtn, (busy || plannedCount === 0) && styles.buttonDisabled]}
            >
              <Text style={styles.secondaryBtnText}>{locale === 'ar' ? 'تخطي' : 'Skip'}</Text>
            </Pressable>
          </View>
        </View>
      </View>

      {/* 2. Egyptian Gameya (F16 / T11) */}
      <View style={styles.card}>
        <Text style={[styles.heading, { textAlign: align }]}>
          {locale === 'ar' ? 'الجمعية المصرية (Gameya)' : 'Egyptian Gameya Circle'}
        </Text>
        <LabeledField
          label={locale === 'ar' ? 'اسم الجمعية' : 'Circle Name'}
          value={gameyaName}
          onChangeText={setGameyaName}
          placeholder={locale === 'ar' ? 'مثلاً: جمعية الزملاء' : 'e.g. Colleagues Circle'}
          locale={locale}
          testID="gameya-name-input"
        />
        <LabeledField
          label={locale === 'ar' ? 'القسط الشهري' : 'Monthly Installment'}
          unit={bookCurrency}
          value={gameyaInstallment}
          onChangeText={setGameyaInstallment}
          keyboardType="decimal-pad"
          placeholder="5000"
          locale={locale}
          testID="gameya-installment-input"
        />
        <View style={[styles.actionRow, { flexDirection: rowDir }]}>
          <View style={styles.half}>
            <LabeledField
              label={locale === 'ar' ? 'عدد الأدوار' : 'Total Turns'}
              value={gameyaTurns}
              onChangeText={setGameyaTurns}
              keyboardType="number-pad"
              placeholder="10"
              locale={locale}
              testID="gameya-turns-input"
            />
          </View>
          <View style={styles.half}>
            <LabeledField
              label={locale === 'ar' ? 'رقم دوري' : 'My Turn #'}
              value={gameyaMyTurn}
              onChangeText={setGameyaMyTurn}
              keyboardType="number-pad"
              placeholder="4"
              locale={locale}
              testID="gameya-myturn-input"
            />
          </View>
        </View>
        <View testID="gameya-create-btn">
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void handleCreateGameya()}
            style={[styles.button, busy && styles.buttonDisabled]}
          >
            <Text style={styles.buttonText}>{locale === 'ar' ? 'إنشاء جمعية' : 'Create Gameya'}</Text>
          </Pressable>
        </View>

        {activeCircle !== null && (
          <View style={styles.infoBox}>
            <Text testID="gameya-status-text" style={[styles.detail, { textAlign: align }]}>
              {`${activeCircle.circle.nameAr} | ${fmt(activeCircle.totalPoolMinor)}`}
            </Text>
            <Text testID="gameya-receivable-val" style={[styles.caption, { textAlign: align }]}>
              {locale === 'ar'
                ? `حق الجمعية (مستحق لك): ${fmt(activeCircle.receivableRightMinor)}`
                : `Receivable Right: ${fmt(activeCircle.receivableRightMinor)}`}
            </Text>
            <Text testID="gameya-liability-val" style={[styles.caption, { textAlign: align }]}>
              {locale === 'ar'
                ? `التزام الجمعية المتبقي: ${fmt(activeCircle.liabilityObligationMinor)}`
                : `Remaining Liability: ${fmt(activeCircle.liabilityObligationMinor)}`}
            </Text>
            <View style={[styles.actionRow, { flexDirection: rowDir }]}>
              <View testID="gameya-pay-turn-btn" style={styles.half}>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void handlePayGameyaTurn()}
                  style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
                >
                  <Text style={styles.secondaryBtnText}>
                    {locale === 'ar' ? 'دفع قسط' : 'Pay Turn'}
                  </Text>
                </Pressable>
              </View>
              <View testID="gameya-payout-btn" style={styles.half}>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy || activeCircle.payoutReceived}
                  onPress={() => void handleRecordGameyaPayout()}
                  style={[
                    styles.button,
                    (busy || activeCircle.payoutReceived) && styles.buttonDisabled,
                  ]}
                >
                  <Text style={styles.buttonText}>
                    {locale === 'ar' ? 'استلام القبض' : 'Receive Payout'}
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        )}
      </View>

      {/* 3. Savings Goals & Installment Plans & Work Expense Link */}
      <View style={styles.card}>
        <Text style={[styles.heading, { textAlign: align }]}>
          {locale === 'ar' ? 'أهداف الادخار والأقساط ومصاريف العمل' : 'Goals, Installments & Work Costs'}
        </Text>
        <LabeledField
          label={locale === 'ar' ? 'اسم هدف الادخار' : 'Savings Goal Name'}
          value={goalName}
          onChangeText={setGoalName}
          placeholder={locale === 'ar' ? 'مثلاً: صندوق الطوارئ' : 'e.g. Emergency Fund'}
          locale={locale}
          testID="goal-name-input"
        />
        <LabeledField
          label={locale === 'ar' ? 'المبلغ المستهدف' : 'Target Amount'}
          unit={bookCurrency}
          value={goalTarget}
          onChangeText={setGoalTarget}
          keyboardType="decimal-pad"
          placeholder="10000"
          locale={locale}
          testID="goal-target-input"
        />
        <View testID="goal-create-btn">
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void handleCreateGoal()}
            style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
          >
            <Text style={styles.secondaryBtnText}>
              {locale === 'ar' ? 'إنشاء هدف ادخار' : 'Create Goal'}
            </Text>
          </Pressable>
        </View>

        {activeGoal !== null && (
          <View style={styles.infoBox}>
            <Text testID="goal-status-text" style={[styles.caption, { textAlign: align }]}>
              {`${activeGoal.nameAr}: ${fmt(activeGoal.savedMinor)} / ${fmt(activeGoal.targetMinor)} (${activeGoal.percentComplete}%)`}
            </Text>
            <LabeledField
              label={locale === 'ar' ? 'مبلغ الإيداع للهدف' : 'Contribution Amount'}
              unit={bookCurrency}
              value={goalContrib}
              onChangeText={setGoalContrib}
              keyboardType="decimal-pad"
              placeholder="0"
              locale={locale}
              testID="goal-contrib-input"
            />
            <View testID="goal-contrib-btn">
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void handleContributeGoal()}
                style={[styles.button, busy && styles.buttonDisabled]}
              >
                <Text style={styles.buttonText}>
                  {locale === 'ar' ? 'إيداع في الهدف' : 'Contribute to Goal'}
                </Text>
              </Pressable>
            </View>
          </View>
        )}

        <LabeledField
          label={locale === 'ar' ? 'اسم التزام الأقساط' : 'Installment Plan Name'}
          value={instName}
          onChangeText={setInstName}
          placeholder={locale === 'ar' ? 'مثلاً: قسط هاتف' : 'e.g. Phone Plan'}
          locale={locale}
          testID="inst-name-input"
        />
        <LabeledField
          label={locale === 'ar' ? 'أصل الالتزام' : 'Principal Amount'}
          unit={bookCurrency}
          value={instPrincipal}
          onChangeText={setInstPrincipal}
          keyboardType="decimal-pad"
          placeholder="4000"
          locale={locale}
          testID="inst-principal-input"
        />
        <View style={[styles.actionRow, { flexDirection: rowDir }]}>
          <View testID="inst-create-btn" style={styles.half}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void handleCreateInstallment()}
              style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
            >
              <Text style={styles.secondaryBtnText}>
                {locale === 'ar' ? 'إضافة خطة أقساط' : 'Add Plan'}
              </Text>
            </Pressable>
          </View>
          <View testID="inst-pay-btn" style={styles.half}>
            <Pressable
              accessibilityRole="button"
              disabled={busy || activePlan === null}
              onPress={() => void handlePayInstallment()}
              style={[styles.button, (busy || activePlan === null) && styles.buttonDisabled]}
            >
              <Text style={styles.buttonText}>{locale === 'ar' ? 'سداد قسط' : 'Pay Installment'}</Text>
            </Pressable>
          </View>
        </View>

        <View testID="work-exp-link-btn">
          <Pressable
            accessibilityRole="button"
            disabled={busy || !latestExpenseTransactionId}
            onPress={() => void handleLinkLatestWorkExpense()}
            style={[
              styles.secondaryBtn,
              (busy || !latestExpenseTransactionId) && styles.buttonDisabled,
            ]}
          >
            <Text style={styles.secondaryBtnText}>
              {locale === 'ar'
                ? 'ربط آخر مصروف بوظيفة العمل (مواصلات)'
                : 'Link Latest Expense to Work Job (Commute)'}
            </Text>
          </Pressable>
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  heading: { fontSize: TYPOGRAPHY.headingSize, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  detail: { fontSize: TYPOGRAPHY.bodySize, color: LIGHT_PALETTE.textPrimary },
  caption: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.textSecondary },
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
  secondaryBtnText: { color: LIGHT_PALETTE.textPrimary, fontSize: TYPOGRAPHY.captionSize, fontWeight: '600' },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: LIGHT_PALETTE.onAccent, fontSize: TYPOGRAPHY.bodySize, fontWeight: '600' },
  actionRow: { flexDirection: 'row', gap: SPACING.sm },
  half: { flex: 1 },
  infoBox: {
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    gap: SPACING.xs,
  },
});
