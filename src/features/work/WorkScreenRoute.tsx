import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  buildFourOnFourOffSequence,
  type RotationSlot,
} from '../../core/domain/work/rotation';
import {
  daysInMonth,
  formatLocalDate,
  formatMinuteOfDay,
  parseTimeToMinuteOfDay,
} from '../../core/domain/work/shiftTime';
import type { WageMode } from '../../core/domain/work/payrollEngine';
import { parseMajorToMinor } from '../../domain/money/money';
import { rowDirectionForLocale, textAlignForLocale, writingDirectionForLocale } from '../../i18n/direction';
import {
  formatMonthYearLabel,
  getOrderedWeekdays,
  getTodayLocalDate,
  leadingBlankCellsForMonth,
  type AppLocale,
  type WeekStartDay,
} from '../../i18n/formatDate';
import { formatMoneyDisplay } from '../../i18n/formatMoney';
import { LabeledField } from '../../ui/components/LabeledField';
import { ScreenShell } from '../../ui/components/ScreenShell';
import { toUserErrorSentence } from '../../ui/errors/errorSentence';
import type { AccountRecord, LedgerService } from '../../services/ledgerService';
import type {
  PayAdjustmentKind,
  PayPeriodRecord,
  PayPeriodSummary,
  PayReceiptKind,
  PayrollService,
} from '../../services/work/payrollService';
import type { ReminderRecord, ReminderService } from '../../services/phase4/reminderService';
import type {
  CalendarDayCell,
  JobRecord,
  LeaveBalanceSummary,
  ShiftRecord,
  ShiftTemplateRecord,
  WorkCoreService,
} from '../../services/work/workCoreService';
import { useActionLock } from '../../ui/hooks/useActionLock';
import { LIGHT_PALETTE, RADIUS, SPACING, TYPOGRAPHY } from '../../ui/theme/tokens';

export interface WorkScreenRouteProps {
  readonly workCore: WorkCoreService;
  readonly payroll: PayrollService;
  readonly ledger: LedgerService;
  readonly reminders?: ReminderService;
  readonly bookId: string;
  readonly locale?: AppLocale;
  readonly weekStartsOn?: WeekStartDay;
  readonly revision?: number;
  readonly onDataChanged?: () => void;
}

type WorkSection = 'calendar' | 'jobs' | 'payroll';

const COLOR_SWATCHES = ['#6D28D9', '#0F766E', '#B45309', '#BE123C', '#1D4ED8'] as const;

/**
 * Phase 3+4 Work Core Screen:
 * - Strict KPI separation: Expected vs Earned/Finalized vs Received Cash vs Outstanding
 * - Interactive Month Shift Calendar with color + abbreviation badges & quick overnight shift entry
 * - Multi-job & employer management, effective-dated rate versions, shift templates & repeating rotations
 * - Leave / absence balances & honest shift reminders (W09 / T40)
 * - Payroll period breakdown, adjustments, immutable finalization, and idempotent cash-basis pay receipts
 */
export function WorkScreenRoute({
  workCore,
  payroll,
  ledger,
  reminders,
  bookId,
  locale = 'ar',
  weekStartsOn = 6,
  revision = 0,
  onDataChanged,
}: WorkScreenRouteProps): React.JSX.Element {
  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);
  const writingDir = writingDirectionForLocale(locale);
  const { busy, runExclusive } = useActionLock();

  const [section, setSection] = useState<WorkSection>('calendar');
  const [feedback, setFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(
    null,
  );
  const [reminderList, setReminderList] = useState<readonly ReminderRecord[]>([]);

  // Calendar month defaults to real local today (U06)
  const todayLocal = getTodayLocalDate();
  const [initY, initM] = todayLocal.split('-').map(Number);
  const [calYear, setCalYear] = useState(initY || 2026);
  const [calMonth, setCalMonth] = useState(initM || 12);
  const [selectedDate, setSelectedDate] = useState(todayLocal);

  // Loaded data
  const [jobs, setJobs] = useState<readonly JobRecord[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [templates, setTemplates] = useState<readonly ShiftTemplateRecord[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [calendarCells, setCalendarCells] = useState<readonly CalendarDayCell[]>([]);
  const [leaveBalances, setLeaveBalances] = useState<readonly LeaveBalanceSummary[]>([]);
  const [periods, setPeriods] = useState<readonly PayPeriodRecord[]>([]);
  const [selectedPeriodId, setSelectedPeriodId] = useState<string | null>(null);
  const [periodSummary, setPeriodSummary] = useState<PayPeriodSummary | null>(null);
  const [accounts, setAccounts] = useState<readonly AccountRecord[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);

  // Job creation form
  const [jobTitleInput, setJobTitleInput] = useState('');
  const [employerInput, setEmployerInput] = useState('');
  const [wageMode, setWageMode] = useState<WageMode>('HOURLY');
  const [baseRateInput, setBaseRateInput] = useState('');
  const [jobColorHex, setJobColorHex] = useState<string>(COLOR_SWATCHES[0]);

  // New rate version form
  const [rateEffectiveFromInput, setRateEffectiveFromInput] = useState('2027-01-01');
  const [newRateInput, setNewRateInput] = useState('');

  // Shift template form
  const [tplNameInput, setTplNameInput] = useState('');
  const [tplAbbrInput, setTplAbbrInput] = useState('');
  const [tplStartInput, setTplStartInput] = useState('15:00');
  const [tplDurationInput, setTplDurationInput] = useState('960');
  const [tplBreakInput, setTplBreakInput] = useState('60');

  // Custom shift on selected date
  const [shiftStartInput, setShiftStartInput] = useState('15:00');
  const [shiftEndInput, setShiftEndInput] = useState('07:00');
  const [shiftBreakInput, setShiftBreakInput] = useState('60');

  // Payroll period + receipt forms
  const [periodStartInput, setPeriodStartInput] = useState('2026-12-01');
  const [periodEndInput, setPeriodEndInput] = useState('2026-12-31');
  const [adjKind, setAdjKind] = useState<PayAdjustmentKind>('ALLOWANCE');
  const [adjLabelInput, setAdjLabelInput] = useState('');
  const [adjAmountInput, setAdjAmountInput] = useState('');
  const [receiptKind, setReceiptKind] =
    useState<Exclude<PayReceiptKind, 'REFUND_OVERPAYMENT'>>('SALARY');
  const [receiptAmountInput, setReceiptAmountInput] = useState('');
  const [receiptKeyInput, setReceiptKeyInput] = useState('');

  const loadAll = useCallback(async () => {
    const [jobList, acctList] = await Promise.all([
      workCore.listJobs(bookId),
      ledger.listActiveAccounts(bookId),
    ]);
    setJobs(jobList);
    const liquidAccts = acctList.filter(
      (a) => a.accountClass === 'ASSET' && a.liquidityClass === 'LIQUID',
    );
    setAccounts(liquidAccts);
    const activeAcctId =
      selectedAccountId && liquidAccts.some((a) => a.id === selectedAccountId)
        ? selectedAccountId
        : (liquidAccts[0]?.id ?? null);
    setSelectedAccountId(activeAcctId);

    const activeJobId =
      selectedJobId && jobList.some((j) => j.id === selectedJobId)
        ? selectedJobId
        : (jobList[0]?.id ?? null);
    setSelectedJobId(activeJobId);

    const cells = await workCore.getMonthlyCalendar({
      bookId,
      year: calYear,
      month: calMonth,
      jobId: activeJobId ?? undefined,
    });
    setCalendarCells(cells);

    if (activeJobId) {
      const [tpls, leaves, pList] = await Promise.all([
        workCore.listShiftTemplates(activeJobId),
        workCore.getLeaveBalances(activeJobId, calYear),
        payroll.listPayPeriods(bookId, activeJobId),
      ]);
      setTemplates(tpls);
      setSelectedTemplateId((prev) =>
        prev && tpls.some((t) => t.id === prev) ? prev : (tpls[0]?.id ?? null),
      );
      setLeaveBalances(leaves);
      setPeriods(pList);

      const activePeriodId =
        selectedPeriodId && pList.some((p) => p.id === selectedPeriodId)
          ? selectedPeriodId
          : (pList[0]?.id ?? null);
      setSelectedPeriodId(activePeriodId);
      if (activePeriodId) {
        const sum = await payroll.calculatePayPeriodSummary(activePeriodId);
        setPeriodSummary(sum);
      } else {
        setPeriodSummary(null);
      }
    } else {
      setTemplates([]);
      setSelectedTemplateId(null);
      setLeaveBalances([]);
      setPeriods([]);
      setSelectedPeriodId(null);
      setPeriodSummary(null);
    }
    if (reminders) {
      setReminderList(await reminders.listReminders(bookId, true));
    }
  }, [bookId, calMonth, calYear, ledger, payroll, reminders, selectedAccountId, selectedJobId, selectedPeriodId, workCore]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, revision]);

  const activeJob = jobs.find((j) => j.id === selectedJobId) ?? null;
  const currency = activeJob?.currencyCode ?? 'EGP';
  const fmt = (minor: number) => formatMoneyDisplay(minor, 2, currency, locale);
  const selectedDayCell = calendarCells.find((c) => c.localDate === selectedDate) ?? null;

  const notifyOk = (text: string) => setFeedback({ ok: true, text });
  const notifyErr = (err: unknown) => setFeedback({ ok: false, text: toUserErrorSentence(err, locale) });

  const handleAddShiftReminder = () =>
    runExclusive(async () => {
      if (!reminders) return;
      try {
        const rec = await reminders.scheduleReminder({
          bookId,
          targetType: 'SHIFT',
          targetId: selectedJobId,
          titleEn: `Shift reminder (${selectedDate})`,
          titleAr: `تذكير وردية (${selectedDate})`,
          remindAtUtc: `${selectedDate}T08:00:00.000Z`,
          localDate: selectedDate,
        });
        await loadAll();
        onDataChanged?.();
        notifyOk(
          rec.status === 'SCHEDULED'
            ? locale === 'ar'
              ? 'تم جدولة التذكير بنجاح.'
              : 'Reminder scheduled.'
            : locale === 'ar'
              ? 'تم حفظ التذكير محليًا — إذن الإشعارات غير مفعّل (PERMISSION_DENIED).'
              : 'Saved locally — notification permission denied (PERMISSION_DENIED).',
        );
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleDismissReminder = (reminderId: string) =>
    runExclusive(async () => {
      if (!reminders) return;
      try {
        await reminders.dismissReminder(reminderId);
        await loadAll();
        onDataChanged?.();
        notifyOk(locale === 'ar' ? 'تم إغلاق التذكير.' : 'Reminder dismissed.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleArchiveJob = () =>
    runExclusive(async () => {
      if (!selectedJobId) return;
      try {
        await workCore.archiveJob(selectedJobId);
        setSelectedJobId(null);
        await loadAll();
        onDataChanged?.();
        notifyOk(
          locale === 'ar'
            ? 'تمت أرشفة الوظيفة مع الحفاظ على سجل الورديات والرواتب التاريخي.'
            : 'Job archived with shift & payroll history preserved.',
        );
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleClockInShift = (sh: ShiftRecord) =>
    runExclusive(async () => {
      try {
        await workCore.clockInShift(sh.id);
        await loadAll();
        onDataChanged?.();
        notifyOk(locale === 'ar' ? 'تم تسجيل حضور الوردية (Clock-In).' : 'Shift clocked in.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleCancelShift = (sh: ShiftRecord) =>
    runExclusive(async () => {
      try {
        await workCore.updateShiftStatus(sh.id, 'CANCELLED', 'Cancelled from calendar');
        await loadAll();
        onDataChanged?.();
        notifyOk(locale === 'ar' ? 'تم إلغاء الوردية مع توثيق حالتها.' : 'Shift marked cancelled.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleCreateJob = () =>
    runExclusive(async () => {
      try {
        const rateMinor = parseMajorToMinor(baseRateInput.trim() || '0', 2);
        const { job } = await workCore.createJob({
          bookId,
          titleEn: jobTitleInput.trim(),
          titleAr: jobTitleInput.trim(),
          employerName: employerInput.trim() || jobTitleInput.trim(),
          wageMode: undefined,
          colorHex: jobColorHex,
          initialRate: {
            effectiveFrom: '2026-01-01',
            wageMode,
            baseRateMinor: rateMinor,
            monthlySalaryMinor: wageMode === 'MONTHLY' || wageMode === 'MIXED' ? rateMinor : null,
            policy: {
              dailyThresholdMin: 480,
              weeklyThresholdMin: 2400,
              overtimeRateBps: 15000,
              overtimeMode: 'TOTAL_MULTIPLIER',
              conflictPolicy: 'DAILY_FIRST_NO_DOUBLE',
            },
          },
        } as Parameters<WorkCoreService['createJob']>[0]);
        setSelectedJobId(job.id);
        setJobTitleInput('');
        setEmployerInput('');
        setBaseRateInput('');
        await loadAll();
        onDataChanged?.();
        notifyOk(locale === 'ar' ? 'تم إنشاء الوظيفة وحفظ قاعدة الأجر.' : 'Job and initial pay rule saved.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleAddRateVersion = () =>
    runExclusive(async () => {
      if (!selectedJobId) return;
      try {
        const rateMinor = parseMajorToMinor(newRateInput.trim(), 2);
        await workCore.createPayRateVersion({
          jobId: selectedJobId,
          bookId,
          effectiveFrom: rateEffectiveFromInput.trim(),
          wageMode,
          baseRateMinor: rateMinor,
          monthlySalaryMinor: wageMode === 'MONTHLY' || wageMode === 'MIXED' ? rateMinor : null,
        });
        setNewRateInput('');
        await loadAll();
        notifyOk(
          locale === 'ar'
            ? 'تم حفظ إصدار أجر تاريخي جديد دون المساس بالفترات المعتمدة.'
            : 'Effective-dated pay rate version saved.',
        );
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleCreateTemplate = () =>
    runExclusive(async () => {
      if (!selectedJobId) return;
      try {
        const startMin = parseTimeToMinuteOfDay(tplStartInput);
        const durationMin = Number.parseInt(tplDurationInput.trim(), 10);
        const breakMin = Number.parseInt(tplBreakInput.trim() || '0', 10);
        const tpl = await workCore.createShiftTemplate({
          jobId: selectedJobId,
          nameEn: tplNameInput.trim(),
          nameAr: tplNameInput.trim(),
          abbreviation: tplAbbrInput.trim() || 'S',
          colorHex: jobColorHex,
          startLocalMin: startMin,
          durationMin,
          unpaidBreakMin: breakMin,
        });
        setSelectedTemplateId(tpl.id);
        setTplNameInput('');
        setTplAbbrInput('');
        await loadAll();
        notifyOk(locale === 'ar' ? 'تم حفظ قالب الوردية.' : 'Shift template saved.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleApplyFourOnFourOff = () =>
    runExclusive(async () => {
      if (!selectedJobId || !selectedTemplateId) return;
      try {
        const seq: readonly RotationSlot[] = buildFourOnFourOffSequence(selectedTemplateId);
        const monthEnd = formatLocalDate(calYear, calMonth, daysInMonth(calYear, calMonth));
        const monthStart = formatLocalDate(calYear, calMonth, 1);
        const rot = await workCore.createRotationPattern({
          jobId: selectedJobId,
          nameEn: '4-On / 4-Off',
          nameAr: 'دورة 4 عمل / 4 راحة',
          anchorDate: monthStart,
          startDate: monthStart,
          sequence: seq,
        });
        const res = await workCore.applyRotationPattern({
          bookId,
          jobId: selectedJobId,
          basePatternId: rot.id,
          rangeStart: monthStart,
          rangeEnd: monthEnd,
        });
        await loadAll();
        notifyOk(
          locale === 'ar'
            ? `تم توليد ${res.createdCount} وردية مع الحفاظ على ${res.preservedExceptionsCount} استثناء.`
            : `Generated ${res.createdCount} shifts (${res.preservedExceptionsCount} exceptions preserved).`,
        );
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleAddShift = () =>
    runExclusive(async () => {
      if (!selectedJobId) return;
      try {
        const startMin = parseTimeToMinuteOfDay(shiftStartInput);
        const endMin = parseTimeToMinuteOfDay(shiftEndInput);
        const breakMin = Number.parseInt(shiftBreakInput.trim() || '0', 10);
        await workCore.createShift({
          bookId,
          jobId: selectedJobId,
          localDate: selectedDate,
          startLocalMin: startMin,
          endLocalMin: endMin,
          plannedUnpaidBreakMin: breakMin,
          allowOverlap: true,
          overlapReason: 'User scheduled shift',
        });
        await loadAll();
        onDataChanged?.();
        notifyOk(
          locale === 'ar'
            ? 'تمت إضافة الوردية المخططة (المتوقع فقط دون تعديل السيولة).'
            : 'Planned shift added (Expected only; cash unchanged).',
        );
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleCompleteShift = (shift: ShiftRecord) =>
    runExclusive(async () => {
      try {
        await workCore.completeShift({
          shiftId: shift.id,
          actualStartUtc: shift.plannedStartUtc,
          actualEndUtc: shift.plannedEndUtc,
          actualUnpaidBreakMin: shift.plannedUnpaidBreakMin,
          actualPaidBreakMin: shift.plannedPaidBreakMin,
        });
        await loadAll();
        onDataChanged?.();
        notifyOk(
          locale === 'ar'
            ? 'تم اعتماد ساعات الوردية الفعلية (تحدّث المستحق فقط دون تغيير الرصيد النقدي).'
            : 'Shift completed (Earned updated; cash balance untouched).',
        );
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleLogLeave = (leaveTypeId: string) =>
    runExclusive(async () => {
      if (!selectedJobId) return;
      try {
        await workCore.recordLeaveEvent({
          bookId,
          jobId: selectedJobId,
          leaveTypeId,
          localDate: selectedDate,
          minutes: 480,
          status: 'TAKEN',
        });
        await loadAll();
        notifyOk(locale === 'ar' ? 'تم تسجيل الإجازة / الغياب.' : 'Leave / absence recorded.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleCreatePeriod = () =>
    runExclusive(async () => {
      if (!selectedJobId) return;
      try {
        const period = await payroll.createPayPeriod({
          bookId,
          jobId: selectedJobId,
          startDate: periodStartInput.trim(),
          endDate: periodEndInput.trim(),
        });
        setSelectedPeriodId(period.id);
        await loadAll();
        notifyOk(locale === 'ar' ? 'تم إنشاء فترة الراتب.' : 'Pay period created.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleAddAdjustment = () =>
    runExclusive(async () => {
      if (!selectedPeriodId) return;
      try {
        const amountMinor = parseMajorToMinor(adjAmountInput.trim(), 2);
        await payroll.addPeriodAdjustment({
          payPeriodId: selectedPeriodId,
          kind: adjKind,
          amountMinor,
          label: adjLabelInput.trim() || adjKind,
        });
        setAdjLabelInput('');
        setAdjAmountInput('');
        await loadAll();
        notifyOk(locale === 'ar' ? 'تم تسجيل البند الإضافي في فترة الراتب.' : 'Payroll adjustment added.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleFinalizePeriod = () =>
    runExclusive(async () => {
      if (!selectedPeriodId) return;
      try {
        await payroll.finalizePayPeriod({ payPeriodId: selectedPeriodId });
        await loadAll();
        onDataChanged?.();
        notifyOk(
          locale === 'ar'
            ? 'تم اعتماد فترة الراتب وتجميد قواعدها (المستحق معتمد دون تسجيل دخل نقدي).'
            : 'Pay period finalized and locked (no cash posted until received).',
        );
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleRecordReceipt = () =>
    runExclusive(async () => {
      if (!selectedJobId || !selectedAccountId || !selectedPeriodId) return;
      try {
        const amountMinor = parseMajorToMinor(receiptAmountInput.trim(), 2);
        const idemKey =
          receiptKeyInput.trim() ||
          `rcpt:${selectedPeriodId}:${receiptKind}:${amountMinor}:${selectedDate}`;
        const res = await payroll.recordPayReceipt({
          bookId,
          jobId: selectedJobId,
          depositAccountId: selectedAccountId,
          receiptKind,
          amountMinor,
          localDate: selectedDate,
          idempotencyKey: idemKey,
          allocations: [{ payPeriodId: selectedPeriodId, allocatedMinor: amountMinor }],
        });
        setReceiptAmountInput('');
        await loadAll();
        onDataChanged?.();
        notifyOk(
          res.deduplicated
            ? locale === 'ar'
              ? 'تم منع التكرار: هذه الدفعة مسجلة مسبقًا بقيد واحد فقط.'
              : 'Deduplicated: receipt already linked to a single ledger journal.'
            : locale === 'ar'
              ? 'تم تسجيل الاستلام النقدي وربطه بقيد متوازن واحد في الدفتر.'
              : 'Cash pay receipt linked to one balanced ledger journal.',
        );
      } catch (err) {
        notifyErr(err);
      }
    });

  const changeMonth = (delta: number) => {
    let nextMonth = calMonth + delta;
    let nextYear = calYear;
    if (nextMonth < 1) {
      nextMonth = 12;
      nextYear -= 1;
    } else if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    }
    setCalYear(nextYear);
    setCalMonth(nextMonth);
    setSelectedDate(formatLocalDate(nextYear, nextMonth, 1));
  };

  const jumpToToday = () => {
    const t = getTodayLocalDate();
    const [y, m] = t.split('-').map(Number);
    if (y && m) {
      setCalYear(y);
      setCalMonth(m);
      setSelectedDate(t);
    }
  };

  const orderedWeekdays = useMemo(
    () => getOrderedWeekdays(weekStartsOn, locale),
    [weekStartsOn, locale],
  );
  const leadingBlanks = useMemo(
    () => leadingBlankCellsForMonth(calYear, calMonth, weekStartsOn),
    [calYear, calMonth, weekStartsOn],
  );

  // Live overnight & paid hours preview (U07)
  const shiftPreviewText = useMemo(() => {
    try {
      const startMin = parseTimeToMinuteOfDay(shiftStartInput);
      const endMin = parseTimeToMinuteOfDay(shiftEndInput);
      const breakMin = Number.parseInt(shiftBreakInput.trim() || '0', 10);
      if (Number.isNaN(breakMin) || breakMin < 0) {
        return locale === 'ar' ? 'قيمة الاستراحة غير صالحة.' : 'Invalid break minutes.';
      }
      const crossesMidnight = endMin <= startMin;
      const totalMin = crossesMidnight ? 1440 - startMin + endMin : endMin - startMin;
      const paidMin = totalMin - breakMin;
      if (paidMin <= 0) {
        return locale === 'ar'
          ? 'الاستراحة أكبر من أو تساوي مدة الوردية.'
          : 'Unpaid break exceeds shift duration.';
      }
      const paidHrs = (paidMin / 60).toFixed(1);
      if (locale === 'ar') {
        return crossesMidnight
          ? `${shiftStartInput.trim()} ← ${shiftEndInput.trim()} (تمتد لليوم التالي) • الصافي المدفوع: ${paidHrs} ساعة`
          : `${shiftStartInput.trim()} ← ${shiftEndInput.trim()} • الصافي المدفوع: ${paidHrs} ساعة`;
      }
      return crossesMidnight
        ? `${shiftStartInput.trim()} → ${shiftEndInput.trim()} (next day) • Paid: ${paidHrs}h`
        : `${shiftStartInput.trim()} → ${shiftEndInput.trim()} • Paid: ${paidHrs}h`;
    } catch {
      return locale === 'ar' ? 'أدخل الوقت بصيغة HH:MM (مثال 15:00)' : 'Use HH:MM format (e.g. 15:00)';
    }
  }, [locale, shiftBreakInput, shiftEndInput, shiftStartInput]);

  return (
    <ScreenShell testID="screen-work">
      {/* Top KPI Card: Strict Separation between Expected, Earned, Received Cash, Outstanding */}
      <View style={styles.heroCard}>
        <Text testID="screen-work-title" style={[styles.heroTitle, { textAlign: align, writingDirection: writingDir }]}>
          {locale === 'ar' ? 'العمل والورديات والرواتب' : 'Work, Shifts & Payroll'}
        </Text>
        <View style={[styles.kpiGrid, { flexDirection: rowDir }]}>
          <View style={styles.kpiItem}>
            <Text style={styles.kpiLabel}>{locale === 'ar' ? 'المتوقع' : 'Expected'}</Text>
            <Text testID="work-kpi-expected" style={styles.kpiValue}>
              {fmt(periodSummary?.calculation.expected.netMinor ?? 0)}
            </Text>
          </View>
          <View style={styles.kpiItem}>
            <Text style={styles.kpiLabel}>{locale === 'ar' ? 'المستحق' : 'Earned'}</Text>
            <Text testID="work-kpi-earned" style={styles.kpiValue}>
              {fmt(periodSummary?.calculation.payableNetMinor ?? 0)}
            </Text>
          </View>
          <View style={styles.kpiItem}>
            <Text style={styles.kpiLabel}>{locale === 'ar' ? 'المستلم فعليًا' : 'Received'}</Text>
            <Text testID="work-kpi-received" style={styles.kpiValue}>
              {fmt(periodSummary?.calculation.receivedMinor ?? 0)}
            </Text>
          </View>
          <View style={styles.kpiItem}>
            <Text style={styles.kpiLabel}>{locale === 'ar' ? 'المتبقي' : 'Outstanding'}</Text>
            <Text testID="work-kpi-outstanding" style={styles.kpiValue}>
              {fmt(periodSummary?.calculation.outstandingMinor ?? 0)}
            </Text>
          </View>
        </View>

        {/* Sub-tabs */}
        <View style={[styles.segmentRow, { flexDirection: rowDir }]}>
          <View testID="work-section-calendar" style={styles.segmentWrap}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setSection('calendar')}
              style={[styles.segmentBtn, section === 'calendar' && styles.segmentBtnActive]}
            >
              <Text style={[styles.segmentText, section === 'calendar' && styles.segmentTextActive]}>
                {locale === 'ar' ? 'التقويم' : 'Calendar'}
              </Text>
            </Pressable>
          </View>
          <View testID="work-section-jobs" style={styles.segmentWrap}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setSection('jobs')}
              style={[styles.segmentBtn, section === 'jobs' && styles.segmentBtnActive]}
            >
              <Text style={[styles.segmentText, section === 'jobs' && styles.segmentTextActive]}>
                {locale === 'ar' ? 'الوظائف' : 'Jobs'}
              </Text>
            </Pressable>
          </View>
          <View testID="work-section-payroll" style={styles.segmentWrap}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setSection('payroll')}
              style={[styles.segmentBtn, section === 'payroll' && styles.segmentBtnActive]}
            >
              <Text style={[styles.segmentText, section === 'payroll' && styles.segmentTextActive]}>
                {locale === 'ar' ? 'الرواتب' : 'Payroll'}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>

      {feedback !== null && (
        <View
          testID={feedback.ok ? 'work-feedback-ok' : 'work-feedback-error'}
          style={[styles.feedbackBox, feedback.ok ? styles.feedbackOk : styles.feedbackErr]}
        >
          <Text style={[styles.feedbackText, { textAlign: align, writingDirection: writingDir }]}>
            {feedback.text}
          </Text>
        </View>
      )}

      {/* Active Job Switcher */}
      {jobs.length > 0 && (
        <View style={[styles.chipRow, { flexDirection: rowDir }]}>
          {jobs.map((j) => (
            <Pressable
              key={j.id}
              accessibilityRole="button"
              onPress={() => setSelectedJobId(j.id)}
              style={[
                styles.jobChip,
                { borderColor: j.colorHex },
                j.id === selectedJobId && { backgroundColor: j.colorHex },
              ]}
            >
              <Text
                style={[
                  styles.jobChipText,
                  j.id === selectedJobId && { color: LIGHT_PALETTE.onAccent },
                ]}
              >
                {j.iconGlyph} {j.titleAr}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      {/* SECTION 1: TRUE WEEKDAY-ALIGNED VISUAL SHIFT CALENDAR & SHIFTS */}
      {section === 'calendar' && (
        <>
          <View style={styles.card}>
            <View style={[styles.monthHeader, { flexDirection: rowDir }]}>
              <View testID="work-month-prev">
                <Pressable onPress={() => changeMonth(-1)} style={styles.smallBtn}>
                  <Text style={styles.smallBtnText}>{locale === 'ar' ? '›' : '‹'}</Text>
                </Pressable>
              </View>
              <Text testID="work-month-label" style={styles.heading}>
                {formatMonthYearLabel(calYear, calMonth, locale)}
              </Text>
              <View testID="work-month-next">
                <Pressable onPress={() => changeMonth(1)} style={styles.smallBtn}>
                  <Text style={styles.smallBtnText}>{locale === 'ar' ? '‹' : '›'}</Text>
                </Pressable>
              </View>
              <Pressable
                testID="work-month-today"
                accessibilityRole="button"
                onPress={jumpToToday}
                style={styles.todayBtn}
              >
                <Text style={styles.todayBtnText}>{locale === 'ar' ? 'اليوم' : 'Today'}</Text>
              </Pressable>
            </View>

            {/* Weekday Column Headers matching weekStartsOn */}
            <View
              testID="work-calendar-weekdays"
              style={[styles.weekdayRow, { flexDirection: rowDir }]}
            >
              {orderedWeekdays.map((wd) => (
                <View key={wd.dayIndex} style={styles.weekdayCell}>
                  <Text style={styles.weekdayText}>{wd.shortLabel}</Text>
                </View>
              ))}
            </View>

            {/* True 7-Column Calendar Grid with exact leading blank cells */}
            <View
              testID="work-calendar-grid"
              style={[styles.calendarGrid, { flexDirection: rowDir }]}
            >
              {Array.from({ length: leadingBlanks }).map((_, idx) => (
                <View
                  key={`blank-${calYear}-${calMonth}-${idx}`}
                  testID={`work-calendar-blank-${idx}`}
                  style={styles.dayCellBlank}
                />
              ))}
              {calendarCells.map((cell) => {
                const isSelected = cell.localDate === selectedDate;
                const isToday = cell.localDate === todayLocal;
                const firstShift = cell.shifts[0];
                const badgeColor = firstShift?.customColorHex ?? activeJob?.colorHex ?? '#6D28D9';
                const badgeText = firstShift
                  ? firstShift.customLabel ?? (firstShift.status === 'COMPLETED' ? '✓' : 'W')
                  : cell.leaves.length > 0
                    ? 'L'
                    : '';
                const extraCount = cell.shifts.length > 1 ? cell.shifts.length - 1 : 0;
                return (
                  <View key={cell.localDate} style={styles.daySlot}>
                    <Pressable
                      testID={`work-cal-day-${cell.localDate}`}
                      accessibilityRole="button"
                      onPress={() => setSelectedDate(cell.localDate)}
                      style={[
                        styles.dayCell,
                        isToday && !isSelected && styles.dayCellToday,
                        isSelected && styles.dayCellSelected,
                      ]}
                    >
                      <Text
                        style={[
                          styles.dayNum,
                          isToday && !isSelected && styles.dayNumToday,
                          isSelected && styles.dayNumSelected,
                        ]}
                      >
                        {cell.dayOfMonth}
                      </Text>
                      {badgeText !== '' && (
                        <View style={[styles.dayBadge, { backgroundColor: badgeColor }]}>
                          <Text style={styles.dayBadgeText}>
                            {extraCount > 0 ? `${badgeText}+${extraCount}` : badgeText}
                          </Text>
                        </View>
                      )}
                    </Pressable>
                  </View>
                );
              })}
            </View>

            {/* Compact Legend */}
            <View style={[styles.legendRow, { flexDirection: rowDir }]}>
              <Text style={styles.legendText}>
                {locale === 'ar'
                  ? '● إطار أخضر: اليوم  •  بنفسجي: محدد  •  W: وردية  •  ✓: مكتملة  •  L: إجازة'
                  : '● Teal border: Today  •  Purple: Selected  •  W: Shift  •  ✓: Done  •  L: Leave'}
              </Text>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={[styles.heading, { textAlign: align, writingDirection: writingDir }]}>
              {locale === 'ar' ? `وردية يوم ${selectedDate}` : `Shift on ${selectedDate}`}
            </Text>
            <View style={[styles.row, { flexDirection: rowDir }]}>
              <View style={styles.half}>
                <LabeledField
                  label={locale === 'ar' ? 'وقت البداية' : 'Start Time'}
                  value={shiftStartInput}
                  onChangeText={setShiftStartInput}
                  placeholder="15:00"
                  locale={locale}
                  testID="work-shift-start-input"
                />
              </View>
              <View style={styles.half}>
                <LabeledField
                  label={locale === 'ar' ? 'وقت النهاية' : 'End Time'}
                  value={shiftEndInput}
                  onChangeText={setShiftEndInput}
                  placeholder="07:00"
                  locale={locale}
                  testID="work-shift-end-input"
                />
              </View>
            </View>
            <LabeledField
              label={locale === 'ar' ? 'الاستراحة غير المدفوعة' : 'Unpaid Break'}
              unit={locale === 'ar' ? 'دقيقة' : 'min'}
              value={shiftBreakInput}
              onChangeText={setShiftBreakInput}
              keyboardType="number-pad"
              placeholder="60"
              locale={locale}
              testID="work-shift-break-input"
            />
            <View testID="work-shift-preview" style={styles.previewPill}>
              <Text style={[styles.previewPillText, { textAlign: align, writingDirection: writingDir }]}>
                {shiftPreviewText}
              </Text>
            </View>

            {!selectedJobId && (
              <View testID="work-no-job-hint" style={styles.hintBanner}>
                <Text style={[styles.hintText, { textAlign: align, writingDirection: writingDir }]}>
                  {locale === 'ar'
                    ? 'أنشئ وظيفة في تبويب «الوظائف» أولًا لتفعيل إضافة الورديات.'
                    : 'Create a job in the Jobs tab first to enable adding shifts.'}
                </Text>
                <Pressable
                  testID="work-go-jobs-btn"
                  onPress={() => setSection('jobs')}
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>
                    {locale === 'ar' ? 'الانتقال إلى الوظائف' : 'Go to Jobs'}
                  </Text>
                </Pressable>
              </View>
            )}

            <View testID="work-add-shift-btn">
              <Pressable
                accessibilityRole="button"
                disabled={busy || !selectedJobId}
                onPress={() => void handleAddShift()}
                style={[styles.button, (busy || !selectedJobId) && styles.buttonDisabled]}
              >
                <Text style={styles.buttonText}>
                  {locale === 'ar' ? 'إضافة وردية (تدعم الليلي)' : 'Add Shift (Overnight Ready)'}
                </Text>
              </Pressable>
            </View>

            {selectedDayCell && selectedDayCell.shifts.length > 0 && (
              <View testID="work-day-shifts-list" style={styles.listGap}>
                {selectedDayCell.shifts.map((sh) => {
                  const paidMin =
                    sh.status === 'COMPLETED' && sh.actualDurationMin !== null
                      ? sh.actualDurationMin - (sh.actualUnpaidBreakMin ?? 0)
                      : sh.plannedDurationMin - sh.plannedUnpaidBreakMin;
                  return (
                    <View key={sh.id} style={styles.infoBox}>
                      <Text style={[styles.detail, { textAlign: align }]}>
                        {sh.status} | {locale === 'ar' ? 'مدفوع:' : 'Paid:'} {paidMin}m (
                        {(paidMin / 60).toFixed(2)}h)
                      </Text>
                      {sh.status !== 'COMPLETED' && sh.status !== 'CANCELLED' && (
                        <View style={styles.listGap}>
                          <View testID="work-complete-shift-btn">
                            <Pressable
                              accessibilityRole="button"
                              disabled={busy}
                              onPress={() => void handleCompleteShift(sh)}
                              style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
                            >
                              <Text style={styles.secondaryBtnText}>
                                {locale === 'ar'
                                  ? 'تأكيد الساعات الفعلية (إكمال)'
                                  : 'Confirm Actual Hours (Complete)'}
                              </Text>
                            </Pressable>
                          </View>
                          <View style={[styles.row, { flexDirection: rowDir }]}>
                            {sh.status === 'PLANNED' && (
                              <Pressable
                                testID="work-clockin-shift-btn"
                                accessibilityRole="button"
                                disabled={busy}
                                onPress={() => void handleClockInShift(sh)}
                                style={[styles.half, styles.miniBtn, busy && styles.buttonDisabled]}
                              >
                                <Text style={styles.miniBtnText}>
                                  {locale === 'ar' ? 'تسجيل حضور' : 'Clock In'}
                                </Text>
                              </Pressable>
                            )}
                            <Pressable
                              testID="work-cancel-shift-btn"
                              accessibilityRole="button"
                              disabled={busy}
                              onPress={() => void handleCancelShift(sh)}
                              style={[styles.half, styles.miniBtn, busy && styles.buttonDisabled]}
                            >
                              <Text style={styles.miniBtnText}>
                                {locale === 'ar' ? 'إلغاء الوردية' : 'Cancel Shift'}
                              </Text>
                            </Pressable>
                          </View>
                        </View>
                      )}
                    </View>
                  );
                })}
              </View>
            )}

            {leaveBalances.length > 0 && (
              <View style={styles.listGap}>
                <Text style={[styles.subHeading, { textAlign: align }]}>
                  {locale === 'ar' ? 'أرصدة الإجازات والغياب' : 'Leave & Absence Balances'}
                </Text>
                {leaveBalances.map((lb) => (
                  <View key={lb.leaveType.id} style={styles.leaveRow}>
                    <Text style={styles.detail}>
                      {lb.leaveType.nameAr}: {Math.round(lb.usedMinutes / 480)} /{' '}
                      {Math.round(lb.leaveType.annualQuotaMin / 480)}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => void handleLogLeave(lb.leaveType.id)}
                      style={styles.smallBtn}
                    >
                      <Text style={styles.smallBtnText}>
                        {locale === 'ar' ? '+ يوم' : '+ Day'}
                      </Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            )}

            {reminders !== undefined && (
              <View style={styles.listGap}>
                <Text style={[styles.subHeading, { textAlign: align }]}>
                  {locale === 'ar'
                    ? `تذكيرات الورديات (${reminderList.length})`
                    : `Shift Reminders (${reminderList.length})`}
                </Text>
                <View testID="work-add-reminder-btn">
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => void handleAddShiftReminder()}
                    style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {locale === 'ar'
                        ? `إضافة تذكير ليوم ${selectedDate}`
                        : `Add Reminder for ${selectedDate}`}
                    </Text>
                  </Pressable>
                </View>
                {reminderList.slice(0, 3).map((r) => (
                  <View key={r.id} style={[styles.leaveRow, { flexDirection: rowDir }]}>
                    <Text testID="work-reminder-item" style={[styles.detail, styles.half]}>
                      {`${r.titleAr} — ${r.status}`}
                    </Text>
                    <Pressable
                      testID={`work-dismiss-reminder-${r.id}`}
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => void handleDismissReminder(r.id)}
                      style={styles.smallBtn}
                    >
                      <Text style={styles.smallBtnText}>
                        {locale === 'ar' ? 'إغلاق' : 'Dismiss'}
                      </Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            )}
          </View>
        </>
      )}

      {/* SECTION 2: JOBS, EFFECTIVE-DATED RATES, TEMPLATES & ROTATIONS */}
      {section === 'jobs' && (
        <>
          <View style={styles.card}>
            <Text style={[styles.heading, { textAlign: align }]}>
              {locale === 'ar' ? 'إضافة وظيفة وجهة عمل' : 'Add Job & Employer'}
            </Text>
            <LabeledField
              label={locale === 'ar' ? 'المسمى الوظيفي' : 'Job Title'}
              required
              value={jobTitleInput}
              onChangeText={setJobTitleInput}
              placeholder={locale === 'ar' ? 'مثال: تمريض / مبيعات' : 'e.g. Nursing / Sales'}
              locale={locale}
              testID="work-job-title-input"
            />
            <LabeledField
              label={locale === 'ar' ? 'جهة العمل / صاحب العمل' : 'Employer Name'}
              value={employerInput}
              onChangeText={setEmployerInput}
              placeholder={locale === 'ar' ? 'اسم الشركة أو المستشفى' : 'Company or hospital'}
              locale={locale}
              testID="work-job-employer-input"
            />
            <View style={[styles.segmentRow, { flexDirection: rowDir }]}>
              <View testID="work-wage-hourly" style={styles.segmentWrap}>
                <Pressable
                  onPress={() => setWageMode('HOURLY')}
                  style={[styles.miniBtn, wageMode === 'HOURLY' && styles.miniBtnActive]}
                >
                  <Text style={styles.miniBtnText}>{locale === 'ar' ? 'بالساعة' : 'Hourly'}</Text>
                </Pressable>
              </View>
              <View testID="work-wage-daily" style={styles.segmentWrap}>
                <Pressable
                  onPress={() => setWageMode('DAILY')}
                  style={[styles.miniBtn, wageMode === 'DAILY' && styles.miniBtnActive]}
                >
                  <Text style={styles.miniBtnText}>{locale === 'ar' ? 'باليوم' : 'Daily'}</Text>
                </Pressable>
              </View>
              <View testID="work-wage-monthly" style={styles.segmentWrap}>
                <Pressable
                  onPress={() => setWageMode('MONTHLY')}
                  style={[styles.miniBtn, wageMode === 'MONTHLY' && styles.miniBtnActive]}
                >
                  <Text style={styles.miniBtnText}>{locale === 'ar' ? 'شهري' : 'Monthly'}</Text>
                </Pressable>
              </View>
            </View>
            <LabeledField
              label={
                wageMode === 'HOURLY'
                  ? locale === 'ar'
                    ? 'الأجر بالساعة'
                    : 'Hourly Rate'
                  : wageMode === 'DAILY'
                    ? locale === 'ar'
                      ? 'الأجر اليومي'
                      : 'Daily Rate'
                    : locale === 'ar'
                      ? 'الراتب الشهري'
                      : 'Monthly Salary'
              }
              unit={currency}
              value={baseRateInput}
              onChangeText={setBaseRateInput}
              keyboardType="decimal-pad"
              placeholder={wageMode === 'MONTHLY' ? '6000' : '25'}
              locale={locale}
              testID="work-job-rate-input"
            />
            <View style={[styles.swatchRow, { flexDirection: rowDir }]}>
              {COLOR_SWATCHES.map((hex) => (
                <Pressable
                  key={hex}
                  onPress={() => setJobColorHex(hex)}
                  style={[
                    styles.swatch,
                    { backgroundColor: hex },
                    jobColorHex === hex && styles.swatchSelected,
                  ]}
                />
              ))}
            </View>
            <View testID="work-create-job-btn">
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void handleCreateJob()}
                style={[styles.button, busy && styles.buttonDisabled]}
              >
                <Text style={styles.buttonText}>
                  {locale === 'ar' ? 'حفظ الوظيفة' : 'Save Job'}
                </Text>
              </Pressable>
            </View>
          </View>

          {selectedJobId && (
            <>
              <View style={styles.card}>
                <Text style={[styles.heading, { textAlign: align }]}>
                  {locale === 'ar' ? 'تحديث الأجر بتاريخ سريان جديد' : 'Add Effective-Dated Pay Rate'}
                </Text>
                <LabeledField
                  label={locale === 'ar' ? 'تاريخ بدء السريان' : 'Effective From'}
                  value={rateEffectiveFromInput}
                  onChangeText={setRateEffectiveFromInput}
                  placeholder="2027-01-01"
                  locale={locale}
                  testID="work-rate-effective-input"
                />
                <LabeledField
                  label={locale === 'ar' ? 'الأجر الجديد' : 'New Rate Amount'}
                  unit={currency}
                  value={newRateInput}
                  onChangeText={setNewRateInput}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  locale={locale}
                  testID="work-rate-new-amount-input"
                />
                <View testID="work-add-rate-version-btn">
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => void handleAddRateVersion()}
                    style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {locale === 'ar' ? 'حفظ إصدار أجر جديد' : 'Save Rate Version'}
                    </Text>
                  </Pressable>
                </View>
                <Pressable
                  testID="work-archive-job-btn"
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void handleArchiveJob()}
                  style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
                >
                  <Text style={styles.secondaryBtnText}>
                    {locale === 'ar' ? 'أرشفة الوظيفة المحددة' : 'Archive Selected Job'}
                  </Text>
                </Pressable>
              </View>

              <View style={styles.card}>
                <Text style={[styles.heading, { textAlign: align }]}>
                  {locale === 'ar' ? 'قوالب الورديات والدورات المتكررة' : 'Shift Templates & Rotations'}
                </Text>
                <LabeledField
                  label={locale === 'ar' ? 'اسم القالب' : 'Template Name'}
                  value={tplNameInput}
                  onChangeText={setTplNameInput}
                  placeholder={locale === 'ar' ? 'مثال: ليلي 16 ساعة' : 'e.g. Night 16h'}
                  locale={locale}
                  testID="work-tpl-name-input"
                />
                <View style={[styles.row, { flexDirection: rowDir }]}>
                  <View style={styles.half}>
                    <LabeledField
                      label={locale === 'ar' ? 'الاختصار' : 'Abbreviation'}
                      value={tplAbbrInput}
                      onChangeText={setTplAbbrInput}
                      placeholder="N"
                      locale={locale}
                      testID="work-tpl-abbr-input"
                    />
                  </View>
                  <View style={styles.half}>
                    <LabeledField
                      label={locale === 'ar' ? 'البداية' : 'Start Time'}
                      value={tplStartInput}
                      onChangeText={setTplStartInput}
                      placeholder="15:00"
                      locale={locale}
                      testID="work-tpl-start-input"
                    />
                  </View>
                </View>
                <View style={[styles.row, { flexDirection: rowDir }]}>
                  <View style={styles.half}>
                    <LabeledField
                      label={locale === 'ar' ? 'المدة' : 'Duration'}
                      unit={locale === 'ar' ? 'د' : 'm'}
                      value={tplDurationInput}
                      onChangeText={setTplDurationInput}
                      keyboardType="number-pad"
                      placeholder="960"
                      locale={locale}
                      testID="work-tpl-duration-input"
                    />
                  </View>
                  <View style={styles.half}>
                    <LabeledField
                      label={locale === 'ar' ? 'الاستراحة' : 'Break'}
                      unit={locale === 'ar' ? 'د' : 'm'}
                      value={tplBreakInput}
                      onChangeText={setTplBreakInput}
                      keyboardType="number-pad"
                      placeholder="60"
                      locale={locale}
                      testID="work-tpl-break-input"
                    />
                  </View>
                </View>
                <View testID="work-create-template-btn">
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => void handleCreateTemplate()}
                    style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {locale === 'ar' ? 'حفظ القالب' : 'Save Template'}
                    </Text>
                  </Pressable>
                </View>

                {templates.map((t) => (
                  <View key={t.id} style={styles.infoBox}>
                    <Text style={[styles.detail, { textAlign: align }]}>
                      [{t.abbreviation}] {t.nameAr} — {formatMinuteOfDay(t.startLocalMin)} ({t.durationMin}m / break {t.unpaidBreakMin}m)
                    </Text>
                  </View>
                ))}

                {selectedTemplateId && (
                  <View testID="work-apply-rotation-btn">
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => void handleApplyFourOnFourOff()}
                      style={[styles.button, busy && styles.buttonDisabled]}
                    >
                      <Text style={styles.buttonText}>
                        {locale === 'ar'
                          ? 'تطبيق دورة 4 عمل / 4 راحة على الشهر'
                          : 'Apply 4-On / 4-Off Rotation'}
                      </Text>
                    </Pressable>
                  </View>
                )}
              </View>
            </>
          )}
        </>
      )}

      {/* SECTION 3: PAYROLL PERIODS, FINALIZATION & CASH RECEIPT LINK */}
      {section === 'payroll' && (
        <>
          <View style={styles.card}>
            <Text style={[styles.heading, { textAlign: align }]}>
              {locale === 'ar' ? 'فترات الرواتب والتفصيل' : 'Pay Periods & Breakdown'}
            </Text>
            <View style={[styles.row, { flexDirection: rowDir }]}>
              <View style={styles.half}>
                <LabeledField
                  label={locale === 'ar' ? 'من تاريخ' : 'Start Date'}
                  value={periodStartInput}
                  onChangeText={setPeriodStartInput}
                  placeholder="2026-12-01"
                  locale={locale}
                  testID="work-period-start-input"
                />
              </View>
              <View style={styles.half}>
                <LabeledField
                  label={locale === 'ar' ? 'إلى تاريخ' : 'End Date'}
                  value={periodEndInput}
                  onChangeText={setPeriodEndInput}
                  placeholder="2026-12-31"
                  locale={locale}
                  testID="work-period-end-input"
                />
              </View>
            </View>
            <View testID="work-create-period-btn">
              <Pressable
                accessibilityRole="button"
                disabled={busy || !selectedJobId}
                onPress={() => void handleCreatePeriod()}
                style={[styles.button, (busy || !selectedJobId) && styles.buttonDisabled]}
              >
                <Text style={styles.buttonText}>
                  {locale === 'ar' ? 'إنشاء فترة راتب' : 'Create Pay Period'}
                </Text>
              </Pressable>
            </View>

            {periods.length > 0 && periodSummary && (
              <View testID="work-period-breakdown" style={styles.infoBox}>
                <Text style={[styles.subHeading, { textAlign: align }]}>
                  {periodSummary.period.startDate} → {periodSummary.period.endDate} (
                  {periodSummary.period.status})
                </Text>
                <Text style={[styles.detail, { textAlign: align }]}>
                  {locale === 'ar' ? 'أساسي المستحق:' : 'Earned Base:'}{' '}
                  {fmt(periodSummary.calculation.earned.basePayMinor)}
                </Text>
                <Text style={[styles.detail, { textAlign: align }]}>
                  {locale === 'ar' ? 'الساعات الإضافية:' : 'Overtime:'}{' '}
                  {fmt(periodSummary.calculation.earned.overtimePayMinor)}
                </Text>
                <Text style={[styles.detail, { textAlign: align }]}>
                  {locale === 'ar' ? 'البدلات والمكافآت:' : 'Allowances & Bonuses:'}{' '}
                  {fmt(
                    periodSummary.calculation.earned.ruleAllowancesMinor +
                      periodSummary.calculation.earned.manualAllowancesMinor +
                      periodSummary.calculation.earned.bonusesMinor,
                  )}
                </Text>
                <Text style={[styles.detail, { textAlign: align }]}>
                  {locale === 'ar' ? 'الخصومات:' : 'Deductions:'}{' '}
                  {fmt(periodSummary.calculation.earned.deductionsMinor)}
                </Text>
                {periodSummary.calculation.overpaymentCreditMinor > 0 && (
                  <Text style={[styles.detail, { textAlign: align }]}>
                    {locale === 'ar' ? 'فائض دفعة:' : 'Overpayment Credit:'}{' '}
                    {fmt(periodSummary.calculation.overpaymentCreditMinor)}
                  </Text>
                )}

                {periodSummary.period.status === 'OPEN' && (
                  <View testID="work-finalize-period-btn">
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => void handleFinalizePeriod()}
                      style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
                    >
                      <Text style={styles.secondaryBtnText}>
                        {locale === 'ar' ? 'اعتماد الفترة وتجميد الحساب' : 'Finalize Pay Period'}
                      </Text>
                    </Pressable>
                  </View>
                )}
              </View>
            )}
          </View>

          {selectedPeriodId && (
            <>
              <View style={styles.card}>
                <Text style={[styles.heading, { textAlign: align }]}>
                  {locale === 'ar' ? 'بدلات ومكافآت وخصومات' : 'Allowances, Bonuses & Deductions'}
                </Text>
                <View style={styles.segmentRow}>
                  <View testID="work-adj-allowance" style={styles.segmentWrap}>
                    <Pressable
                      onPress={() => setAdjKind('ALLOWANCE')}
                      style={[styles.miniBtn, adjKind === 'ALLOWANCE' && styles.miniBtnActive]}
                    >
                      <Text style={styles.miniBtnText}>{locale === 'ar' ? 'بدل' : 'Allowance'}</Text>
                    </Pressable>
                  </View>
                  <View testID="work-adj-bonus" style={styles.segmentWrap}>
                    <Pressable
                      onPress={() => setAdjKind('BONUS')}
                      style={[styles.miniBtn, adjKind === 'BONUS' && styles.miniBtnActive]}
                    >
                      <Text style={styles.miniBtnText}>{locale === 'ar' ? 'مكافأة' : 'Bonus'}</Text>
                    </Pressable>
                  </View>
                  <View testID="work-adj-deduction" style={styles.segmentWrap}>
                    <Pressable
                      onPress={() => setAdjKind('DEDUCTION')}
                      style={[styles.miniBtn, adjKind === 'DEDUCTION' && styles.miniBtnActive]}
                    >
                      <Text style={styles.miniBtnText}>{locale === 'ar' ? 'خصم' : 'Deduction'}</Text>
                    </Pressable>
                  </View>
                </View>
                <LabeledField
                  label={locale === 'ar' ? 'وصف البند' : 'Adjustment Description'}
                  value={adjLabelInput}
                  onChangeText={setAdjLabelInput}
                  placeholder={locale === 'ar' ? 'مثال: بدل انتقال' : 'e.g. Commute Allowance'}
                  locale={locale}
                  testID="work-adj-label-input"
                />
                <LabeledField
                  label={locale === 'ar' ? 'المبلغ' : 'Amount'}
                  unit={currency}
                  value={adjAmountInput}
                  onChangeText={setAdjAmountInput}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  locale={locale}
                  testID="work-adj-amount-input"
                />
                <View testID="work-add-adj-btn">
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => void handleAddAdjustment()}
                    style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {locale === 'ar' ? 'إضافة البند' : 'Add Adjustment'}
                    </Text>
                  </Pressable>
                </View>
              </View>

              <View style={styles.card}>
                <Text style={[styles.heading, { textAlign: align }]}>
                  {locale === 'ar' ? 'استلام الراتب / السلف / الدفعات الجزئية' : 'Record Pay Receipt / Advance'}
                </Text>
                <View style={[styles.segmentRow, { flexDirection: rowDir }]}>
                  <View testID="work-receipt-advance" style={styles.segmentWrap}>
                    <Pressable
                      onPress={() => setReceiptKind('ADVANCE')}
                      style={[styles.miniBtn, receiptKind === 'ADVANCE' && styles.miniBtnActive]}
                    >
                      <Text style={styles.miniBtnText}>{locale === 'ar' ? 'سلفة' : 'Advance'}</Text>
                    </Pressable>
                  </View>
                  <View testID="work-receipt-partial" style={styles.segmentWrap}>
                    <Pressable
                      onPress={() => setReceiptKind('PARTIAL')}
                      style={[styles.miniBtn, receiptKind === 'PARTIAL' && styles.miniBtnActive]}
                    >
                      <Text style={styles.miniBtnText}>{locale === 'ar' ? 'دفعة جزئية' : 'Partial'}</Text>
                    </Pressable>
                  </View>
                  <View testID="work-receipt-salary" style={styles.segmentWrap}>
                    <Pressable
                      onPress={() => setReceiptKind('SALARY')}
                      style={[styles.miniBtn, receiptKind === 'SALARY' && styles.miniBtnActive]}
                    >
                      <Text style={styles.miniBtnText}>{locale === 'ar' ? 'راتب' : 'Salary'}</Text>
                    </Pressable>
                  </View>
                </View>
                <LabeledField
                  label={locale === 'ar' ? 'المبلغ المستلم فعليًا' : 'Actual Amount Received'}
                  unit={currency}
                  value={receiptAmountInput}
                  onChangeText={setReceiptAmountInput}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  locale={locale}
                  testID="work-receipt-amount-input"
                />
                <LabeledField
                  label={locale === 'ar' ? 'مرجع منع التكرار (اختياري)' : 'Idempotency Key (optional)'}
                  value={receiptKeyInput}
                  onChangeText={setReceiptKeyInput}
                  placeholder={locale === 'ar' ? 'اختياري' : 'Optional'}
                  locale={locale}
                  testID="work-receipt-key-input"
                />
                {accounts.length === 0 && (
                  <Text style={[styles.detail, { textAlign: align }]}>
                    {locale === 'ar'
                      ? 'أضف حسابًا نقديًا في تبويب المال أولًا لتسجيل الاستلام.'
                      : 'Create a liquid account in Finance first to receive pay.'}
                  </Text>
                )}
                <View testID="work-record-receipt-btn">
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy || !selectedAccountId}
                    onPress={() => void handleRecordReceipt()}
                    style={[styles.button, (busy || !selectedAccountId) && styles.buttonDisabled]}
                  >
                    <Text style={styles.buttonText}>
                      {locale === 'ar' ? 'تأكيد الاستلام وربطه بالدفتر' : 'Confirm Receipt & Post to Ledger'}
                    </Text>
                  </Pressable>
                </View>
              </View>
            </>
          )}
        </>
      )}
    </ScreenShell>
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
    paddingBottom: 40,
  },
  heroCard: {
    backgroundColor: LIGHT_PALETTE.workAccent,
    borderRadius: RADIUS.lg,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  heroTitle: {
    fontSize: TYPOGRAPHY.titleSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.onAccent,
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.xs,
  },
  kpiItem: {
    width: '48%',
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: RADIUS.md,
    padding: SPACING.sm,
  },
  kpiLabel: {
    fontSize: 12,
    color: LIGHT_PALETTE.onAccent,
    opacity: 0.9,
  },
  kpiValue: {
    fontSize: 16,
    fontWeight: '700',
    color: LIGHT_PALETTE.onAccent,
    fontVariant: ['tabular-nums'],
  },
  segmentRow: {
    flexDirection: 'row',
    gap: SPACING.xs,
  },
  segmentWrap: {
    flex: 1,
  },
  segmentBtn: {
    minHeight: 44,
    borderRadius: RADIUS.md,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xs,
  },
  segmentBtnActive: {
    backgroundColor: LIGHT_PALETTE.surface,
  },
  segmentText: {
    fontWeight: '700',
    fontSize: 13,
    color: LIGHT_PALETTE.onAccent,
  },
  segmentTextActive: {
    color: LIGHT_PALETTE.workAccent,
  },
  card: {
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  heading: {
    fontSize: TYPOGRAPHY.headingSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  subHeading: {
    fontSize: 14,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  detail: {
    fontSize: 14,
    color: LIGHT_PALETTE.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    color: LIGHT_PALETTE.textPrimary,
    fontSize: 15,
  },
  row: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  half: {
    flex: 1,
  },
  button: {
    minHeight: 48,
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.workAccent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  buttonDisabled: {
    opacity: 0.45,
  },
  buttonText: {
    color: LIGHT_PALETTE.onAccent,
    fontWeight: '700',
    fontSize: 15,
  },
  secondaryBtn: {
    minHeight: 44,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.workAccent,
    backgroundColor: LIGHT_PALETTE.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  secondaryBtnText: {
    color: LIGHT_PALETTE.workAccent,
    fontWeight: '700',
    fontSize: 14,
  },
  miniBtn: {
    minHeight: 40,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniBtnActive: {
    borderColor: LIGHT_PALETTE.workAccent,
    backgroundColor: '#EDE9FE',
  },
  miniBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: LIGHT_PALETTE.textPrimary,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.xs,
  },
  jobChip: {
    minHeight: 40,
    borderWidth: 1.5,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    justifyContent: 'center',
    backgroundColor: LIGHT_PALETTE.surface,
  },
  jobChipText: {
    fontWeight: '700',
    fontSize: 13,
    color: LIGHT_PALETTE.textPrimary,
  },
  monthHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.xs,
  },
  todayBtn: {
    minHeight: 36,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.financeSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  todayBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: LIGHT_PALETTE.financePrimary,
  },
  weekdayRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: LIGHT_PALETTE.border,
    paddingBottom: 4,
  },
  weekdayCell: {
    width: '14.2857%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  weekdayText: {
    fontSize: 11,
    fontWeight: '700',
    color: LIGHT_PALETTE.textSecondary,
  },
  smallBtn: {
    minHeight: 40,
    minWidth: 40,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.sm,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
  },
  smallBtnText: {
    fontWeight: '700',
    fontSize: 18,
    color: LIGHT_PALETTE.textPrimary,
  },
  calendarGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  daySlot: {
    width: '14.2857%',
    padding: 2,
  },
  dayCellBlank: {
    width: '14.2857%',
    minHeight: 48,
  },
  dayCell: {
    minHeight: 46,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 2,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
  },
  dayCellToday: {
    borderColor: LIGHT_PALETTE.financePrimary,
    borderWidth: 2,
    backgroundColor: LIGHT_PALETTE.financeSoft,
  },
  dayCellSelected: {
    borderColor: LIGHT_PALETTE.workAccent,
    borderWidth: 2,
    backgroundColor: '#EDE9FE',
  },
  dayNum: {
    fontSize: 12,
    fontWeight: '600',
    color: LIGHT_PALETTE.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  dayNumToday: {
    color: LIGHT_PALETTE.financePrimary,
    fontWeight: '700',
  },
  dayNumSelected: {
    color: LIGHT_PALETTE.workAccent,
    fontWeight: '700',
  },
  dayBadge: {
    marginTop: 2,
    borderRadius: 4,
    paddingHorizontal: 3,
    paddingVertical: 1,
  },
  dayBadgeText: {
    fontSize: 9,
    fontWeight: '700',
    color: LIGHT_PALETTE.onAccent,
  },
  legendRow: {
    paddingTop: 4,
  },
  legendText: {
    fontSize: 11,
    color: LIGHT_PALETTE.textSecondary,
  },
  previewPill: {
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.financeSoft,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.financePrimary,
  },
  previewPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: LIGHT_PALETTE.financePrimary,
  },
  hintBanner: {
    padding: SPACING.sm,
    borderRadius: RADIUS.md,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.warning,
    gap: SPACING.xs,
  },
  hintText: {
    fontSize: 12,
    fontWeight: '600',
    color: LIGHT_PALETTE.textPrimary,
  },
  infoBox: {
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    padding: SPACING.sm,
    gap: SPACING.xs,
  },
  listGap: {
    gap: SPACING.xs,
  },
  leaveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  swatchRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  swatch: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  swatchSelected: {
    borderWidth: 3,
    borderColor: LIGHT_PALETTE.textPrimary,
  },
  feedbackBox: {
    borderRadius: RADIUS.md,
    padding: SPACING.sm,
  },
  feedbackOk: {
    backgroundColor: '#CCFBF1',
  },
  feedbackErr: {
    backgroundColor: '#FEE2E2',
  },
  feedbackText: {
    fontSize: 14,
    fontWeight: '600',
    color: LIGHT_PALETTE.textPrimary,
  },
});
