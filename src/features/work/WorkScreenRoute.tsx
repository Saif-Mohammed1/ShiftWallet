import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { strToU8 } from 'fflate';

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
import type {
  HolidayWorkPolicy,
  MonthlyAbsenceDivisorMode,
  PayRateVersionSpec,
  ShiftDayClassification,
  WageMode,
} from '../../core/domain/work/payrollEngine';
import { DomainError } from '../../core/domain/errors';
import { getDefaultCurrencyMinorUnit, parseMajorToMinor } from '../../domain/money/money';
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
import type { AccountGroupRecord, AccountRecord, LedgerService } from '../../services/ledgerService';
import type { ReminderRecord, ReminderService } from '../../services/phase4/reminderService';
import type { CalendarIcsService } from '../../services/phase5/calendarIcsService';
import type {
  PayAdjustmentKind,
  PayPeriodRecord,
  PayPeriodSummary,
  PayReceiptKind,
  PayrollService,
} from '../../services/work/payrollService';
import type {
  CalendarDayCell,
  JobRecord,
  LeaveBalanceSummary,
  OvertimeEntryRecord,
  ShiftRecord,
  ShiftTemplateRecord,
  WorkCoreService,
} from '../../services/work/workCoreService';
import type { RichExportService } from '../../services/phase5/richExportService';
import { AccountPickerField } from '../../ui/components/AccountPickerField';
import { ActionSheetModal } from '../../ui/components/ActionSheetModal';
import {
  BreakManagementFields,
  evaluateShiftBreakPreview,
} from '../../ui/components/BreakManagementFields';
import { DatePickerField } from '../../ui/components/DatePickerField';
import { LabeledField } from '../../ui/components/LabeledField';
import { ScreenShell } from '../../ui/components/ScreenShell';
import { TimePickerField } from '../../ui/components/TimePickerField';
import { toUserErrorSentence } from '../../ui/errors/errorSentence';
import { useActionLock } from '../../ui/hooks/useActionLock';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';
import { ExportCenterModal } from '../export/ExportCenterModal';
import {
  dayNoteKey,
  resolveDayNoteView,
  withDayNoteDraft,
  withDayNoteEditing,
  withoutDayNoteDraft,
  withoutDayNoteEditing,
  type DayNoteDrafts,
  type DayNoteEditingKeys,
} from './dayNoteDrafts';
import {
  OvertimeEntryModal,
  type OvertimeEntryFormValues,
} from './OvertimeEntryModal';

export interface WorkScreenRouteProps {
  readonly workCore: WorkCoreService;
  readonly payroll: PayrollService;
  readonly ledger: LedgerService;
  readonly reminders?: ReminderService;
  readonly calendarIcs?: CalendarIcsService;
  readonly richExporter?: RichExportService;
  readonly onExportBytes?: (
    fileName: string,
    mimeType: string,
    bytes: Uint8Array,
  ) => Promise<{ readonly uri: string; readonly fileName: string } | null>;
  readonly bookId: string;
  readonly locale?: AppLocale;
  readonly weekStartsOn?: WeekStartDay;
  readonly revision?: number;
  readonly onDataChanged?: () => void;
}

type WorkSection = 'calendar' | 'jobs' | 'payroll';
type JobDetailPanel = 'salary' | 'templates' | null;

const COLOR_SWATCHES = ['#6D28D9', '#0F766E', '#B45309', '#BE123C', '#1D4ED8'] as const;

function wageModeLabel(mode: WageMode, locale: AppLocale): string {
  const map: Record<WageMode, { ar: string; en: string }> = {
    HOURLY: { ar: 'بالساعة', en: 'Hourly' },
    DAILY: { ar: 'باليوم', en: 'Daily' },
    MONTHLY: { ar: 'شهري', en: 'Monthly' },
    MIXED: { ar: 'مختلط', en: 'Mixed' },
  };
  return locale === 'ar' ? map[mode].ar : map[mode].en;
}

function divisorModeLabel(mode: MonthlyAbsenceDivisorMode, locale: AppLocale): string {
  if (mode === 'FIXED_30') {
    return locale === 'ar' ? '30 يومًا ثابتًا' : 'Fixed 30 Days';
  }
  if (mode === 'CALENDAR_MONTH_DAYS') {
    return locale === 'ar' ? 'أيام الشهر الفعلية (28/30/31)' : 'Actual Month Days';
  }
  if (mode === 'REQUIRED_WORK_DAYS') {
    return locale === 'ar' ? 'أيام العمل المطلوبة' : 'Required Work Days';
  }
  return locale === 'ar' ? 'أيام العمل المتوقعة' : 'Expected Work Days';
}

/**
 * Phase 4.2 Work Core Screen:
 * - P0 Race-Free Stable-ID Selection across Jobs, Pay Periods, Templates & Accounts (R03 / Section 3.1)
 * - Clean Jobs Workspace: separated Create Job & Edit Job modals + collapsible Salary Revision & Templates cards (Section 3.2)
 * - Salary Revision with chronological history & explicit historical period protection (R04 / Section 3.3)
 * - Unified Shift Templates & Rotations using Start/End time (HH:MM auto-overnight!) + live paid-hours preview (R05 / Section 3.4)
 * - Strict KPI separation: Expected vs Earned/Finalized vs Received Cash vs Outstanding
 */
export function WorkScreenRoute({
  workCore,
  payroll,
  ledger,
  reminders,
  calendarIcs,
  richExporter,
  onExportBytes,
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
  const [openJobPanel, setOpenJobPanel] = useState<JobDetailPanel>('salary');
  const [exportCenterVisible, setExportCenterVisible] = useState(false);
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
  const [archivedJobs, setArchivedJobs] = useState<readonly JobRecord[]>([]);
  const [showArchivedJobs, setShowArchivedJobs] = useState(false);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [jobSelectionLost, setJobSelectionLost] = useState(false);

  const [rateVersions, setRateVersions] = useState<readonly PayRateVersionSpec[]>([]);
  const [templates, setTemplates] = useState<readonly ShiftTemplateRecord[]>([]);
  const [archivedTemplates, setArchivedTemplates] = useState<readonly ShiftTemplateRecord[]>([]);
  const [showArchivedTemplates, setShowArchivedTemplates] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);

  const [calendarCells, setCalendarCells] = useState<readonly CalendarDayCell[]>([]);
  const [leaveBalances, setLeaveBalances] = useState<readonly LeaveBalanceSummary[]>([]);
  const [periods, setPeriods] = useState<readonly PayPeriodRecord[]>([]);
  const [selectedPeriodId, setSelectedPeriodId] = useState<string | null>(null);
  const [periodSummary, setPeriodSummary] = useState<PayPeriodSummary | null>(null);
  const [accounts, setAccounts] = useState<readonly AccountRecord[]>([]);
  const [accountGroups, setAccountGroups] = useState<readonly AccountGroupRecord[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);

  // Stable refs & monotonic request tokens preventing stale async overwrites (P0 R03 / Section 3.1)
  const selectedJobIdRef = useRef<string | null>(null);
  const selectedPeriodIdRef = useRef<string | null>(null);
  const selectedAccountIdRef = useRef<string | null>(null);
  const selectedTemplateIdRef = useRef<string | null>(null);
  const jobSelectionLostRef = useRef(false);
  const jobsReqSeqRef = useRef(0);
  const jobDetailReqSeqRef = useRef(0);

  const markJobSelectionLost = useCallback((lost: boolean) => {
    jobSelectionLostRef.current = lost;
    setJobSelectionLost(lost);
  }, []);

  const selectJobStable = useCallback((id: string | null) => {
    const changed = selectedJobIdRef.current !== id;
    selectedJobIdRef.current = id;
    setSelectedJobId(id);
    if (id !== null) {
      jobSelectionLostRef.current = false;
      setJobSelectionLost(false);
    }
    if (changed) {
      selectedPeriodIdRef.current = null;
      setSelectedPeriodId(null);
      setPeriodSummary(null);
      selectedTemplateIdRef.current = null;
      setSelectedTemplateId(null);
    }
  }, []);

  const selectPeriodStable = useCallback((id: string | null) => {
    selectedPeriodIdRef.current = id;
    setSelectedPeriodId(id);
  }, []);

  const selectAccountStable = useCallback((id: string | null) => {
    selectedAccountIdRef.current = id;
    setSelectedAccountId(id);
  }, []);

  const selectTemplateStable = useCallback((id: string | null) => {
    selectedTemplateIdRef.current = id;
    setSelectedTemplateId(id);
  }, []);

  // Create Job Modal state (STRICTLY separate from Edit Job!)
  const [createJobModalVisible, setCreateJobModalVisible] = useState(false);
  const [jobTitleInput, setJobTitleInput] = useState('');
  const [employerInput, setEmployerInput] = useState('');
  const [wageMode, setWageMode] = useState<WageMode>('HOURLY');
  const [baseRateInput, setBaseRateInput] = useState('');
  const [monthlyRestDaysInput, setMonthlyRestDaysInput] = useState('4');
  const [monthlyDivisorMode, setMonthlyDivisorMode] =
    useState<MonthlyAbsenceDivisorMode>('FIXED_30');
  const [jobColorHex, setJobColorHex] = useState<string>(COLOR_SWATCHES[0]);

  // Edit Job Modal state
  const [editingJob, setEditingJob] = useState<JobRecord | null>(null);
  const [editJobTitle, setEditJobTitle] = useState('');
  const [editJobEmployer, setEditJobEmployer] = useState('');
  const [editJobColor, setEditJobColor] = useState<string>(COLOR_SWATCHES[0]);

  // Salary Revision form (Section 3.3 / R04 + v0.4.3 monthly rules)
  const [rateEffectiveFromInput, setRateEffectiveFromInput] = useState('2027-01-01');
  const [rateRevisionWageMode, setRateRevisionWageMode] = useState<WageMode>('MONTHLY');
  const [newRateInput, setNewRateInput] = useState('');
  const [revMonthlyRestDaysInput, setRevMonthlyRestDaysInput] = useState('4');
  const [revMonthlyDivisorMode, setRevMonthlyDivisorMode] =
    useState<MonthlyAbsenceDivisorMode>('FIXED_30');

  // Shift Template create form (Start/End HH:MM auto-overnight + Paid/Unpaid Break v0.4.3)
  const [tplNameInput, setTplNameInput] = useState('');
  const [tplAbbrInput, setTplAbbrInput] = useState('');
  const [tplStartInput, setTplStartInput] = useState('15:00');
  const [tplEndInput, setTplEndInput] = useState('07:00');
  const [tplBreakInput, setTplBreakInput] = useState('60');
  const [tplBreakIsPaid, setTplBreakIsPaid] = useState(false);

  // Edit Shift Template modal state (never mutates historical shifts!)
  const [editingTemplate, setEditingTemplate] = useState<ShiftTemplateRecord | null>(null);
  const [editTplName, setEditTplName] = useState('');
  const [editTplAbbr, setEditTplAbbr] = useState('');
  const [editTplStart, setEditTplStart] = useState('15:00');
  const [editTplEnd, setEditTplEnd] = useState('07:00');
  const [editTplBreak, setEditTplBreak] = useState('60');
  const [editTplBreakIsPaid, setEditTplBreakIsPaid] = useState(false);

  // Custom shift on selected date + per-shift break override editor (never mutates source template!)
  const [shiftStartInput, setShiftStartInput] = useState('15:00');
  const [shiftEndInput, setShiftEndInput] = useState('07:00');
  const [shiftBreakInput, setShiftBreakInput] = useState('60');
  const [shiftBreakIsPaid, setShiftBreakIsPaid] = useState(false);
  const [editingShiftBreakId, setEditingShiftBreakId] = useState<string | null>(null);
  const [editShiftBreakInput, setEditShiftBreakInput] = useState('60');
  const [editShiftBreakIsPaid, setEditShiftBreakIsPaid] = useState(false);
  const [shiftNoteInput, setShiftNoteInput] = useState('');
  // Day Note (W6 / B-037): in-memory drafts keyed by book|job|date so an
  // unsaved note survives day/job/book switches without leaking across them.
  const [dayNoteDrafts, setDayNoteDrafts] = useState<DayNoteDrafts>({});
  const [dayNoteEditing, setDayNoteEditing] = useState<DayNoteEditingKeys>({});
  const [dayNoteConfirmDeleteKey, setDayNoteConfirmDeleteKey] = useState<string | null>(null);
  // Scope of the currently loaded calendar cells; guards against showing the
  // previous job's saved note while a job/book switch is still loading.
  const [calendarCellsScope, setCalendarCellsScope] = useState<string | null>(null);
  const [sharePreviewText, setSharePreviewText] = useState<string | null>(null);
  // W6: Custom Overtime UI + comp-off balance + explicit overlap acknowledgement (B-034)
  const [otModalVisible, setOtModalVisible] = useState(false);
  const [editingOtEntry, setEditingOtEntry] = useState<OvertimeEntryRecord | null>(null);
  const [compOffBalanceMin, setCompOffBalanceMin] = useState(0);
  const [pendingOverlap, setPendingOverlap] = useState<
    | { readonly kind: 'custom' }
    | { readonly kind: 'template'; readonly templateId: string }
    | null
  >(null);
  // W6 job-settings policy editors (seeded from the current rate version)
  const [revMonthlyOtEnabled, setRevMonthlyOtEnabled] = useState(false);
  const [revHolidayPolicy, setRevHolidayPolicy] = useState<HolidayWorkPolicy>('INCLUDED_NO_EXTRA');
  const [revRestPolicy, setRevRestPolicy] = useState<HolidayWorkPolicy>('INCLUDED_NO_EXTRA');
  const [icsStatusText, setIcsStatusText] = useState<string | null>(null);
  const [showIcsImport, setShowIcsImport] = useState(false);
  const [icsImportInput, setIcsImportInput] = useState('');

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

  // Dedicated lightweight detail loader scoped ONLY to a specific jobId (guarded by jobDetailReqSeqRef + ref equality!)
  const loadSelectedJobDetails = useCallback(
    async (jobId: string | null) => {
      const reqId = ++jobDetailReqSeqRef.current;
      const cells = await workCore.getMonthlyCalendar({
        bookId,
        year: calYear,
        month: calMonth,
        jobId: jobId ?? undefined,
      });
      if (reqId !== jobDetailReqSeqRef.current) return;
      if (selectedJobIdRef.current !== jobId) return;
      setCalendarCells(cells);
      setCalendarCellsScope(`${bookId}|${jobId ?? ''}`);

      if (!jobId) {
        setRateVersions([]);
        setTemplates([]);
        setArchivedTemplates([]);
        selectTemplateStable(null);
        setLeaveBalances([]);
        setPeriods([]);
        selectPeriodStable(null);
        setPeriodSummary(null);
        return;
      }

      const [allTpls, rates, leaves, pList] = await Promise.all([
        workCore.listShiftTemplates(jobId, true),
        workCore.listPayRateVersions(jobId),
        workCore.getLeaveBalances(jobId, calYear),
        payroll.listPayPeriods(bookId, jobId),
      ]);
      if (reqId !== jobDetailReqSeqRef.current) return;
      if (selectedJobIdRef.current !== jobId) return;

      const activeTpls = allTpls.filter((t) => t.archivedAtUtc === null);
      const archTpls = allTpls.filter((t) => t.archivedAtUtc !== null);
      setTemplates(activeTpls);
      setArchivedTemplates(archTpls);
      setRateVersions(rates);
      if (rates.length > 0) {
        const latestRate = rates[rates.length - 1]!;
        setRateRevisionWageMode(latestRate.wageMode);
        setRevMonthlyRestDaysInput(String(latestRate.monthlyRestDaysQuota ?? 4));
        setRevMonthlyDivisorMode(
          latestRate.monthlyAbsenceDivisorMode === 'EXPECTED_WORK_DAYS'
            ? 'FIXED_30'
            : (latestRate.monthlyAbsenceDivisorMode ?? 'FIXED_30'),
        );
      }

      const curTplId = selectedTemplateIdRef.current;
      const resolvedTplId =
        curTplId && activeTpls.some((t) => t.id === curTplId)
          ? curTplId
          : (activeTpls[0]?.id ?? null);
      selectTemplateStable(resolvedTplId);

      setLeaveBalances(leaves);
      setPeriods(pList);
      setCompOffBalanceMin(await workCore.getCompOffBalanceMinutes(bookId, jobId));

      const curPeriodId = selectedPeriodIdRef.current;
      const resolvedPeriodId =
        curPeriodId && pList.some((p) => p.id === curPeriodId)
          ? curPeriodId
          : (pList[0]?.id ?? null);
      selectPeriodStable(resolvedPeriodId);

      if (resolvedPeriodId) {
        const sum = await payroll.calculatePayPeriodSummary(resolvedPeriodId);
        if (reqId !== jobDetailReqSeqRef.current) return;
        if (selectedJobIdRef.current !== jobId) return;
        setPeriodSummary(sum);
      } else {
        setPeriodSummary(null);
      }
    },
    [bookId, calMonth, calYear, payroll, selectPeriodStable, selectTemplateStable, workCore],
  );

  // Top-level loader: NEVER depends on selectedJobId / selectedPeriodId / selectedAccountId!
  const loadJobsAndAccounts = useCallback(async () => {
    const reqId = ++jobsReqSeqRef.current;
    const [allJobs, acctList, grpList] = await Promise.all([
      workCore.listJobs(bookId, true),
      ledger.listActiveAccounts(bookId),
      ledger.listAccountGroups(bookId),
    ]);
    if (reqId !== jobsReqSeqRef.current) return;

    const activeJobs = allJobs.filter((j) => j.archivedAtUtc === null);
    const archJobs = allJobs.filter((j) => j.archivedAtUtc !== null);
    setJobs(activeJobs);
    setArchivedJobs(archJobs);
    setAccountGroups(grpList);

    const liquidAccts = acctList.filter(
      (a) => a.accountClass === 'ASSET' && a.liquidityClass === 'LIQUID',
    );
    setAccounts(liquidAccts);
    const curAcctId = selectedAccountIdRef.current;
    if (!curAcctId || !liquidAccts.some((a) => a.id === curAcctId)) {
      selectAccountStable(liquidAccts[0]?.id ?? null);
    }

    const curJobId = selectedJobIdRef.current;
    let resolvedJobId: string | null = curJobId;
    if (curJobId !== null) {
      if (!activeJobs.some((j) => j.id === curJobId)) {
        // NEVER silently snap back to activeJobs[0] when user's chosen job disappeared!
        resolvedJobId = null;
        selectedJobIdRef.current = null;
        setSelectedJobId(null);
        markJobSelectionLost(true);
      }
    } else if (activeJobs.length > 0 && !jobSelectionLostRef.current) {
      resolvedJobId = activeJobs[0]!.id;
      selectedJobIdRef.current = resolvedJobId;
      setSelectedJobId(resolvedJobId);
    }

    if (reminders) {
      const rList = await reminders.listReminders(bookId, true);
      if (reqId !== jobsReqSeqRef.current) return;
      setReminderList(rList);
    }

    await loadSelectedJobDetails(resolvedJobId);
  }, [bookId, ledger, loadSelectedJobDetails, markJobSelectionLost, reminders, selectAccountStable, workCore]);

  useEffect(() => {
    void loadJobsAndAccounts();
  }, [loadJobsAndAccounts, revision]);

  // Lightweight detail refresh when user taps a different Job chip or switches Calendar month
  useEffect(() => {
    void loadSelectedJobDetails(selectedJobId);
  }, [loadSelectedJobDetails, selectedJobId]);

  // Lightweight period summary refresh when user switches Pay Period chip
  const handleSelectPeriod = useCallback(
    async (periodId: string) => {
      selectPeriodStable(periodId);
      const reqId = ++jobDetailReqSeqRef.current;
      const sum = await payroll.calculatePayPeriodSummary(periodId);
      if (reqId !== jobDetailReqSeqRef.current) return;
      if (selectedPeriodIdRef.current !== periodId) return;
      setPeriodSummary(sum);
    },
    [payroll, selectPeriodStable],
  );

  const activeJob = useMemo(
    () => jobs.find((j) => j.id === selectedJobId) ?? null,
    [jobs, selectedJobId],
  );
  const currentEffectiveRate = useMemo(
    () => (rateVersions.length > 0 ? rateVersions[rateVersions.length - 1]! : null),
    [rateVersions],
  );
  const currency = activeJob?.currencyCode ?? 'EGP';
  const currencyMinorUnit = getDefaultCurrencyMinorUnit(currency);
  const fmt = useCallback(
    (minor: number) => formatMoneyDisplay(minor, currencyMinorUnit, currency, locale),
    [currency, currencyMinorUnit, locale],
  );
  const selectedDayCell = calendarCells.find((c) => c.localDate === selectedDate) ?? null;

  useEffect(() => {
    if (!currentEffectiveRate) return;
    setRevMonthlyOtEnabled(Boolean(currentEffectiveRate.monthlyOvertimeEnabled));
    setRevHolidayPolicy(currentEffectiveRate.holidayWorkPolicy ?? 'INCLUDED_NO_EXTRA');
    setRevRestPolicy(currentEffectiveRate.restDayWorkPolicy ?? 'INCLUDED_NO_EXTRA');
  }, [currentEffectiveRate?.id]);

  const currentDayNoteKey = selectedJobId
    ? dayNoteKey(bookId, selectedJobId, selectedDate)
    : null;
  const savedDayNote =
    currentDayNoteKey !== null && calendarCellsScope === `${bookId}|${selectedJobId}`
      ? (selectedDayCell?.dayNote ?? null)
      : null;
  const dayNoteView =
    currentDayNoteKey !== null
      ? resolveDayNoteView({
          drafts: dayNoteDrafts,
          editing: dayNoteEditing,
          key: currentDayNoteKey,
          savedNote: savedDayNote,
        })
      : null;

  const notifyOk = (text: string) => setFeedback({ ok: true, text });
  const notifyErr = (err: unknown) => setFeedback({ ok: false, text: toUserErrorSentence(err, locale) });

  const handleAddShiftReminder = () =>
    runExclusive(async () => {
      if (!reminders) return;
      try {
        const rec = await reminders.scheduleReminder({
          bookId,
          targetType: 'SHIFT',
          targetId: selectedJobIdRef.current,
          titleEn: `Shift reminder (${selectedDate})`,
          titleAr: `تذكير وردية (${selectedDate})`,
          remindAtUtc: `${selectedDate}T08:00:00.000Z`,
          localDate: selectedDate,
        });
        await loadJobsAndAccounts();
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
        await loadJobsAndAccounts();
        onDataChanged?.();
        notifyOk(locale === 'ar' ? 'تم إغلاق التذكير.' : 'Reminder dismissed.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleCreateJob = () =>
    runExclusive(async () => {
      try {
        const title = jobTitleInput.trim();
        if (!title) {
          setFeedback({
            ok: false,
            text: locale === 'ar' ? 'أدخل المسمى الوظيفي أولًا.' : 'Enter a job title first.',
          });
          return;
        }
        const rateMinor = parseMajorToMinor(baseRateInput.trim() || '0', 2);
        const restDaysParsed = Math.max(
          0,
          Math.min(15, Number.parseInt(monthlyRestDaysInput.trim() || '4', 10) || 4),
        );
        const { job } = await workCore.createJob({
          bookId,
          titleEn: title,
          titleAr: title,
          employerName: employerInput.trim() || title,
          colorHex: jobColorHex,
          initialRate: {
            effectiveFrom: '2026-01-01',
            wageMode,
            baseRateMinor: rateMinor,
            monthlySalaryMinor: wageMode === 'MONTHLY' || wageMode === 'MIXED' ? rateMinor : null,
            monthlyRestDaysQuota: restDaysParsed,
            monthlyAbsenceDivisorMode:
              wageMode === 'MONTHLY' || wageMode === 'MIXED'
                ? monthlyDivisorMode
                : 'EXPECTED_WORK_DAYS',
            policy: {
              dailyThresholdMin: 480,
              weeklyThresholdMin: 2400,
              overtimeRateBps: 15000,
              overtimeMode: 'TOTAL_MULTIPLIER',
              conflictPolicy: 'DAILY_FIRST_NO_DOUBLE',
            },
          },
        });
        // Pin newly created job in ref BEFORE reload so Job 2/3 NEVER snaps back to Job 1!
        selectJobStable(job.id);
        setJobTitleInput('');
        setEmployerInput('');
        setBaseRateInput('');
        setCreateJobModalVisible(false);
        await loadJobsAndAccounts();
        onDataChanged?.();
        notifyOk(
          locale === 'ar'
            ? `تم إنشاء الوظيفة «${job.titleAr}» وتحديدها.`
            : `Job "${job.titleEn}" created and selected.`,
        );
      } catch (err) {
        notifyErr(err);
      }
    });

  const openEditJobModal = (job: JobRecord) => {
    setEditingJob(job);
    setEditJobTitle(locale === 'ar' ? job.titleAr : job.titleEn);
    setEditJobEmployer(job.employerName);
    setEditJobColor(job.colorHex);
  };

  const handleSaveEditJob = () =>
    runExclusive(async () => {
      if (!editingJob) return;
      try {
        const trimmed = editJobTitle.trim();
        if (!trimmed) {
          setFeedback({
            ok: false,
            text: locale === 'ar' ? 'أدخل المسمى الوظيفي.' : 'Enter a job title.',
          });
          return;
        }
        await workCore.updateJob(editingJob.id, {
          titleEn: trimmed,
          titleAr: trimmed,
          employerName: editJobEmployer.trim() || trimmed,
          colorHex: editJobColor,
        });
        setEditingJob(null);
        await loadJobsAndAccounts();
        onDataChanged?.();
        notifyOk(locale === 'ar' ? 'تم تحديث بيانات الوظيفة.' : 'Job details updated.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleArchiveJob = (jobIdParam?: string) =>
    runExclusive(async () => {
      const targetId = jobIdParam ?? selectedJobIdRef.current;
      if (!targetId) return;
      try {
        await workCore.archiveJob(targetId);
        if (selectedJobIdRef.current === targetId) {
          selectJobStable(null);
          markJobSelectionLost(true);
        }
        await loadJobsAndAccounts();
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

  const handleUnarchiveJob = (jobId: string) =>
    runExclusive(async () => {
      try {
        await workCore.unarchiveJob(jobId);
        selectJobStable(jobId);
        await loadJobsAndAccounts();
        onDataChanged?.();
        notifyOk(locale === 'ar' ? 'تمت إعادة تفعيل الوظيفة.' : 'Job reactivated.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleAddRateVersion = () =>
    runExclusive(async () => {
      const jobId = selectedJobIdRef.current;
      if (!jobId) return;
      try {
        const rateMinor = parseMajorToMinor(newRateInput.trim(), currencyMinorUnit);
        const restDaysParsed = Math.max(
          0,
          Math.min(15, Number.parseInt(revMonthlyRestDaysInput.trim() || '4', 10) || 4),
        );
        await workCore.createPayRateVersion({
          jobId,
          bookId,
          effectiveFrom: rateEffectiveFromInput.trim(),
          wageMode: rateRevisionWageMode,
          baseRateMinor: rateMinor,
          monthlySalaryMinor:
            rateRevisionWageMode === 'MONTHLY' || rateRevisionWageMode === 'MIXED'
              ? rateMinor
              : null,
          monthlyRestDaysQuota: restDaysParsed,
          monthlyAbsenceDivisorMode:
            rateRevisionWageMode === 'MONTHLY' || rateRevisionWageMode === 'MIXED'
              ? revMonthlyDivisorMode
              : 'EXPECTED_WORK_DAYS',
          // Carry the existing OT/holiday rules forward; only the explicit
          // policy editors below may change them (never a silent reset).
          monthlySalaryMode: currentEffectiveRate?.monthlySalaryMode,
          monthlyOvertimeEnabled: revMonthlyOtEnabled,
          otDivisorMode: currentEffectiveRate?.otDivisorMode,
          otDivisorCustomDays: currentEffectiveRate?.otDivisorCustomDays,
          otStandardDayMin: currentEffectiveRate?.otStandardDayMin,
          otRateMode: currentEffectiveRate?.otRateMode,
          otFixedHourlyRateMinor: currentEffectiveRate?.otFixedHourlyRateMinor,
          otFixedTaskMinor: currentEffectiveRate?.otFixedTaskMinor,
          otRoundingMode: currentEffectiveRate?.otRoundingMode,
          holidayWorkPolicy: revHolidayPolicy,
          holidayWorkMultiplierBps: currentEffectiveRate?.holidayWorkMultiplierBps,
          holidayFixedBonusMinor: currentEffectiveRate?.holidayFixedBonusMinor,
          restDayWorkPolicy: revRestPolicy,
          restDayWorkMultiplierBps: currentEffectiveRate?.restDayWorkMultiplierBps,
          restDayFixedBonusMinor: currentEffectiveRate?.restDayFixedBonusMinor,
          holidayOtStacking: currentEffectiveRate?.holidayOtStacking,
          autoShiftOtEnabled: currentEffectiveRate?.autoShiftOtEnabled,
          policy: currentEffectiveRate?.policy,
          allowances: currentEffectiveRate?.allowances,
          deductions: currentEffectiveRate?.deductions,
          dailyStandardMin: currentEffectiveRate?.dailyStandardMin,
          weeklyStandardMin: currentEffectiveRate?.weeklyStandardMin,
          expectedWorkDaysPerPeriod: currentEffectiveRate?.expectedWorkDaysPerPeriod,
        });
        setNewRateInput('');
        await loadSelectedJobDetails(jobId);
        onDataChanged?.();
        notifyOk(
          locale === 'ar'
            ? 'تم حفظ تعديل الراتب الجديد اعتبارًا من التاريخ المحدد دون المساس بالفترات المعتمدة سابقًا.'
            : 'Salary revision saved from effective date; prior finalized periods preserved.',
        );
      } catch (err) {
        notifyErr(err);
      }
    });

  const tplBreakSummary = useMemo(
    () =>
      evaluateShiftBreakPreview({
        startTimeStr: tplStartInput,
        endTimeStr: tplEndInput,
        breakMinInput: tplBreakInput,
        breakIsPaid: tplBreakIsPaid,
      }),
    [tplBreakInput, tplBreakIsPaid, tplEndInput, tplStartInput],
  );

  const editTplBreakSummary = useMemo(
    () =>
      evaluateShiftBreakPreview({
        startTimeStr: editTplStart,
        endTimeStr: editTplEnd,
        breakMinInput: editTplBreak,
        breakIsPaid: editTplBreakIsPaid,
      }),
    [editTplBreak, editTplBreakIsPaid, editTplEnd, editTplStart],
  );

  const handleCreateTemplate = () =>
    runExclusive(async () => {
      const jobId = selectedJobIdRef.current;
      if (!jobId) return;
      if (!tplBreakSummary || !tplBreakSummary.isBreakValid) {
        setFeedback({
          ok: false,
          text:
            locale === 'ar'
              ? 'تحقق من أوقات القالب ومدة الاستراحة (يجب أن تكون أقل من مدة الوردية).'
              : 'Check template times and break duration (must be less than shift duration).',
        });
        return;
      }
      try {
        const startMin = parseTimeToMinuteOfDay(tplStartInput);
        const tpl = await workCore.createShiftTemplate({
          jobId,
          nameEn: tplNameInput.trim() || 'Shift Template',
          nameAr: tplNameInput.trim() || 'قالب وردية',
          abbreviation: tplAbbrInput.trim() || 'S',
          colorHex: activeJob?.colorHex ?? jobColorHex,
          startLocalMin: startMin,
          durationMin: tplBreakSummary.totalDurationMin,
          unpaidBreakMin: tplBreakSummary.unpaidBreakMin,
          paidBreakMin: tplBreakSummary.paidBreakMin,
        });
        selectTemplateStable(tpl.id);
        setTplNameInput('');
        setTplAbbrInput('');
        await loadSelectedJobDetails(jobId);
        notifyOk(locale === 'ar' ? 'تم حفظ قالب الوردية بنجاح.' : 'Shift template saved.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const openEditTemplateModal = (tpl: ShiftTemplateRecord) => {
    setEditingTemplate(tpl);
    setEditTplName(locale === 'ar' ? tpl.nameAr : tpl.nameEn);
    setEditTplAbbr(tpl.abbreviation);
    setEditTplStart(formatMinuteOfDay(tpl.startLocalMin));
    setEditTplEnd(formatMinuteOfDay((tpl.startLocalMin + tpl.durationMin) % 1440));
    const isPaid = tpl.paidBreakMin > 0 && tpl.unpaidBreakMin === 0;
    setEditTplBreakIsPaid(isPaid);
    setEditTplBreak(String(isPaid ? tpl.paidBreakMin : tpl.unpaidBreakMin));
  };

  const handleSaveEditTemplate = () =>
    runExclusive(async () => {
      const jobId = selectedJobIdRef.current;
      if (!editingTemplate || !jobId) return;
      if (!editTplBreakSummary || !editTplBreakSummary.isBreakValid) {
        setFeedback({
          ok: false,
          text:
            locale === 'ar'
              ? 'تحقق من أوقات القالب ومدة الاستراحة.'
              : 'Check template times and break duration.',
        });
        return;
      }
      try {
        const startMin = parseTimeToMinuteOfDay(editTplStart);
        await workCore.updateShiftTemplate(editingTemplate.id, {
          nameEn: editTplName.trim(),
          nameAr: editTplName.trim(),
          abbreviation: editTplAbbr.trim() || editingTemplate.abbreviation,
          startLocalMin: startMin,
          durationMin: editTplBreakSummary.totalDurationMin,
          unpaidBreakMin: editTplBreakSummary.unpaidBreakMin,
          paidBreakMin: editTplBreakSummary.paidBreakMin,
        });
        setEditingTemplate(null);
        await loadSelectedJobDetails(jobId);
        notifyOk(
          locale === 'ar'
            ? 'تم تعديل القالب للورديات القادمة (دون تغيير الورديات التاريخية المسجلة).'
            : 'Template updated for future shifts (historical shifts unchanged).',
        );
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleArchiveTemplate = (templateId: string) =>
    runExclusive(async () => {
      const jobId = selectedJobIdRef.current;
      if (!jobId) return;
      try {
        await workCore.archiveShiftTemplate(templateId);
        await loadSelectedJobDetails(jobId);
        notifyOk(locale === 'ar' ? 'تمت أرشفة القالب.' : 'Template archived.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleUnarchiveTemplate = (templateId: string) =>
    runExclusive(async () => {
      const jobId = selectedJobIdRef.current;
      if (!jobId) return;
      try {
        await workCore.unarchiveShiftTemplate(templateId);
        await loadSelectedJobDetails(jobId);
        notifyOk(locale === 'ar' ? 'تمت إعادة تفعيل القالب.' : 'Template reactivated.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleApplyTemplateToSelectedDay = (
    tpl: ShiftTemplateRecord,
    acknowledgeOverlap = false,
  ) =>
    runExclusive(async () => {
      const jobId = selectedJobIdRef.current;
      if (!jobId) return;
      try {
        const endLocalMin = (tpl.startLocalMin + tpl.durationMin) % 1440;
        await workCore.createShift({
          bookId,
          jobId,
          templateId: tpl.id,
          localDate: selectedDate,
          startLocalMin: tpl.startLocalMin,
          endLocalMin,
          plannedUnpaidBreakMin: tpl.unpaidBreakMin,
          plannedPaidBreakMin: tpl.paidBreakMin,
          customColorHex: tpl.colorHex,
          customLabel: tpl.abbreviation,
          // B-034: overlap is never silent; it needs the explicit
          // acknowledgement banner below.
          allowOverlap: acknowledgeOverlap,
          overlapReason: acknowledgeOverlap ? 'User acknowledged overlap (template)' : undefined,
        });
        setPendingOverlap(null);
        await loadSelectedJobDetails(jobId);
        onDataChanged?.();
        notifyOk(
          locale === 'ar'
            ? `تم تطبيق قالب «${tpl.nameAr}» على يوم \u2066${selectedDate}\u2069.`
            : `Template "${tpl.nameEn}" applied to ${selectedDate}.`,
        );
      } catch (err) {
        if (
          err instanceof DomainError &&
          err.code === 'SHIFT_OVERLAP_UNACKNOWLEDGED' &&
          !acknowledgeOverlap
        ) {
          setPendingOverlap({ kind: 'template', templateId: tpl.id });
          return;
        }
        notifyErr(err);
      }
    });

  const handleApplyFourOnFourOff = () =>
    runExclusive(async () => {
      const jobId = selectedJobIdRef.current;
      const tplId = selectedTemplateIdRef.current;
      if (!jobId || !tplId) return;
      try {
        const seq: readonly RotationSlot[] = buildFourOnFourOffSequence(tplId);
        const monthEnd = formatLocalDate(calYear, calMonth, daysInMonth(calYear, calMonth));
        const monthStart = formatLocalDate(calYear, calMonth, 1);
        const rot = await workCore.createRotationPattern({
          jobId,
          nameEn: '4-On / 4-Off',
          nameAr: 'دورة 4 عمل / 4 راحة',
          anchorDate: monthStart,
          startDate: monthStart,
          sequence: seq,
        });
        const res = await workCore.applyRotationPattern({
          bookId,
          jobId,
          basePatternId: rot.id,
          rangeStart: monthStart,
          rangeEnd: monthEnd,
        });
        await loadSelectedJobDetails(jobId);
        notifyOk(
          locale === 'ar'
            ? `تم توليد ${res.createdCount} وردية مع الحفاظ على ${res.preservedExceptionsCount} استثناء.`
            : `Generated ${res.createdCount} shifts (${res.preservedExceptionsCount} exceptions preserved).`,
        );
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleClockInShift = (sh: ShiftRecord) =>
    runExclusive(async () => {
      try {
        await workCore.clockInShift(sh.id);
        await loadSelectedJobDetails(selectedJobIdRef.current);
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
        await loadSelectedJobDetails(selectedJobIdRef.current);
        onDataChanged?.();
        notifyOk(locale === 'ar' ? 'تم إلغاء الوردية مع توثيق حالتها.' : 'Shift marked cancelled.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const shiftBreakSummary = useMemo(
    () =>
      evaluateShiftBreakPreview({
        startTimeStr: shiftStartInput,
        endTimeStr: shiftEndInput,
        breakMinInput: shiftBreakInput,
        breakIsPaid: shiftBreakIsPaid,
        localDate: selectedDate,
      }),
    [selectedDate, shiftBreakInput, shiftBreakIsPaid, shiftEndInput, shiftStartInput],
  );

  const handleAddShift = (acknowledgeOverlap = false) =>
    runExclusive(async () => {
      const jobId = selectedJobIdRef.current;
      if (!jobId) return;
      if (!shiftBreakSummary || !shiftBreakSummary.isBreakValid) {
        setFeedback({
          ok: false,
          text:
            locale === 'ar'
              ? 'تحقق من أوقات الوردية ومدة الاستراحة (يجب أن تكون أقل من مدة الوردية).'
              : 'Check shift times and break duration (must be less than shift duration).',
        });
        return;
      }
      try {
        const startMin = parseTimeToMinuteOfDay(shiftStartInput);
        const endMin = parseTimeToMinuteOfDay(shiftEndInput);
        await workCore.createShift({
          bookId,
          jobId,
          localDate: selectedDate,
          startLocalMin: startMin,
          endLocalMin: endMin,
          plannedUnpaidBreakMin: shiftBreakSummary.unpaidBreakMin,
          plannedPaidBreakMin: shiftBreakSummary.paidBreakMin,
          allowOverlap: acknowledgeOverlap,
          overlapReason: acknowledgeOverlap ? 'User acknowledged overlap' : undefined,
          note: shiftNoteInput.trim() || undefined,
        });
        setPendingOverlap(null);
        setShiftNoteInput('');
        await loadSelectedJobDetails(jobId);
        onDataChanged?.();
        notifyOk(
          locale === 'ar'
            ? 'تمت إضافة الوردية المخططة (المتوقع فقط دون تعديل السيولة).'
            : 'Planned shift added (Expected only; cash unchanged).',
        );
      } catch (err) {
        if (
          err instanceof DomainError &&
          err.code === 'SHIFT_OVERLAP_UNACKNOWLEDGED' &&
          !acknowledgeOverlap
        ) {
          setPendingOverlap({ kind: 'custom' });
          return;
        }
        notifyErr(err);
      }
    });

  const handleConfirmOverlap = () => {
    if (!pendingOverlap) return;
    if (pendingOverlap.kind === 'custom') {
      void handleAddShift(true);
    } else {
      const tpl = templates.find((t) => t.id === pendingOverlap.templateId);
      if (tpl) void handleApplyTemplateToSelectedDay(tpl, true);
      else setPendingOverlap(null);
    }
  };

  const openEditShiftBreak = (sh: ShiftRecord) => {
    const unpaid =
      sh.status === 'COMPLETED' && sh.actualUnpaidBreakMin !== null
        ? sh.actualUnpaidBreakMin
        : sh.plannedUnpaidBreakMin;
    const paid =
      sh.status === 'COMPLETED' && sh.actualPaidBreakMin !== null
        ? sh.actualPaidBreakMin
        : sh.plannedPaidBreakMin;
    const isPaid = paid > 0 && unpaid === 0;
    setEditingShiftBreakId(sh.id);
    setEditShiftBreakIsPaid(isPaid);
    setEditShiftBreakInput(String(isPaid ? paid : unpaid));
  };

  const handleSaveShiftBreak = (shiftId: string) =>
    runExclusive(async () => {
      try {
        const breakMin = Number.parseInt(editShiftBreakInput.trim() || '0', 10);
        if (!Number.isFinite(breakMin) || breakMin < 0) {
          setFeedback({
            ok: false,
            text: locale === 'ar' ? 'أدخل مدة استراحة صالحة.' : 'Enter a valid break duration.',
          });
          return;
        }
        await workCore.updateShiftBreak({
          shiftId,
          breakMin,
          breakIsPaid: editShiftBreakIsPaid,
        });
        setEditingShiftBreakId(null);
        await loadSelectedJobDetails(selectedJobIdRef.current);
        onDataChanged?.();
        notifyOk(
          locale === 'ar'
            ? 'تم تعديل استراحة هذه الوردية فقط دون تغيير القالب الأصلي.'
            : 'Break updated for this shift only; source template unchanged.',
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
        await loadSelectedJobDetails(selectedJobIdRef.current);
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
      const jobId = selectedJobIdRef.current;
      if (!jobId) return;
      try {
        await workCore.recordLeaveEvent({
          bookId,
          jobId,
          leaveTypeId,
          localDate: selectedDate,
          minutes: 480,
          status: 'TAKEN',
        });
        await loadSelectedJobDetails(jobId);
        onDataChanged?.();
        notifyOk(locale === 'ar' ? 'تم تسجيل الإجازة / الغياب.' : 'Leave / absence recorded.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleReclassifyLeave = (eventId: string, targetLeaveTypeId: string) =>
    runExclusive(async () => {
      const jobId = selectedJobIdRef.current;
      if (!jobId) return;
      try {
        await workCore.reclassifyLeaveEvent(eventId, targetLeaveTypeId);
        await loadSelectedJobDetails(jobId);
        onDataChanged?.();
        notifyOk(
          locale === 'ar'
            ? 'تم تحديث تصنيف اليوم (مدفوع / بخصم) وإعادة حساب الراتب.'
            : 'Day leave/absence classification updated and payroll recalculated.',
        );
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleCancelLeave = (eventId: string) =>
    runExclusive(async () => {
      const jobId = selectedJobIdRef.current;
      if (!jobId) return;
      try {
        await workCore.cancelLeaveEvent(eventId);
        await loadSelectedJobDetails(jobId);
        onDataChanged?.();
        notifyOk(locale === 'ar' ? 'تم إلغاء سجل الإجازة / الغياب.' : 'Leave / absence cancelled.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleSaveDayNote = () =>
    runExclusive(async () => {
      const jobId = selectedJobIdRef.current;
      if (!jobId || currentDayNoteKey === null || dayNoteView === null) return;
      // Capture scope + text up front: the user may switch day/job while the
      // save is in flight, and only this key's draft may be cleared.
      const key = currentDayNoteKey;
      const localDate = selectedDate;
      const note = dayNoteView.value;
      try {
        await workCore.upsertWorkDayNote({ bookId, jobId, localDate, note });
        setDayNoteDrafts((prev) => withoutDayNoteDraft(prev, key));
        setDayNoteEditing((prev) => withoutDayNoteEditing(prev, key));
        setDayNoteConfirmDeleteKey((prev) => (prev === key ? null : prev));
        Keyboard.dismiss();
        await loadSelectedJobDetails(jobId);
        onDataChanged?.();
        notifyOk(
          note.trim().length > 0
            ? locale === 'ar'
              ? 'تم حفظ ملاحظة اليوم.'
              : 'Day note saved.'
            : locale === 'ar'
              ? 'تم مسح ملاحظة اليوم.'
              : 'Day note cleared.',
        );
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleEditDayNote = () => {
    if (currentDayNoteKey === null) return;
    setDayNoteConfirmDeleteKey(null);
    setDayNoteEditing((prev) => withDayNoteEditing(prev, currentDayNoteKey));
  };

  // Cancel is the explicit discard path for a draft; switching days is not.
  const handleCancelDayNote = () => {
    if (currentDayNoteKey === null) return;
    setDayNoteDrafts((prev) => withoutDayNoteDraft(prev, currentDayNoteKey));
    setDayNoteEditing((prev) => withoutDayNoteEditing(prev, currentDayNoteKey));
    setDayNoteConfirmDeleteKey(null);
    Keyboard.dismiss();
  };

  const handleRequestClearDayNote = () => {
    if (currentDayNoteKey === null) return;
    setDayNoteConfirmDeleteKey(currentDayNoteKey);
  };

  const handleClearDayNote = () =>
    runExclusive(async () => {
      const jobId = selectedJobIdRef.current;
      if (!jobId || currentDayNoteKey === null) return;
      const key = currentDayNoteKey;
      const localDate = selectedDate;
      try {
        await workCore.deleteWorkDayNote(bookId, jobId, localDate);
        setDayNoteDrafts((prev) => withoutDayNoteDraft(prev, key));
        setDayNoteEditing((prev) => withoutDayNoteEditing(prev, key));
        setDayNoteConfirmDeleteKey((prev) => (prev === key ? null : prev));
        Keyboard.dismiss();
        await loadSelectedJobDetails(jobId);
        onDataChanged?.();
        notifyOk(locale === 'ar' ? 'تم مسح ملاحظة اليوم.' : 'Day note cleared.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleSubmitOvertime = (values: OvertimeEntryFormValues) =>
    runExclusive(async () => {
      const jobId = selectedJobIdRef.current;
      if (!jobId) return;
      try {
        if (editingOtEntry) {
          await workCore.updateOvertimeEntry(editingOtEntry.id, { ...values });
        } else {
          await workCore.addOvertimeEntry({
            bookId,
            jobId,
            localDate: selectedDate,
            ...values,
          });
        }
        setOtModalVisible(false);
        setEditingOtEntry(null);
        Keyboard.dismiss();
        await loadSelectedJobDetails(jobId);
        onDataChanged?.();
        notifyOk(locale === 'ar' ? 'تم حفظ الأوفر تايم.' : 'Overtime saved.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleDeleteOvertime = (entryId: string) =>
    runExclusive(async () => {
      try {
        await workCore.deleteOvertimeEntry(entryId);
        await loadSelectedJobDetails(selectedJobIdRef.current);
        onDataChanged?.();
        notifyOk(locale === 'ar' ? 'تم حذف الأوفر تايم.' : 'Overtime deleted.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleResetOvertime = (entryId: string) =>
    runExclusive(async () => {
      try {
        await workCore.resetOvertimeEntryToJobDefault(entryId);
        await loadSelectedJobDetails(selectedJobIdRef.current);
        onDataChanged?.();
        notifyOk(
          locale === 'ar'
            ? 'أعيد الأوفر تايم لقاعدة الوظيفة الافتراضية.'
            : 'Overtime reset to the job default rule.',
        );
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleClassifyShiftDay = (shiftId: string, classification: ShiftDayClassification) =>
    runExclusive(async () => {
      try {
        await workCore.updateShiftDayClassification(shiftId, classification);
        await loadSelectedJobDetails(selectedJobIdRef.current);
        onDataChanged?.();
        notifyOk(locale === 'ar' ? 'تم تحديث تصنيف اليوم.' : 'Day classification updated.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleSharePrivacySchedule = () =>
    runExclusive(async () => {
      const jobId = selectedJobIdRef.current;
      if (!calendarIcs || !jobId) return;
      try {
        const res = await calendarIcs.buildPrivacySafeShareSchedule({
          bookId,
          jobId,
          year: calYear,
          month: calMonth,
          locale,
        });
        setSharePreviewText(res.plainText);
        try {
          await Share.share({ message: res.plainText });
        } catch {
          // Non-fatal in headless/test environments
        }
        notifyOk(
          locale === 'ar'
            ? `تم تجهيز جدول مشاركة آمن بدون بيانات مالية (${res.shiftCount} وردية • ${res.leaveCount} إجازة).`
            : `Privacy-safe schedule ready (${res.shiftCount} shifts • ${res.leaveCount} leaves, zero wage data).`,
        );
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleExportIcs = () =>
    runExclusive(async () => {
      const jobId = selectedJobIdRef.current;
      if (!calendarIcs) return;
      try {
        const lastDay = daysInMonth(calYear, calMonth);
        const res = await calendarIcs.exportShiftsToIcs({
          bookId,
          jobId: jobId ?? undefined,
          startDate: formatLocalDate(calYear, calMonth, 1),
          endDate: formatLocalDate(calYear, calMonth, lastDay),
        });
        let savedPath = res.fileName;
        if (onExportBytes) {
          const picked = await onExportBytes(res.fileName, 'text/calendar', strToU8(res.icsText)).catch(
            () => null,
          );
          if (picked) {
            savedPath = picked.fileName;
          }
        }
        setIcsStatusText(
          locale === 'ar'
            ? `تم تصدير ${res.eventCount} وردية بصيغة .ics (${savedPath}) بدون بيانات أجر.`
            : `Exported ${res.eventCount} shift(s) to ${savedPath} (privacy-filtered).`,
        );
        notifyOk(
          locale === 'ar'
            ? `تم تجهيز ملف التقويم .ics (${res.eventCount} وردية).`
            : `Prepared .ics calendar (${res.eventCount} shifts).`,
        );
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleImportIcs = () =>
    runExclusive(async () => {
      const jobId = selectedJobIdRef.current;
      if (!calendarIcs || !jobId || !icsImportInput.trim()) return;
      try {
        const res = await calendarIcs.importShiftsFromIcs({
          bookId,
          jobId,
          icsText: icsImportInput,
        });
        await loadSelectedJobDetails(jobId);
        onDataChanged?.();
        setIcsImportInput('');
        setShowIcsImport(false);
        setIcsStatusText(
          locale === 'ar'
            ? `استيراد .ics: تمت إضافة ${res.importedCount} وردية • تم تخطي ${res.skippedDuplicateCount} مكررة.`
            : `ICS Import: ${res.importedCount} added • ${res.skippedDuplicateCount} duplicates skipped.`,
        );
        notifyOk(
          locale === 'ar'
            ? `تم استيراد ${res.importedCount} وردية من .ics ومنع تكرار ${res.skippedDuplicateCount}.`
            : `Imported ${res.importedCount} shift(s) from .ics (${res.skippedDuplicateCount} deduped).`,
        );
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleCreatePeriod = () =>
    runExclusive(async () => {
      const jobId = selectedJobIdRef.current;
      if (!jobId) return;
      try {
        const period = await payroll.createPayPeriod({
          bookId,
          jobId,
          startDate: periodStartInput.trim(),
          endDate: periodEndInput.trim(),
        });
        selectPeriodStable(period.id);
        await loadSelectedJobDetails(jobId);
        notifyOk(locale === 'ar' ? 'تم إنشاء فترة الراتب.' : 'Pay period created.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleAddAdjustment = () =>
    runExclusive(async () => {
      const periodId = selectedPeriodIdRef.current;
      if (!periodId) return;
      try {
        const amountMinor = parseMajorToMinor(adjAmountInput.trim(), currencyMinorUnit);
        await payroll.addPeriodAdjustment({
          payPeriodId: periodId,
          kind: adjKind,
          amountMinor,
          label: adjLabelInput.trim() || adjKind,
        });
        setAdjLabelInput('');
        setAdjAmountInput('');
        await loadSelectedJobDetails(selectedJobIdRef.current);
        notifyOk(locale === 'ar' ? 'تم تسجيل البند الإضافي في فترة الراتب.' : 'Payroll adjustment added.');
      } catch (err) {
        notifyErr(err);
      }
    });

  const handleFinalizePeriod = () =>
    runExclusive(async () => {
      const periodId = selectedPeriodIdRef.current;
      if (!periodId) return;
      try {
        await payroll.finalizePayPeriod({ payPeriodId: periodId });
        await loadSelectedJobDetails(selectedJobIdRef.current);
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
      const jobId = selectedJobIdRef.current;
      const acctId = selectedAccountIdRef.current;
      const periodId = selectedPeriodIdRef.current;
      if (!jobId || !acctId || !periodId) return;
      try {
        const amountMinor = parseMajorToMinor(receiptAmountInput.trim(), currencyMinorUnit);
        const idemKey =
          receiptKeyInput.trim() ||
          `rcpt:${periodId}:${receiptKind}:${amountMinor}:${selectedDate}`;
        const res = await payroll.recordPayReceipt({
          bookId,
          jobId,
          depositAccountId: acctId,
          receiptKind,
          amountMinor,
          localDate: selectedDate,
          idempotencyKey: idemKey,
          allocations: [{ payPeriodId: periodId, allocatedMinor: amountMinor }],
        });
        setReceiptAmountInput('');
        await loadSelectedJobDetails(jobId);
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

      {jobSelectionLost && (
        <View testID="work-job-selection-lost-banner" style={styles.hintBanner}>
          <Text style={[styles.hintText, { textAlign: align, writingDirection: writingDir }]}>
            {locale === 'ar'
              ? 'تنبيه: الوظيفة التي كانت محددة لم تعد نشطة. يرجى اختيار وظيفة أخرى قبل المتابعة.'
              : 'Notice: Previously selected job is no longer active. Select another job to continue.'}
          </Text>
        </View>
      )}

      {/* Race-Free Active Job Switcher (keyed strictly by j.id!) */}
      {jobs.length > 0 && (
        <View style={[styles.chipRow, { flexDirection: rowDir }]}>
          {jobs.map((j) => {
            const active = j.id === selectedJobId;
            return (
              <Pressable
                key={j.id}
                testID={`work-job-chip-${j.id}`}
                accessibilityRole="button"
                onPress={() => selectJobStable(j.id)}
                style={[
                  styles.jobChip,
                  { borderColor: j.colorHex },
                  active && { backgroundColor: j.colorHex },
                ]}
              >
                <Text
                  style={[
                    styles.jobChipText,
                    active && { color: LIGHT_PALETTE.onAccent },
                  ]}
                >
                  {j.iconGlyph} {locale === 'ar' ? j.titleAr : j.titleEn}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      {/* ==================== SECTION 1: TRUE WEEKDAY-ALIGNED VISUAL SHIFT CALENDAR ==================== */}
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

            {/* True 7-Column Calendar Grid with color-coded Shift / Paid Leave / Sick / Unpaid Absence badges & Note dot */}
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
                const firstShift = cell.shifts.find((s) => s.status !== 'CANCELLED');
                const activeLeaves = cell.leaves.filter((l) => l.status !== 'CANCELLED');
                const firstLeave = activeLeaves[0];
                const firstLeaveType = firstLeave
                  ? leaveBalances.find((lb) => lb.leaveType.id === firstLeave.leaveTypeId)
                      ?.leaveType
                  : undefined;

                let badgeColor = activeJob?.colorHex ?? '#6D28D9';
                let badgeText = '';
                if (firstShift) {
                  badgeColor =
                    firstShift.status === 'COMPLETED'
                      ? '#15803D'
                      : (firstShift.customColorHex ?? activeJob?.colorHex ?? '#6D28D9');
                  badgeText =
                    firstShift.customLabel ?? (firstShift.status === 'COMPLETED' ? '✓' : 'W');
                } else if (firstLeave) {
                  if (firstLeaveType && !firstLeaveType.isPaid) {
                    badgeColor = '#DC2626'; // Red: unpaid absence (deducted)
                    badgeText = locale === 'ar' ? 'غ' : 'A';
                  } else if (firstLeaveType?.code === 'SICK') {
                    badgeColor = '#D97706'; // Amber: sick leave (paid)
                    badgeText = locale === 'ar' ? 'م' : 'S';
                  } else {
                    badgeColor = '#0284C7'; // Blue: monthly rest / annual paid leave
                    badgeText = locale === 'ar' ? 'إ' : 'L';
                  }
                }
                const dayOtEntries = (cell.overtimeEntries ?? []).filter(
                  (e) => e.status !== 'CANCELLED',
                );
                const otBadge =
                  dayOtEntries.length > 0
                    ? dayOtEntries.some((e) => e.multiplierBps !== null)
                      ? `OT×${Math.max(...dayOtEntries.map((e) => (e.multiplierBps ?? 0) / 10000))}`
                      : 'OT'
                    : '';
                const dayClassBadge = cell.shifts.some((sh) => sh.dayClassification === 'HOLIDAY')
                  ? locale === 'ar'
                    ? 'رسمية'
                    : 'HOL'
                  : cell.shifts.some((sh) => sh.dayClassification === 'REST_DAY')
                    ? locale === 'ar'
                      ? 'راحة'
                      : 'REST'
                    : '';
                const hasNote =
                  Boolean(cell.dayNote && cell.dayNote.trim().length > 0) ||
                  cell.shifts.some((s) => Boolean(s.note && s.note.trim().length > 0)) ||
                  activeLeaves.some((l) => Boolean(l.note && l.note.trim().length > 0));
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
                        {hasNote ? '•' : ''}
                      </Text>
                      {badgeText !== '' && (
                        <View style={[styles.dayBadge, { backgroundColor: badgeColor }]}>
                          <Text style={styles.dayBadgeText}>
                            {extraCount > 0 ? `${badgeText}+${extraCount}` : badgeText}
                          </Text>
                        </View>
                      )}
                      {otBadge !== '' && (
                        <View
                          testID={`work-cal-ot-${cell.localDate}`}
                          style={[styles.dayBadge, { backgroundColor: LIGHT_PALETTE.workAccent }]}
                        >
                          <Text style={styles.dayBadgeText}>{otBadge}</Text>
                        </View>
                      )}
                      {dayClassBadge !== '' && (
                        <View
                          testID={`work-cal-class-${cell.localDate}`}
                          style={[styles.dayBadge, { backgroundColor: LIGHT_PALETTE.warning }]}
                        >
                          <Text style={styles.dayBadgeText}>{dayClassBadge}</Text>
                        </View>
                      )}
                    </Pressable>
                  </View>
                );
              })}
            </View>

            {/* Compact Color-Coded Legend */}
            <View style={[styles.legendRow, { flexDirection: rowDir }]}>
              <Text style={styles.legendText}>
                {locale === 'ar'
                  ? '● W: وردية  •  ✓ أخضر: مكتملة  •  إ أزرق: إجازة/راحة مدفوعة  •  م برتقالي: مرضية  •  غ أحمر: غياب بخصم  •  OT: أوفر تايم  •  رسمية/راحة: تصنيف اليوم  •  •: ملاحظة'
                  : '● W: Shift  •  ✓ Green: Done  •  L Blue: Paid Leave  •  S Amber: Sick  •  A Red: Unpaid Absence  •  OT: Overtime  •  HOL/REST: Day class  •  •: Note'}
              </Text>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={[styles.heading, { textAlign: align, writingDirection: writingDir }]}>
              {locale === 'ar'
                ? `وردية يوم \u2066${selectedDate}\u2069`
                : `Shift on ${selectedDate}`}
            </Text>

            {activeJob && (
              <Text testID="work-calendar-active-job" style={[styles.caption, { textAlign: align }]}>
                {locale === 'ar'
                  ? `الوظيفة المختارة: ${activeJob.titleAr} (${activeJob.employerName})`
                  : `Selected job: ${activeJob.titleEn} (${activeJob.employerName})`}
              </Text>
            )}

            {/* Quick Template Application Chips right on Calendar */}
            {templates.length > 0 && activeJob && (
              <View style={styles.listGap}>
                <Text style={[styles.caption, { textAlign: align }]}>
                  {locale === 'ar' ? 'تطبيق سريع من قوالب الورديات:' : 'Quick apply from templates:'}
                </Text>
                <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                  {templates.map((tpl) => (
                    <Pressable
                      key={tpl.id}
                      testID={`work-cal-apply-tpl-${tpl.id}`}
                      disabled={busy}
                      onPress={() => void handleApplyTemplateToSelectedDay(tpl)}
                      style={styles.templateQuickChip}
                    >
                      <Text style={styles.templateQuickChipText}>
                        + [{tpl.abbreviation}] {locale === 'ar' ? tpl.nameAr : tpl.nameEn}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            )}

            <View style={[styles.row, { flexDirection: rowDir }]}>
              <View style={styles.half}>
                <TimePickerField
                  label={locale === 'ar' ? 'وقت البداية' : 'Start Time'}
                  value={shiftStartInput}
                  onChange={setShiftStartInput}
                  locale={locale}
                  testID="work-shift-start-input"
                />
              </View>
              <View style={styles.half}>
                <TimePickerField
                  label={locale === 'ar' ? 'وقت النهاية' : 'End Time'}
                  value={shiftEndInput}
                  onChange={setShiftEndInput}
                  locale={locale}
                  testID="work-shift-end-input"
                />
              </View>
            </View>
            <BreakManagementFields
              startTimeStr={shiftStartInput}
              endTimeStr={shiftEndInput}
              localDate={selectedDate}
              breakMinInput={shiftBreakInput}
              onChangeBreakMin={setShiftBreakInput}
              breakIsPaid={shiftBreakIsPaid}
              onChangeBreakIsPaid={setShiftBreakIsPaid}
              locale={locale}
              breakInputTestID="work-shift-break-input"
              unpaidBtnTestID="work-shift-break-unpaid-btn"
              paidBtnTestID="work-shift-break-paid-btn"
              previewTestID="work-shift-preview"
            />

            {!selectedJobId && (
              <View testID="work-no-job-hint" style={styles.hintBanner}>
                <Text style={[styles.hintText, { textAlign: align, writingDirection: writingDir }]}>
                  {locale === 'ar'
                    ? 'أنشئ أو اختر وظيفة في تبويب «الوظائف» أولًا لتفعيل إضافة الورديات.'
                    : 'Create or select a job in the Jobs tab first to enable adding shifts.'}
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

            <LabeledField
              label={locale === 'ar' ? 'ملاحظة الوردية (اختياري)' : 'Shift Note (optional)'}
              value={shiftNoteInput}
              onChangeText={setShiftNoteInput}
              placeholder={locale === 'ar' ? 'مثال: تبديل مع زميل / تكليف إضافي' : 'e.g. Shift swap / site note'}
              locale={locale}
              testID="work-shift-note-input"
            />

            <View testID="work-add-shift-btn">
              <Pressable
                accessibilityRole="button"
                disabled={busy || !selectedJobId || !shiftBreakSummary?.isBreakValid}
                onPress={() => void handleAddShift()}
                style={[
                  styles.button,
                  (busy || !selectedJobId || !shiftBreakSummary?.isBreakValid) && styles.buttonDisabled,
                ]}
              >
                <Text style={styles.buttonText}>
                  {locale === 'ar' ? 'إضافة وردية (تدعم الليلي)' : 'Add Shift (Overnight Ready)'}
                </Text>
              </Pressable>
            </View>

            {pendingOverlap && (
              <View testID="work-overlap-confirm" style={styles.hintBanner}>
                <Text style={[styles.detail, { textAlign: align }]}>
                  {locale === 'ar'
                    ? 'هذه الوردية تتداخل مع وردية موجودة في نفس الوقت. الإضافة قد تؤدي لعدّ مزدوج للساعات. هل تريد الإضافة رغم التداخل؟'
                    : 'This shift overlaps an existing shift. Adding it may double-count hours. Add anyway?'}
                </Text>
                <View style={[styles.row, { flexDirection: rowDir }]}>
                  <Pressable
                    testID="work-overlap-confirm-btn"
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={handleConfirmOverlap}
                    style={[styles.half, styles.secondaryBtn, busy && styles.buttonDisabled]}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {locale === 'ar' ? 'نعم، أضف رغم التداخل' : 'Yes, Add Despite Overlap'}
                    </Text>
                  </Pressable>
                  <Pressable
                    testID="work-overlap-cancel-btn"
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => setPendingOverlap(null)}
                    style={[styles.half, styles.miniBtn]}
                  >
                    <Text style={styles.miniBtnText}>{locale === 'ar' ? 'إلغاء' : 'Cancel'}</Text>
                  </Pressable>
                </View>
              </View>
            )}

            {selectedDayCell && selectedDayCell.shifts.length > 0 && (
              <View testID="work-day-shifts-list" style={styles.listGap}>
                {selectedDayCell.shifts.map((sh) => {
                  const totalMin =
                    sh.status === 'COMPLETED' && sh.actualDurationMin !== null
                      ? sh.actualDurationMin
                      : sh.plannedDurationMin;
                  const unpaidMin =
                    sh.status === 'COMPLETED' && sh.actualUnpaidBreakMin !== null
                      ? sh.actualUnpaidBreakMin
                      : sh.plannedUnpaidBreakMin;
                  const paidBreakMin =
                    sh.status === 'COMPLETED' && sh.actualPaidBreakMin !== null
                      ? sh.actualPaidBreakMin
                      : sh.plannedPaidBreakMin;
                  const totalBreakMin = unpaidMin + paidBreakMin;
                  const actualWorkMin = Math.max(0, totalMin - totalBreakMin);
                  const paidMin = Math.max(0, totalMin - unpaidMin);
                  const isEditingThisBreak = editingShiftBreakId === sh.id;
                  return (
                    <View key={sh.id} style={styles.infoBox}>
                      <Text style={[styles.detail, { textAlign: align }]}>
                        {sh.status} | {locale === 'ar' ? 'مدفوع:' : 'Paid:'} {paidMin}m (
                        {(paidMin / 60).toFixed(2)}h)
                      </Text>
                      <Text style={[styles.caption, { textAlign: align }]}>
                        {locale === 'ar'
                          ? `إجمالي ${(totalMin / 60).toFixed(1)} س • استراحة ${totalBreakMin} د (${paidBreakMin > 0 && unpaidMin === 0 ? 'مدفوعة' : 'غير مدفوعة'}) • عمل فعلي ${(actualWorkMin / 60).toFixed(1)} س`
                          : `Total ${(totalMin / 60).toFixed(1)}h • Break ${totalBreakMin}m (${paidBreakMin > 0 && unpaidMin === 0 ? 'Paid' : 'Unpaid'}) • Work ${(actualWorkMin / 60).toFixed(1)}h`}
                      </Text>
                      {sh.note && sh.note.trim().length > 0 ? (
                        <Text testID={`work-shift-note-text-${sh.id}`} style={[styles.caption, { textAlign: align }]}>
                          {locale === 'ar' ? `ملاحظة: ${sh.note}` : `Note: ${sh.note}`}
                        </Text>
                      ) : null}

                      {sh.status !== 'CANCELLED' && (
                        <View style={[styles.row, { flexDirection: rowDir, flexWrap: 'wrap' }]}>
                          {(
                            [
                              ['REGULAR', locale === 'ar' ? 'عادي' : 'Regular'],
                              ['REST_DAY', locale === 'ar' ? 'يوم راحة' : 'Rest Day'],
                              ['HOLIDAY', locale === 'ar' ? 'إجازة رسمية' : 'Holiday'],
                              ['WEEKEND', locale === 'ar' ? 'عطلة أسبوعية' : 'Weekend'],
                            ] as const
                          ).map(([cls, label]) => (
                            <Pressable
                              key={cls}
                              testID={`work-shift-class-${cls.toLowerCase()}-${sh.id}`}
                              accessibilityRole="button"
                              accessibilityState={{
                                selected: (sh.dayClassification ?? 'REGULAR') === cls,
                              }}
                              disabled={busy}
                              onPress={() => void handleClassifyShiftDay(sh.id, cls)}
                              style={[
                                styles.miniBtn,
                                (sh.dayClassification ?? 'REGULAR') === cls &&
                                  styles.miniBtnActive,
                              ]}
                            >
                              <Text style={styles.miniBtnText}>{label}</Text>
                            </Pressable>
                          ))}
                        </View>
                      )}

                      {isEditingThisBreak ? (
                        <View style={styles.listGap}>
                          <LabeledField
                            label={locale === 'ar' ? 'تعديل مدة الاستراحة لهذه الوردية فقط' : 'Edit Break for This Shift Only'}
                            unit={locale === 'ar' ? 'د' : 'm'}
                            value={editShiftBreakInput}
                            onChangeText={setEditShiftBreakInput}
                            keyboardType="number-pad"
                            locale={locale}
                            testID={`work-edit-shift-break-input-${sh.id}`}
                          />
                          <View style={[styles.row, { flexDirection: rowDir }]}>
                            <Pressable
                              onPress={() => setEditShiftBreakIsPaid(false)}
                              style={[styles.half, styles.miniBtn, !editShiftBreakIsPaid && styles.miniBtnActive]}
                            >
                              <Text style={styles.miniBtnText}>
                                {locale === 'ar' ? 'غير مدفوعة' : 'Unpaid'}
                              </Text>
                            </Pressable>
                            <Pressable
                              onPress={() => setEditShiftBreakIsPaid(true)}
                              style={[styles.half, styles.miniBtn, editShiftBreakIsPaid && styles.miniBtnActive]}
                            >
                              <Text style={styles.miniBtnText}>
                                {locale === 'ar' ? 'مدفوعة' : 'Paid'}
                              </Text>
                            </Pressable>
                          </View>
                          <View style={[styles.row, { flexDirection: rowDir }]}>
                            <Pressable
                              testID={`work-save-shift-break-btn-${sh.id}`}
                              disabled={busy}
                              onPress={() => void handleSaveShiftBreak(sh.id)}
                              style={[styles.half, styles.secondaryBtn, busy && styles.buttonDisabled]}
                            >
                              <Text style={styles.secondaryBtnText}>
                                {locale === 'ar' ? 'حفظ الاستراحة' : 'Save Break'}
                              </Text>
                            </Pressable>
                            <Pressable
                              onPress={() => setEditingShiftBreakId(null)}
                              style={[styles.half, styles.miniBtn]}
                            >
                              <Text style={styles.miniBtnText}>
                                {locale === 'ar' ? 'إلغاء' : 'Cancel'}
                              </Text>
                            </Pressable>
                          </View>
                        </View>
                      ) : (
                        sh.status !== 'CANCELLED' && (
                          <Pressable
                            testID={`work-edit-shift-break-btn-${sh.id}`}
                            disabled={busy}
                            onPress={() => openEditShiftBreak(sh)}
                            style={styles.miniBtn}
                          >
                            <Text style={styles.miniBtnText}>
                              {locale === 'ar' ? 'تعديل الاستراحة لهذه الوردية' : 'Edit Break (This Shift Only)'}
                            </Text>
                          </Pressable>
                        )
                      )}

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
                <Text style={[styles.caption, { textAlign: align }]}>
                  {locale === 'ar'
                    ? 'الإجازة/الراحة المدفوعة لا تخصم من الراتب الشهري؛ الخصم يُطبق فقط على «غياب بدون أجر».'
                    : 'Paid rest/leave never deducts from a fixed monthly salary; only Unpaid Absence deducts.'}
                </Text>
                {leaveBalances.map((lb) => {
                  const isMonthlyRest =
                    lb.leaveType.code === 'CUSTOM' &&
                    lb.leaveType.nameEn === 'Monthly Rest / Paid Off Day';
                  const monthlyUsedDays = isMonthlyRest
                    ? Math.round(
                        calendarCells
                          .flatMap((c) => c.leaves)
                          .filter(
                            (ev) =>
                              ev.leaveTypeId === lb.leaveType.id && ev.status !== 'CANCELLED',
                          )
                          .reduce((s, ev) => s + ev.minutes, 0) / 480,
                      )
                    : null;
                  const monthlyQuotaDays =
                    rateVersions[rateVersions.length - 1]?.monthlyRestDaysQuota ?? 4;
                  return (
                    <View key={lb.leaveType.id} style={styles.leaveRow}>
                      <Text style={[styles.detail, styles.half]}>
                        {locale === 'ar' ? lb.leaveType.nameAr : lb.leaveType.nameEn}:{' '}
                        {isMonthlyRest
                          ? locale === 'ar'
                            ? `${monthlyUsedDays} / ${monthlyQuotaDays} هذا الشهر`
                            : `${monthlyUsedDays} / ${monthlyQuotaDays} this month`
                          : `${Math.round(lb.usedMinutes / 480)} / ${Math.round(lb.leaveType.annualQuotaMin / 480)}`}
                      </Text>
                      <Pressable
                        testID={`work-log-leave-${lb.leaveType.code.toLowerCase()}`}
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
                  );
                })}

                {/* Day's recorded leaves/absences with 1-tap 4-way reclassification (Monthly Rest / Annual / Sick / Unpaid) */}
                {selectedDayCell &&
                  selectedDayCell.leaves.filter((ev) => ev.status !== 'CANCELLED').length > 0 && (
                    <View style={styles.listGap}>
                      {selectedDayCell.leaves
                        .filter((ev) => ev.status !== 'CANCELLED')
                        .map((ev) => {
                          const lt = leaveBalances.find((lb) => lb.leaveType.id === ev.leaveTypeId)
                            ?.leaveType;
                          const paidTarget =
                            leaveBalances.find(
                              (lb) =>
                                lb.leaveType.code === 'CUSTOM' &&
                                lb.leaveType.nameEn === 'Monthly Rest / Paid Off Day',
                            )?.leaveType ??
                            leaveBalances.find((lb) => lb.leaveType.isPaid)?.leaveType;
                          const unpaidTarget = leaveBalances.find(
                            (lb) => !lb.leaveType.isPaid,
                          )?.leaveType;
                          const otherLeaveTypes = leaveBalances
                            .map((lb) => lb.leaveType)
                            .filter((candidate) => candidate.id !== ev.leaveTypeId);
                          return (
                            <View key={ev.id} style={styles.infoBox}>
                              <Text style={[styles.detail, { textAlign: align }]}>
                                {lt
                                  ? `${locale === 'ar' ? lt.nameAr : lt.nameEn} (${lt.isPaid ? (locale === 'ar' ? 'بلا خصم' : 'Paid') : locale === 'ar' ? 'بخصم' : 'Unpaid'})`
                                  : ev.status}
                              </Text>
                              {ev.note && ev.note.trim().length > 0 ? (
                                <Text style={[styles.caption, { textAlign: align }]}>
                                  {locale === 'ar' ? `ملاحظة: ${ev.note}` : `Note: ${ev.note}`}
                                </Text>
                              ) : null}
                              <View style={[styles.row, { flexDirection: rowDir }]}>
                                {lt && !lt.isPaid && paidTarget && (
                                  <Pressable
                                    testID={`work-reclassify-paid-${ev.id}`}
                                    disabled={busy}
                                    onPress={() => void handleReclassifyLeave(ev.id, paidTarget.id)}
                                    style={[styles.half, styles.miniBtn]}
                                  >
                                    <Text style={styles.miniBtnText}>
                                      {locale === 'ar' ? 'تحويل لإجازة مدفوعة' : 'Mark as Paid Leave'}
                                    </Text>
                                  </Pressable>
                                )}
                                {lt && lt.isPaid && unpaidTarget && (
                                  <Pressable
                                    testID={`work-reclassify-unpaid-${ev.id}`}
                                    disabled={busy}
                                    onPress={() => void handleReclassifyLeave(ev.id, unpaidTarget.id)}
                                    style={[styles.half, styles.miniBtn]}
                                  >
                                    <Text style={styles.miniBtnText}>
                                      {locale === 'ar' ? 'تحويل لغياب بخصم' : 'Mark as Unpaid'}
                                    </Text>
                                  </Pressable>
                                )}
                                <Pressable
                                  testID={`work-cancel-leave-${ev.id}`}
                                  disabled={busy}
                                  onPress={() => void handleCancelLeave(ev.id)}
                                  style={styles.smallBtn}
                                >
                                  <Text style={styles.smallBtnText}>
                                    {locale === 'ar' ? 'إلغاء' : 'Cancel'}
                                  </Text>
                                </Pressable>
                              </View>
                              {otherLeaveTypes.length > 0 && (
                                <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                                  {otherLeaveTypes.map((cand) => (
                                    <Pressable
                                      key={cand.id}
                                      testID={`work-reclassify-to-${cand.code.toLowerCase()}-${ev.id}`}
                                      disabled={busy}
                                      onPress={() => void handleReclassifyLeave(ev.id, cand.id)}
                                      style={styles.smallBtn}
                                    >
                                      <Text style={styles.smallBtnText}>
                                        {locale === 'ar' ? `→ ${cand.nameAr}` : `→ ${cand.nameEn}`}
                                      </Text>
                                    </Pressable>
                                  ))}
                                </View>
                              )}
                            </View>
                          );
                        })}
                    </View>
                  )}
              </View>
            )}

            {/* Custom Overtime for the selected day (W6) */}
            {selectedJobId && (
              <View testID="work-ot-section" style={styles.listGap}>
                <Text style={[styles.subHeading, { textAlign: align }]}>
                  {locale === 'ar'
                    ? `الأوفر تايم يوم \u2066${selectedDate}\u2069`
                    : `Overtime (${selectedDate})`}
                </Text>
                <Text testID="work-comp-off-balance" style={[styles.caption, { textAlign: align }]}>
                  {locale === 'ar'
                    ? `رصيد الراحة التعويضية: ${(compOffBalanceMin / 60).toFixed(2)} ساعة`
                    : `Comp-off balance: ${(compOffBalanceMin / 60).toFixed(2)}h`}
                </Text>
                {(selectedDayCell?.overtimeEntries ?? [])
                  .filter((e) => e.status !== 'CANCELLED')
                  .map((e) => (
                    <View key={e.id} testID={`work-ot-entry-${e.id}`} style={styles.infoBox}>
                      <Text style={[styles.detail, { textAlign: align }]}>
                        {`${(e.durationMin / 60).toFixed(2)}h`}
                        {e.startMinuteOfDay !== null && e.endMinuteOfDay !== null
                          ? ` • ${formatMinuteOfDay(e.startMinuteOfDay)}–${formatMinuteOfDay(e.endMinuteOfDay)}`
                          : ''}
                        {e.isOverride
                          ? e.rateMode === 'MULTIPLIER' && e.multiplierBps !== null
                            ? ` • ×${e.multiplierBps / 10000}`
                            : e.rateMode === 'FIXED_HOURLY'
                              ? ` • ${locale === 'ar' ? 'ثابت/ساعة' : 'Fixed/hour'} ${fmt(e.fixedHourlyRateMinor ?? 0)}`
                              : ` • ${locale === 'ar' ? 'ثابت للمهمة' : 'Fixed task'} ${fmt(e.fixedAmountMinor ?? 0)}`
                          : ` • ${locale === 'ar' ? 'افتراضي الوظيفة' : 'Job default'}`}
                        {e.shiftId
                          ? ` • ${locale === 'ar' ? 'مرتبط بوردية' : 'Linked to shift'}`
                          : ` • ${locale === 'ar' ? 'يوم فقط' : 'Day only'}`}
                        {e.note ? ` • ${e.note}` : ''}
                      </Text>
                      <View style={[styles.row, { flexDirection: rowDir, flexWrap: 'wrap' }]}>
                        <Pressable
                          testID={`work-ot-edit-btn-${e.id}`}
                          accessibilityRole="button"
                          disabled={busy}
                          onPress={() => {
                            setEditingOtEntry(e);
                            setOtModalVisible(true);
                          }}
                          style={styles.miniBtn}
                        >
                          <Text style={styles.miniBtnText}>{locale === 'ar' ? 'تعديل' : 'Edit'}</Text>
                        </Pressable>
                        {e.isOverride && (
                          <Pressable
                            testID={`work-ot-reset-btn-${e.id}`}
                            accessibilityRole="button"
                            disabled={busy}
                            onPress={() => void handleResetOvertime(e.id)}
                            style={styles.miniBtn}
                          >
                            <Text style={styles.miniBtnText}>
                              {locale === 'ar' ? 'إعادة للافتراضي' : 'Reset to Default'}
                            </Text>
                          </Pressable>
                        )}
                        <Pressable
                          testID={`work-ot-delete-btn-${e.id}`}
                          accessibilityRole="button"
                          disabled={busy}
                          onPress={() => void handleDeleteOvertime(e.id)}
                          style={styles.miniBtn}
                        >
                          <Text style={styles.miniBtnText}>{locale === 'ar' ? 'حذف' : 'Delete'}</Text>
                        </Pressable>
                      </View>
                    </View>
                  ))}
                <Pressable
                  testID="work-ot-add-btn"
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => {
                    setEditingOtEntry(null);
                    setOtModalVisible(true);
                  }}
                  style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
                >
                  <Text style={styles.secondaryBtnText}>
                    {locale === 'ar' ? 'تسجيل أوفر تايم' : 'Add Overtime'}
                  </Text>
                </Pressable>
              </View>
            )}

            {/* Per-Day Freeform Note (works on ANY date: shift, leave, or empty off-day).
                W6 / B-037: saved note renders as a read card; Edit opens the editor;
                unsaved drafts are keyed by book|job|date and survive switching. */}
            {selectedJobId && currentDayNoteKey !== null && dayNoteView !== null && (
              <View testID="work-day-note-card" style={styles.listGap}>
                <Text style={[styles.subHeading, { textAlign: align }]}>
                  {locale === 'ar'
                    ? `ملاحظة يوم \u2066${selectedDate}\u2069`
                    : `Day Note (${selectedDate})`}
                </Text>
                {dayNoteView.showEditor ? (
                  <>
                    <LabeledField
                      label={locale === 'ar' ? 'اكتب ملاحظة لهذا اليوم (تعمل حتى في أيام الراحة)' : 'Note for this day (works even on off days)'}
                      value={dayNoteView.value}
                      onChangeText={(text) =>
                        setDayNoteDrafts((prev) =>
                          withDayNoteDraft(prev, currentDayNoteKey, text),
                        )
                      }
                      placeholder={locale === 'ar' ? 'مثال: غياب بعذر طبي / تسليم وردية / إذن خروج' : 'e.g. Excused absence / handover note'}
                      locale={locale}
                      testID="work-day-note-input"
                    />
                    {dayNoteView.isDirty ? (
                      <Text
                        testID="work-day-note-draft-hint"
                        style={[styles.dayNoteHint, { textAlign: align }]}
                      >
                        {locale === 'ar'
                          ? 'مسودة غير محفوظة لهذا اليوم.'
                          : 'Unsaved draft for this day.'}
                      </Text>
                    ) : null}
                    <View style={[styles.row, { flexDirection: rowDir }]}>
                      <Pressable
                        testID="work-day-note-save-btn"
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() => void handleSaveDayNote()}
                        style={[styles.half, styles.secondaryBtn, busy && styles.buttonDisabled]}
                      >
                        <Text style={styles.secondaryBtnText}>
                          {locale === 'ar' ? 'حفظ ملاحظة اليوم' : 'Save Day Note'}
                        </Text>
                      </Pressable>
                      {dayNoteView.hasSavedNote ? (
                        <Pressable
                          testID="work-day-note-clear-btn"
                          accessibilityRole="button"
                          disabled={busy}
                          onPress={handleRequestClearDayNote}
                          style={styles.smallBtn}
                        >
                          <Text style={styles.smallBtnText}>
                            {locale === 'ar' ? 'مسح' : 'Clear'}
                          </Text>
                        </Pressable>
                      ) : null}
                      {dayNoteView.isDirty || dayNoteView.hasSavedNote ? (
                        <Pressable
                          testID="work-day-note-cancel-btn"
                          accessibilityRole="button"
                          disabled={busy}
                          onPress={handleCancelDayNote}
                          style={styles.smallBtn}
                        >
                          <Text style={styles.smallBtnText}>
                            {locale === 'ar' ? 'إلغاء' : 'Cancel'}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </>
                ) : (
                  <View testID="work-day-note-read-card" style={styles.card}>
                    <Text
                      testID="work-day-note-read-text"
                      style={[styles.dayNoteText, { textAlign: align }]}
                    >
                      {savedDayNote}
                    </Text>
                    <View style={[styles.row, { flexDirection: rowDir }]}>
                      <Pressable
                        testID="work-day-note-edit-btn"
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={handleEditDayNote}
                        style={[styles.half, styles.secondaryBtn, busy && styles.buttonDisabled]}
                      >
                        <Text style={styles.secondaryBtnText}>
                          {locale === 'ar' ? 'تعديل' : 'Edit'}
                        </Text>
                      </Pressable>
                      <Pressable
                        testID="work-day-note-clear-btn"
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={handleRequestClearDayNote}
                        style={styles.smallBtn}
                      >
                        <Text style={styles.smallBtnText}>
                          {locale === 'ar' ? 'مسح' : 'Clear'}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                )}
                {dayNoteConfirmDeleteKey === currentDayNoteKey && dayNoteView.hasSavedNote ? (
                  <View testID="work-day-note-delete-confirm" style={styles.card}>
                    <Text style={[styles.dayNoteText, { textAlign: align }]}>
                      {locale === 'ar'
                        ? 'مسح ملاحظة هذا اليوم نهائيًا؟'
                        : 'Delete this day note permanently?'}
                    </Text>
                    <View style={[styles.row, { flexDirection: rowDir }]}>
                      <Pressable
                        testID="work-day-note-delete-confirm-btn"
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() => void handleClearDayNote()}
                        style={[styles.half, styles.secondaryBtn, busy && styles.buttonDisabled]}
                      >
                        <Text style={styles.secondaryBtnText}>
                          {locale === 'ar' ? 'تأكيد المسح' : 'Confirm Delete'}
                        </Text>
                      </Pressable>
                      <Pressable
                        testID="work-day-note-delete-cancel-btn"
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() => setDayNoteConfirmDeleteKey(null)}
                        style={styles.smallBtn}
                      >
                        <Text style={styles.smallBtnText}>
                          {locale === 'ar' ? 'إلغاء' : 'Cancel'}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}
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
                        ? `إضافة تذكير ليوم \u2066${selectedDate}\u2069`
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

            {/* Phase 5: Privacy-Filtered Schedule Sharing (T43) & .ics Interoperability (T41) */}
            {calendarIcs !== undefined && selectedJobId && (
              <View testID="work-ics-share-card" style={styles.listGap}>
                <Text style={[styles.subHeading, { textAlign: align }]}>
                  {locale === 'ar'
                    ? 'مشاركة الجدول وتقويم .ics (بدون بيانات مالية)'
                    : 'Share Schedule & .ics Calendar (Privacy-Filtered)'}
                </Text>
                <View style={[styles.row, { flexDirection: rowDir }]}>
                  <Pressable
                    testID="work-share-privacy-btn"
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => void handleSharePrivacySchedule()}
                    style={[styles.half, styles.secondaryBtn]}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {locale === 'ar' ? 'مشاركة جدول آمن' : 'Share Safe Schedule'}
                    </Text>
                  </Pressable>
                  <Pressable
                    testID="work-export-ics-btn"
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => void handleExportIcs()}
                    style={[styles.half, styles.secondaryBtn]}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {locale === 'ar' ? 'تصدير .ics' : 'Export .ics'}
                    </Text>
                  </Pressable>
                </View>
                {richExporter ? (
                  <Pressable
                    testID="work-open-export-center-btn"
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => setExportCenterVisible(true)}
                    style={styles.secondaryBtn}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {locale === 'ar'
                        ? 'مركز التصدير الموحد (Excel / PDF / ICS)'
                        : 'Unified Export Center (Excel / PDF / ICS)'}
                    </Text>
                  </Pressable>
                ) : null}
                <Pressable
                  testID="work-import-ics-toggle-btn"
                  accessibilityRole="button"
                  onPress={() => setShowIcsImport((v) => !v)}
                  style={styles.smallBtn}
                >
                  <Text style={styles.smallBtnText}>
                    {showIcsImport
                      ? locale === 'ar'
                        ? 'إخفاء استيراد .ics'
                        : 'Hide .ics Import'
                      : locale === 'ar'
                        ? 'استيراد ورديات من نص .ics (بلا تكرار)'
                        : 'Import Shifts from .ics Text (Deduped)'}
                  </Text>
                </Pressable>
                {showIcsImport && (
                  <View style={styles.listGap}>
                    <LabeledField
                      label={locale === 'ar' ? 'الصق محتوى ملف .ics هنا' : 'Paste .ics VCALENDAR content'}
                      value={icsImportInput}
                      onChangeText={setIcsImportInput}
                      placeholder="BEGIN:VCALENDAR..."
                      locale={locale}
                      testID="work-import-ics-input"
                    />
                    <Pressable
                      testID="work-import-ics-submit-btn"
                      accessibilityRole="button"
                      disabled={busy || !icsImportInput.trim()}
                      onPress={() => void handleImportIcs()}
                      style={[
                        styles.button,
                        (busy || !icsImportInput.trim()) && styles.buttonDisabled,
                      ]}
                    >
                      <Text style={styles.buttonText}>
                        {locale === 'ar' ? 'استيراد الورديات' : 'Import Shifts'}
                      </Text>
                    </Pressable>
                  </View>
                )}
                {icsStatusText && (
                  <Text testID="work-ics-status" style={[styles.caption, { textAlign: align }]}>
                    {icsStatusText}
                  </Text>
                )}
                {sharePreviewText && (
                  <View testID="work-share-preview" style={styles.infoBox}>
                    <Text style={[styles.caption, { textAlign: align }]}>{sharePreviewText}</Text>
                  </View>
                )}
              </View>
            )}
          </View>
        </>
      )}

      {/* ==================== SECTION 2: REORGANIZED JOBS WORKSPACE (Section 3.2 - 3.4) ==================== */}
      {section === 'jobs' && (
        <>
          {/* Clean Jobs List Card + Separate "+ Add Job" Button */}
          <View style={styles.card}>
            <View style={[styles.headerRow, { flexDirection: rowDir }]}>
              <Text style={[styles.heading, { textAlign: align, flex: 1 }]}>
                {locale === 'ar' ? `الوظائف وجهات العمل (${jobs.length})` : `Jobs & Employers (${jobs.length})`}
              </Text>
              <Pressable
                testID="work-open-create-job-btn"
                accessibilityRole="button"
                onPress={() => setCreateJobModalVisible(true)}
                style={styles.addJobBtn}
              >
                <Text style={styles.addJobBtnText}>
                  {locale === 'ar' ? '+ إضافة وظيفة' : '+ Add Job'}
                </Text>
              </Pressable>
            </View>

            {jobs.length === 0 ? (
              <Text style={[styles.caption, { textAlign: align, writingDirection: writingDir }]}>
                {locale === 'ar'
                  ? 'لا توجد وظائف نشطة بعد. اضغط «+ إضافة وظيفة» لتسجيل وظيفتك الأولى وتحديد الراتب وقوالب الورديات.'
                  : 'No active jobs yet. Tap "+ Add Job" to add your first job, salary, and shift templates.'}
              </Text>
            ) : (
              jobs.map((j) => {
                const isSelected = j.id === selectedJobId;
                return (
                  <Pressable
                    key={j.id}
                    testID={`work-job-card-${j.id}`}
                    accessibilityRole="button"
                    onPress={() => selectJobStable(j.id)}
                    style={[
                      styles.jobListItem,
                      isSelected && { borderColor: j.colorHex, backgroundColor: '#F5F3FF' },
                    ]}
                  >
                    <View style={[styles.headerRow, { flexDirection: rowDir }]}>
                      <View style={[styles.titleDotRow, { flexDirection: rowDir, flex: 1 }]}>
                        <View style={[styles.colorDot, { backgroundColor: j.colorHex }]} />
                        <View style={styles.half}>
                          <Text style={[styles.subHeading, { textAlign: align }]}>
                            {locale === 'ar' ? j.titleAr : j.titleEn}
                          </Text>
                          <Text style={[styles.caption, { textAlign: align }]}>
                            {j.employerName} • {j.currencyCode}
                          </Text>
                        </View>
                      </View>
                      <Pressable
                        testID={`work-edit-job-btn-${j.id}`}
                        onPress={() => openEditJobModal(j)}
                        style={styles.inlineActionBtn}
                      >
                        <Text style={styles.inlineActionText}>
                          {locale === 'ar' ? 'تعديل' : 'Edit'}
                        </Text>
                      </Pressable>
                    </View>
                  </Pressable>
                );
              })
            )}

            {archivedJobs.length > 0 && (
              <View style={styles.listGap}>
                <Pressable
                  testID="work-toggle-archived-jobs"
                  onPress={() => setShowArchivedJobs((v) => !v)}
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>
                    {showArchivedJobs
                      ? locale === 'ar'
                        ? `إخفاء الوظائف المؤرشفة (${archivedJobs.length})`
                        : `Hide Archived Jobs (${archivedJobs.length})`
                      : locale === 'ar'
                        ? `عرض الوظائف المؤرشفة (${archivedJobs.length})`
                        : `Show Archived Jobs (${archivedJobs.length})`}
                  </Text>
                </Pressable>
                {showArchivedJobs &&
                  archivedJobs.map((aj) => (
                    <View key={aj.id} style={[styles.infoBox, { flexDirection: rowDir, alignItems: 'center', justifyContent: 'space-between' }]}>
                      <Text style={styles.detail}>
                        {locale === 'ar' ? aj.titleAr : aj.titleEn} ({aj.employerName})
                      </Text>
                      <Pressable
                        testID={`work-unarchive-job-${aj.id}`}
                        onPress={() => void handleUnarchiveJob(aj.id)}
                        style={styles.inlineActionBtn}
                      >
                        <Text style={styles.inlineActionText}>
                          {locale === 'ar' ? 'إعادة تفعيل' : 'Reactivate'}
                        </Text>
                      </Pressable>
                    </View>
                  ))}
              </View>
            )}
          </View>

          {/* Selected Job Details Workspace — Clean Accordion Panels */}
          {activeJob && (
            <>
              <View testID="work-selected-job-header" style={styles.card}>
                <View style={[styles.headerRow, { flexDirection: rowDir }]}>
                  <View style={styles.half}>
                    <Text testID="work-selected-job-title" style={[styles.heading, { textAlign: align }]}>
                      {locale === 'ar' ? activeJob.titleAr : activeJob.titleEn}
                    </Text>
                    <Text style={[styles.caption, { textAlign: align }]}>
                      {activeJob.employerName}
                      {currentEffectiveRate
                        ? ` • ${wageModeLabel(currentEffectiveRate.wageMode, locale)}: ${fmt(currentEffectiveRate.baseRateMinor)}`
                        : ''}
                    </Text>
                  </View>
                </View>

                {currentEffectiveRate && currentEffectiveRate.baseRateMinor === 0 && (
                  <View style={styles.hintBanner}>
                    <Text style={[styles.hintText, { textAlign: align, writingDirection: writingDir }]}>
                      {locale === 'ar'
                        ? 'تنبيه: الأجر الحالي مسجّل بقيمة 0 — أضف تعديل راتب بقيمة فعلية لحساب المستحقات.'
                        : 'Warning: Current wage is 0 — add a salary revision with a positive rate to calculate earnings.'}
                    </Text>
                  </View>
                )}

                <View style={[styles.row, { flexDirection: rowDir }]}>
                  <Pressable
                    onPress={() => setSection('calendar')}
                    style={[styles.secondaryBtn, styles.half]}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {locale === 'ar' ? 'تقويم الوظيفة' : 'Job Calendar'}
                    </Text>
                  </Pressable>
                  <Pressable
                    testID="work-archive-job-btn"
                    disabled={busy}
                    onPress={() => void handleArchiveJob(activeJob.id)}
                    style={[styles.dangerBtn, styles.half, busy && styles.buttonDisabled]}
                  >
                    <Text style={styles.dangerBtnText}>
                      {locale === 'ar' ? 'أرشفة الوظيفة' : 'Archive Job'}
                    </Text>
                  </Pressable>
                </View>

                {/* Accordion Toggle Tabs inside Selected Job */}
                <View style={[styles.row, { flexDirection: rowDir }]}>
                  <Pressable
                    testID="work-panel-salary-tab"
                    onPress={() => setOpenJobPanel(openJobPanel === 'salary' ? null : 'salary')}
                    style={[
                      styles.panelTabBtn,
                      styles.half,
                      openJobPanel === 'salary' && styles.panelTabBtnActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.panelTabText,
                        openJobPanel === 'salary' && styles.panelTabTextActive,
                      ]}
                    >
                      {locale === 'ar' ? 'تعديل الراتب والسجل' : 'Salary & History'}
                    </Text>
                  </Pressable>
                  <Pressable
                    testID="work-panel-templates-tab"
                    onPress={() => setOpenJobPanel(openJobPanel === 'templates' ? null : 'templates')}
                    style={[
                      styles.panelTabBtn,
                      styles.half,
                      openJobPanel === 'templates' && styles.panelTabBtnActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.panelTabText,
                        openJobPanel === 'templates' && styles.panelTabTextActive,
                      ]}
                    >
                      {locale === 'ar' ? 'القوالب والدورات' : 'Templates & Rotations'}
                    </Text>
                  </Pressable>
                </View>
              </View>

              {/* PANEL A: SALARY REVISION & CHRONOLOGICAL HISTORY (Section 3.3 / R04) */}
              {openJobPanel === 'salary' && (
                <View testID="work-salary-revision-card" style={styles.card}>
                  <Text style={[styles.heading, { textAlign: align, writingDirection: writingDir }]}>
                    {locale === 'ar' ? 'تعديل الراتب وسجل التعديلات' : 'Salary Revision & History'}
                  </Text>
                  <View style={styles.infoBox}>
                    <Text style={[styles.caption, { textAlign: align, writingDirection: writingDir }]}>
                      {locale === 'ar'
                        ? 'تعديل الراتب يسري من تاريخ البدء المحدد فصاعدًا ولا يغيّر أي فترة راتب سابقة معتمدة (مثال: راتب ديسمبر 6,000 محفوظ كما هو، ومن 1 يناير يبدأ 7,000).'
                        : 'A salary revision takes effect from the chosen date forward and NEVER alters previously finalized payroll periods.'}
                    </Text>
                  </View>

                  <View style={[styles.segmentRow, { flexDirection: rowDir }]}>
                    {(['HOURLY', 'DAILY', 'MONTHLY'] as const).map((m) => (
                      <Pressable
                        key={m}
                        testID={`work-rev-wage-${m.toLowerCase()}`}
                        onPress={() => setRateRevisionWageMode(m)}
                        style={[
                          styles.miniBtn,
                          styles.segmentWrap,
                          rateRevisionWageMode === m && styles.miniBtnActive,
                        ]}
                      >
                        <Text style={styles.miniBtnText}>{wageModeLabel(m, locale)}</Text>
                      </Pressable>
                    ))}
                  </View>

                  <DatePickerField
                    label={locale === 'ar' ? 'تاريخ بدء السريان' : 'Effective From'}
                    value={rateEffectiveFromInput}
                    onChange={setRateEffectiveFromInput}
                    locale={locale}
                    testID="work-rate-effective-input"
                  />

                  <LabeledField
                    label={
                      rateRevisionWageMode === 'MONTHLY'
                        ? locale === 'ar'
                          ? 'الراتب الشهري الجديد'
                          : 'New Monthly Salary'
                        : rateRevisionWageMode === 'DAILY'
                          ? locale === 'ar'
                            ? 'الأجر اليومي الجديد'
                            : 'New Daily Rate'
                          : locale === 'ar'
                            ? 'الأجر بالساعة الجديد'
                            : 'New Hourly Rate'
                    }
                    unit={currency}
                    value={newRateInput}
                    onChangeText={setNewRateInput}
                    keyboardType="decimal-pad"
                    placeholder="7000"
                    locale={locale}
                    testID="work-rate-new-amount-input"
                  />

                  {rateRevisionWageMode === 'MONTHLY' && (
                    <View style={styles.listGap}>
                      <LabeledField
                        label={
                          locale === 'ar'
                            ? 'أيام الراحة الشهرية المدفوعة'
                            : 'Monthly Paid Rest Days'
                        }
                        unit={locale === 'ar' ? 'يوم/شهر' : 'days/mo'}
                        value={revMonthlyRestDaysInput}
                        onChangeText={setRevMonthlyRestDaysInput}
                        keyboardType="number-pad"
                        placeholder="4"
                        locale={locale}
                        testID="work-rev-monthly-rest-input"
                      />
                      <Text style={[styles.caption, { textAlign: align }]}>
                        {locale === 'ar'
                          ? 'عند وجود غياب بخصم، تُحسب قيمة اليوم على:'
                          : 'Unpaid absence daily deduction divisor:'}
                      </Text>
                      <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                        {(['FIXED_30', 'CALENDAR_MONTH_DAYS', 'REQUIRED_WORK_DAYS'] as const).map(
                          (dm) => (
                            <Pressable
                              key={dm}
                              testID={`work-rev-divisor-${dm.toLowerCase()}`}
                              onPress={() => setRevMonthlyDivisorMode(dm)}
                              style={[
                                styles.inlineActionBtn,
                                revMonthlyDivisorMode === dm && styles.inlineActionBtnActive,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.inlineActionText,
                                  revMonthlyDivisorMode === dm && styles.inlineActionTextActive,
                                ]}
                              >
                                {divisorModeLabel(dm, locale)}
                              </Text>
                            </Pressable>
                          ),
                        )}
                      </View>
                    </View>
                  )}

                  {/* W6: OT / holiday / rest-day policy editors. Values seed from the
                      current rate version and are carried forward on save. */}
                  <Text style={[styles.subHeading, { textAlign: align }]}>
                    {locale === 'ar' ? 'قواعد الأوفر تايم والإجازات' : 'Overtime & Holiday Rules'}
                  </Text>
                  <View style={[styles.row, { flexDirection: rowDir, flexWrap: 'wrap' }]}>
                    <Pressable
                      testID="work-rev-monthly-ot-toggle"
                      accessibilityRole="button"
                      accessibilityState={{ selected: revMonthlyOtEnabled }}
                      onPress={() => setRevMonthlyOtEnabled((v) => !v)}
                      style={[styles.miniBtn, revMonthlyOtEnabled && styles.miniBtnActive]}
                    >
                      <Text style={styles.miniBtnText}>
                        {locale === 'ar'
                          ? 'أوفر تايم تلقائي للراتب الشهري'
                          : 'Auto OT for Monthly Salary'}
                      </Text>
                    </Pressable>
                  </View>
                  {(
                    [
                      ['holiday', locale === 'ar' ? 'العمل في إجازة رسمية' : 'Holiday Work', revHolidayPolicy, setRevHolidayPolicy],
                      ['rest', locale === 'ar' ? 'العمل في يوم راحة' : 'Rest-Day Work', revRestPolicy, setRevRestPolicy],
                    ] as const
                  ).map(([kind, label, value, setter]) => (
                    <View key={kind} style={styles.listGap}>
                      <Text style={[styles.caption, { textAlign: align }]}>{label}</Text>
                      <View style={[styles.row, { flexDirection: rowDir, flexWrap: 'wrap' }]}>
                        {(
                          [
                            ['INCLUDED_NO_EXTRA', locale === 'ar' ? 'مشمول بلا زيادة' : 'Included'],
                            ['COMP_OFF_ONLY', locale === 'ar' ? 'راحة تعويضية' : 'Comp-Off'],
                            ['EXTRA_1X_DAY', locale === 'ar' ? 'يوم إضافي ×1' : 'Extra Day ×1'],
                            ['EXTRA_2X_DAY', locale === 'ar' ? 'يوم إضافي ×2' : 'Extra Day ×2'],
                            ['MULTIPLIER_DAY', locale === 'ar' ? 'معامل يوم' : 'Day Multiplier'],
                            ['FIXED_HOLIDAY_BONUS', locale === 'ar' ? 'مكافأة ثابتة' : 'Fixed Bonus'],
                          ] as const
                        ).map(([policy, policyLabel]) => (
                          <Pressable
                            key={policy}
                            testID={`work-rev-${kind}-policy-${policy.toLowerCase()}`}
                            accessibilityRole="button"
                            accessibilityState={{ selected: value === policy }}
                            onPress={() => setter(policy)}
                            style={[styles.miniBtn, value === policy && styles.miniBtnActive]}
                          >
                            <Text style={styles.miniBtnText}>{policyLabel}</Text>
                          </Pressable>
                        ))}
                      </View>
                    </View>
                  ))}

                  <View testID="work-add-rate-version-btn">
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy || !newRateInput.trim()}
                      onPress={() => void handleAddRateVersion()}
                      style={[
                        styles.button,
                        (busy || !newRateInput.trim()) && styles.buttonDisabled,
                      ]}
                    >
                      <Text style={styles.buttonText}>
                        {locale === 'ar' ? 'حفظ تعديل الراتب' : 'Save Salary Revision'}
                      </Text>
                    </Pressable>
                  </View>

                  {/* Full Chronological Salary History */}
                  {rateVersions.length > 0 && (
                    <View testID="work-rate-history-list" style={styles.listGap}>
                      <Text style={[styles.subHeading, { textAlign: align }]}>
                        {locale === 'ar'
                          ? `سجل تعديلات الراتب (${rateVersions.length})`
                          : `Salary History (${rateVersions.length})`}
                      </Text>
                      {rateVersions.map((rv) => (
                        <View key={rv.id} style={styles.infoBox}>
                          <Text style={[styles.detail, { textAlign: align }]}>
                            {locale === 'ar'
                              ? `بدءًا من \u2066${rv.effectiveFrom}\u2069 • ${wageModeLabel(rv.wageMode, locale)}: ${fmt(rv.baseRateMinor)}`
                              : `From ${rv.effectiveFrom} • ${wageModeLabel(rv.wageMode, locale)}: ${fmt(rv.baseRateMinor)}`}
                          </Text>
                          {rv.wageMode === 'MONTHLY' && (
                            <Text style={[styles.caption, { textAlign: align }]}>
                              {locale === 'ar'
                                ? `راحة شهرية: ${rv.monthlyRestDaysQuota ?? 4} أيام • خصم الغياب: ${divisorModeLabel(rv.monthlyAbsenceDivisorMode ?? 'EXPECTED_WORK_DAYS', locale)}`
                                : `Monthly rest: ${rv.monthlyRestDaysQuota ?? 4}d • Absence divisor: ${divisorModeLabel(rv.monthlyAbsenceDivisorMode ?? 'EXPECTED_WORK_DAYS', locale)}`}
                            </Text>
                          )}
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              )}

              {/* PANEL B: UNIFIED SHIFT TEMPLATES & ROTATIONS (Section 3.4 / R05 / v0.4.3) */}
              {openJobPanel === 'templates' && (
                <View testID="work-templates-card" style={styles.card}>
                  <Text style={[styles.heading, { textAlign: align, writingDirection: writingDir }]}>
                    {locale === 'ar' ? 'قوالب الورديات والدورات المتكررة' : 'Shift Templates & Rotations'}
                  </Text>
                  <View style={styles.infoBox}>
                    <Text style={[styles.caption, { textAlign: align, writingDirection: writingDir }]}>
                      {locale === 'ar'
                        ? 'القالب يحدد أوقات وردية واحدة (البداية والنهاية مع دعم الليلي تلقائيًا)، بينما الدورة تكرر القالب المختار تلقائيًا على التقويم.'
                        : 'A Template defines a single shift (Start & End with auto-overnight); a Rotation repeats the selected template across the calendar.'}
                    </Text>
                  </View>

                  <LabeledField
                    label={locale === 'ar' ? 'اسم القالب' : 'Template Name'}
                    value={tplNameInput}
                    onChangeText={setTplNameInput}
                    placeholder={locale === 'ar' ? 'مثال: ليلي 16 ساعة' : 'e.g. Night 16h'}
                    locale={locale}
                    testID="work-tpl-name-input"
                  />

                  <LabeledField
                    label={locale === 'ar' ? 'الاختصار' : 'Abbreviation'}
                    value={tplAbbrInput}
                    onChangeText={setTplAbbrInput}
                    placeholder="N"
                    locale={locale}
                    testID="work-tpl-abbr-input"
                  />

                  <View style={[styles.row, { flexDirection: rowDir }]}>
                    <View style={styles.half}>
                      <TimePickerField
                        label={locale === 'ar' ? 'وقت البداية' : 'Start Time'}
                        value={tplStartInput}
                        onChange={setTplStartInput}
                        locale={locale}
                        testID="work-tpl-start-input"
                      />
                    </View>
                    <View style={styles.half}>
                      <TimePickerField
                        label={locale === 'ar' ? 'وقت النهاية' : 'End Time'}
                        value={tplEndInput}
                        onChange={setTplEndInput}
                        locale={locale}
                        testID="work-tpl-end-input"
                      />
                    </View>
                  </View>

                  <BreakManagementFields
                    startTimeStr={tplStartInput}
                    endTimeStr={tplEndInput}
                    breakMinInput={tplBreakInput}
                    onChangeBreakMin={setTplBreakInput}
                    breakIsPaid={tplBreakIsPaid}
                    onChangeBreakIsPaid={setTplBreakIsPaid}
                    locale={locale}
                    breakInputTestID="work-tpl-break-input"
                    unpaidBtnTestID="work-tpl-break-unpaid-btn"
                    paidBtnTestID="work-tpl-break-paid-btn"
                    previewTestID="work-tpl-preview"
                  />

                  <View testID="work-create-template-btn">
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy || !tplBreakSummary?.isBreakValid}
                      onPress={() => void handleCreateTemplate()}
                      style={[
                        styles.secondaryBtn,
                        (busy || !tplBreakSummary?.isBreakValid) && styles.buttonDisabled,
                      ]}
                    >
                      <Text style={styles.secondaryBtnText}>
                        {locale === 'ar' ? 'حفظ القالب' : 'Save Template'}
                      </Text>
                    </Pressable>
                  </View>

                  {templates.map((t) => {
                    const endMin = (t.startLocalMin + t.durationMin) % 1440;
                    const totalBreakMin = t.unpaidBreakMin + t.paidBreakMin;
                    const actualWorkHrs = ((t.durationMin - totalBreakMin) / 60).toFixed(1);
                    const paidHrs = ((t.durationMin - t.unpaidBreakMin) / 60).toFixed(1);
                    const totalHrs = (t.durationMin / 60).toFixed(1);
                    const breakKindLabel =
                      t.paidBreakMin > 0 && t.unpaidBreakMin === 0
                        ? locale === 'ar'
                          ? 'مدفوعة'
                          : 'Paid'
                        : locale === 'ar'
                          ? 'غير مدفوعة'
                          : 'Unpaid';
                    const isSelected = selectedTemplateId === t.id;
                    return (
                      <View
                        key={t.id}
                        testID={`work-tpl-item-${t.id}`}
                        style={[styles.infoBox, isSelected && styles.templateCardSelected]}
                      >
                        <Text style={[styles.detail, { textAlign: align }]}>
                          [{t.abbreviation}] {locale === 'ar' ? t.nameAr : t.nameEn} —{' '}
                          {`\u2066${formatMinuteOfDay(t.startLocalMin)}\u2069 → \u2066${formatMinuteOfDay(endMin)}\u2069`}
                        </Text>
                        <Text style={[styles.caption, { textAlign: align }]}>
                          {locale === 'ar'
                            ? `إجمالي ${totalHrs} س • استراحة ${totalBreakMin} د (${breakKindLabel}) • عمل فعلي ${actualWorkHrs} س • مدفوع ${paidHrs} س`
                            : `Total ${totalHrs}h • Break ${totalBreakMin}m (${breakKindLabel}) • Work ${actualWorkHrs}h • Paid ${paidHrs}h`}
                        </Text>
                        <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                          <Pressable
                            testID={`work-tpl-select-${t.id}`}
                            onPress={() => selectTemplateStable(t.id)}
                            style={[styles.inlineActionBtn, isSelected && styles.inlineActionBtnActive]}
                          >
                            <Text style={[styles.inlineActionText, isSelected && styles.inlineActionTextActive]}>
                              {isSelected
                                ? locale === 'ar'
                                  ? '✓ محدد للدورة'
                                  : '✓ Selected'
                                : locale === 'ar'
                                  ? 'اختيار للدورة'
                                  : 'Select'}
                            </Text>
                          </Pressable>
                          <Pressable
                            testID={`work-tpl-apply-day-${t.id}`}
                            disabled={busy}
                            onPress={() => void handleApplyTemplateToSelectedDay(t)}
                            style={styles.inlineActionBtn}
                          >
                            <Text style={styles.inlineActionText}>
                              {locale === 'ar' ? 'تطبيق على اليوم' : 'Apply to Day'}
                            </Text>
                          </Pressable>
                          <Pressable
                            testID={`work-tpl-edit-${t.id}`}
                            onPress={() => openEditTemplateModal(t)}
                            style={styles.inlineActionBtn}
                          >
                            <Text style={styles.inlineActionText}>
                              {locale === 'ar' ? 'تعديل' : 'Edit'}
                            </Text>
                          </Pressable>
                          <Pressable
                            testID={`work-tpl-archive-${t.id}`}
                            disabled={busy}
                            onPress={() => void handleArchiveTemplate(t.id)}
                            style={styles.inlineDangerBtn}
                          >
                            <Text style={styles.inlineDangerText}>
                              {locale === 'ar' ? 'أرشفة' : 'Archive'}
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    );
                  })}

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

                  {archivedTemplates.length > 0 && (
                    <View style={styles.listGap}>
                      <Pressable
                        testID="work-toggle-archived-templates"
                        onPress={() => setShowArchivedTemplates((v) => !v)}
                        style={styles.secondaryBtn}
                      >
                        <Text style={styles.secondaryBtnText}>
                          {showArchivedTemplates
                            ? locale === 'ar'
                              ? `إخفاء القوالب المؤرشفة (${archivedTemplates.length})`
                              : `Hide Archived Templates (${archivedTemplates.length})`
                            : locale === 'ar'
                              ? `عرض القوالب المؤرشفة (${archivedTemplates.length})`
                              : `Show Archived Templates (${archivedTemplates.length})`}
                        </Text>
                      </Pressable>
                      {showArchivedTemplates &&
                        archivedTemplates.map((at) => (
                          <View
                            key={at.id}
                            style={[styles.infoBox, { flexDirection: rowDir, alignItems: 'center', justifyContent: 'space-between' }]}
                          >
                            <Text style={styles.detail}>
                              [{at.abbreviation}] {locale === 'ar' ? at.nameAr : at.nameEn}
                            </Text>
                            <Pressable
                              testID={`work-tpl-unarchive-${at.id}`}
                              onPress={() => void handleUnarchiveTemplate(at.id)}
                              style={styles.inlineActionBtn}
                            >
                              <Text style={styles.inlineActionText}>
                                {locale === 'ar' ? 'إعادة تفعيل' : 'Reactivate'}
                              </Text>
                            </Pressable>
                          </View>
                        ))}
                    </View>
                  )}
                </View>
              )}
            </>
          )}
        </>
      )}

      {/* ==================== SECTION 3: PAYROLL PERIODS, FINALIZATION & CASH RECEIPT LINK ==================== */}
      {section === 'payroll' && (
        <>
          <View style={styles.card}>
            <Text style={[styles.heading, { textAlign: align }]}>
              {locale === 'ar' ? 'فترات الرواتب والتفصيل' : 'Pay Periods & Breakdown'}
            </Text>
            {activeJob && (
              <Text style={[styles.caption, { textAlign: align }]}>
                {locale === 'ar'
                  ? `الوظيفة: ${activeJob.titleAr} (${activeJob.employerName})`
                  : `Job: ${activeJob.titleEn} (${activeJob.employerName})`}
              </Text>
            )}

            <DatePickerField
              label={locale === 'ar' ? 'من تاريخ' : 'Start Date'}
              value={periodStartInput}
              onChange={setPeriodStartInput}
              locale={locale}
              testID="work-period-start-input"
            />
            <DatePickerField
              label={locale === 'ar' ? 'إلى تاريخ' : 'End Date'}
              value={periodEndInput}
              onChange={setPeriodEndInput}
              locale={locale}
              testID="work-period-end-input"
            />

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

            {periods.length > 1 && (
              <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                {periods.map((p) => {
                  const active = p.id === selectedPeriodId;
                  return (
                    <Pressable
                      key={p.id}
                      testID={`work-period-chip-${p.id}`}
                      onPress={() => void handleSelectPeriod(p.id)}
                      style={[styles.inlineActionBtn, active && styles.inlineActionBtnActive]}
                    >
                      <Text style={[styles.inlineActionText, active && styles.inlineActionTextActive]}>
                        {`${p.startDate} → ${p.endDate} (${p.status})`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}

            {periods.length > 0 && periodSummary && (
              <View testID="work-period-breakdown" style={styles.infoBox}>
                <Text style={[styles.subHeading, { textAlign: align }]}>
                  {`\u2066${periodSummary.period.startDate}\u2069 → \u2066${periodSummary.period.endDate}\u2069 (${periodSummary.period.status})`}
                </Text>
                <Text style={[styles.detail, { textAlign: align }]}>
                  {locale === 'ar' ? 'أساسي المستحق:' : 'Earned Base:'}{' '}
                  {fmt(periodSummary.calculation.earned.basePayMinor)}
                </Text>
                <Text style={[styles.detail, { textAlign: align }]}>
                  {locale === 'ar' ? 'الساعات الإضافية:' : 'Overtime:'}{' '}
                  {fmt(periodSummary.calculation.earned.overtimePayMinor)}
                </Text>
                {periodSummary.calculation.earned.holidayExtraPayMinor > 0 && (
                  <Text testID="work-period-holiday-extra" style={[styles.detail, { textAlign: align }]}>
                    {locale === 'ar' ? 'زيادة عمل إجازة رسمية:' : 'Holiday Work Extra:'}{' '}
                    {fmt(periodSummary.calculation.earned.holidayExtraPayMinor)}
                  </Text>
                )}
                {periodSummary.calculation.earned.restDayExtraPayMinor > 0 && (
                  <Text testID="work-period-rest-extra" style={[styles.detail, { textAlign: align }]}>
                    {locale === 'ar' ? 'زيادة عمل يوم راحة:' : 'Rest-Day Work Extra:'}{' '}
                    {fmt(periodSummary.calculation.earned.restDayExtraPayMinor)}
                  </Text>
                )}
                {periodSummary.calculation.earned.compOffEarnedMinutes > 0 && (
                  <Text testID="work-period-comp-off" style={[styles.detail, { textAlign: align }]}>
                    {locale === 'ar' ? 'راحة تعويضية مكتسبة:' : 'Comp-Off Earned:'}{' '}
                    {(periodSummary.calculation.earned.compOffEarnedMinutes / 60).toFixed(2)}h
                  </Text>
                )}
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

                {accounts.length > 0 && (
                  <View style={styles.listGap}>
                    <AccountPickerField
                      label={locale === 'ar' ? 'حساب الإيداع' : 'Deposit Account'}
                      accounts={accounts}
                      accountGroups={accountGroups}
                      selectedAccountId={selectedAccountId}
                      onSelectAccount={(id) => selectAccountStable(id)}
                      locale={locale}
                      triggerTestID="work-receipt-account-picker-trigger"
                      searchTestID="work-receipt-account-search-input"
                      itemTestIDPrefix="work-receipt-account"
                      showSelectedBalance={false}
                      accentColor={LIGHT_PALETTE.workAccent}
                    />
                  </View>
                )}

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

      {/* ==================== CREATE JOB MODAL (Dedicated & Safe-Area Sticky Footer) ==================== */}
      <ActionSheetModal
        visible={createJobModalVisible}
        title={locale === 'ar' ? 'إضافة وظيفة جديدة' : 'Add New Job'}
        subtitle={
          locale === 'ar'
            ? 'أدخل المسمى الوظيفي وجهة العمل ونوع الأجر والراتب المبدئي.'
            : 'Enter job title, employer, wage mode, and initial pay rate.'
        }
        locale={locale}
        testID="work-create-job-modal"
        onClose={() => setCreateJobModalVisible(false)}
        footer={
          <View testID="work-create-job-btn">
            <Pressable
              accessibilityRole="button"
              disabled={busy || !jobTitleInput.trim()}
              onPress={() => void handleCreateJob()}
              style={[styles.button, (busy || !jobTitleInput.trim()) && styles.buttonDisabled]}
            >
              <Text style={styles.buttonText}>
                {locale === 'ar' ? 'حفظ الوظيفة' : 'Save Job'}
              </Text>
            </Pressable>
          </View>
        }
      >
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
        {wageMode === 'MONTHLY' && (
          <View style={styles.listGap}>
            <LabeledField
              label={
                locale === 'ar'
                  ? 'أيام الراحة الشهرية المدفوعة (بلا خصم)'
                  : 'Monthly Paid Rest Days (No Deduction)'
              }
              unit={locale === 'ar' ? 'يوم/شهر' : 'days/mo'}
              value={monthlyRestDaysInput}
              onChangeText={setMonthlyRestDaysInput}
              keyboardType="number-pad"
              placeholder="4"
              locale={locale}
              testID="work-job-monthly-rest-input"
            />
            <Text style={[styles.caption, { textAlign: align }]}>
              {locale === 'ar'
                ? 'الراتب الشهري ثابت سواء الشهر 28 أو 30 أو 31. عند غياب بخصم تُحسب قيمة اليوم على:'
                : 'Fixed monthly salary stays full across 28/30/31-day months. Unpaid absence deducts per:'}
            </Text>
            <View style={[styles.chipRow, { flexDirection: rowDir }]}>
              {(['FIXED_30', 'CALENDAR_MONTH_DAYS', 'REQUIRED_WORK_DAYS'] as const).map((dm) => (
                <Pressable
                  key={dm}
                  testID={`work-job-divisor-${dm.toLowerCase()}`}
                  onPress={() => setMonthlyDivisorMode(dm)}
                  style={[
                    styles.inlineActionBtn,
                    monthlyDivisorMode === dm && styles.inlineActionBtnActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.inlineActionText,
                      monthlyDivisorMode === dm && styles.inlineActionTextActive,
                    ]}
                  >
                    {divisorModeLabel(dm, locale)}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}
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
      </ActionSheetModal>

      {/* ==================== EDIT JOB MODAL (Strictly Separated from Create Job) ==================== */}
      <ActionSheetModal
        visible={editingJob !== null}
        title={locale === 'ar' ? 'تعديل بيانات الوظيفة' : 'Edit Job Details'}
        locale={locale}
        testID="work-edit-job-modal"
        onClose={() => setEditingJob(null)}
        footer={
          <View style={[styles.row, { flexDirection: rowDir }]}>
            <Pressable
              testID="work-edit-job-save-btn"
              disabled={busy || !editJobTitle.trim()}
              onPress={() => void handleSaveEditJob()}
              style={[styles.button, styles.half, (busy || !editJobTitle.trim()) && styles.buttonDisabled]}
            >
              <Text style={styles.buttonText}>{locale === 'ar' ? 'حفظ التعديل' : 'Save Changes'}</Text>
            </Pressable>
            <Pressable
              onPress={() => setEditingJob(null)}
              style={[styles.secondaryBtn, styles.half]}
            >
              <Text style={styles.secondaryBtnText}>{locale === 'ar' ? 'إلغاء' : 'Cancel'}</Text>
            </Pressable>
          </View>
        }
      >
        <LabeledField
          label={locale === 'ar' ? 'المسمى الوظيفي' : 'Job Title'}
          required
          value={editJobTitle}
          onChangeText={setEditJobTitle}
          locale={locale}
          testID="work-edit-job-title-input"
        />
        <LabeledField
          label={locale === 'ar' ? 'جهة العمل' : 'Employer'}
          value={editJobEmployer}
          onChangeText={setEditJobEmployer}
          locale={locale}
          testID="work-edit-job-employer-input"
        />
        <View style={[styles.swatchRow, { flexDirection: rowDir }]}>
          {COLOR_SWATCHES.map((hex) => (
            <Pressable
              key={hex}
              onPress={() => setEditJobColor(hex)}
              style={[
                styles.swatch,
                { backgroundColor: hex },
                editJobColor === hex && styles.swatchSelected,
              ]}
            />
          ))}
        </View>
      </ActionSheetModal>

      {/* ==================== EDIT SHIFT TEMPLATE MODAL (Never Mutates Historical Shifts) ==================== */}
      <ActionSheetModal
        visible={editingTemplate !== null}
        title={locale === 'ar' ? 'تعديل قالب الوردية' : 'Edit Shift Template'}
        subtitle={
          locale === 'ar'
            ? 'التعديل يسري على الورديات القادمة فقط ولا يغيّر أي وردية سابقة مسجلة.'
            : 'Edits apply to future shifts only and never alter existing historical shifts.'
        }
        locale={locale}
        testID="work-edit-tpl-modal"
        onClose={() => setEditingTemplate(null)}
        footer={
          <View style={[styles.row, { flexDirection: rowDir }]}>
            <Pressable
              testID="work-edit-tpl-save-btn"
              disabled={busy || !editTplBreakSummary?.isBreakValid || !editTplName.trim()}
              onPress={() => void handleSaveEditTemplate()}
              style={[
                styles.button,
                styles.half,
                (busy || !editTplBreakSummary?.isBreakValid || !editTplName.trim()) &&
                  styles.buttonDisabled,
              ]}
            >
              <Text style={styles.buttonText}>{locale === 'ar' ? 'حفظ التعديل' : 'Save Template'}</Text>
            </Pressable>
            <Pressable
              onPress={() => setEditingTemplate(null)}
              style={[styles.secondaryBtn, styles.half]}
            >
              <Text style={styles.secondaryBtnText}>{locale === 'ar' ? 'إلغاء' : 'Cancel'}</Text>
            </Pressable>
          </View>
        }
      >
        <LabeledField
          label={locale === 'ar' ? 'اسم القالب' : 'Template Name'}
          required
          value={editTplName}
          onChangeText={setEditTplName}
          locale={locale}
          testID="work-edit-tpl-name-input"
        />
        <LabeledField
          label={locale === 'ar' ? 'الاختصار' : 'Abbreviation'}
          value={editTplAbbr}
          onChangeText={setEditTplAbbr}
          locale={locale}
          testID="work-edit-tpl-abbr-input"
        />
        <View style={[styles.row, { flexDirection: rowDir }]}>
          <View style={styles.half}>
            <TimePickerField
              label={locale === 'ar' ? 'وقت البداية' : 'Start Time'}
              value={editTplStart}
              onChange={setEditTplStart}
              locale={locale}
              testID="work-edit-tpl-start-input"
            />
          </View>
          <View style={styles.half}>
            <TimePickerField
              label={locale === 'ar' ? 'وقت النهاية' : 'End Time'}
              value={editTplEnd}
              onChange={setEditTplEnd}
              locale={locale}
              testID="work-edit-tpl-end-input"
            />
          </View>
        </View>
        <BreakManagementFields
          startTimeStr={editTplStart}
          endTimeStr={editTplEnd}
          breakMinInput={editTplBreak}
          onChangeBreakMin={setEditTplBreak}
          breakIsPaid={editTplBreakIsPaid}
          onChangeBreakIsPaid={setEditTplBreakIsPaid}
          locale={locale}
          breakInputTestID="work-edit-tpl-break-input"
          unpaidBtnTestID="work-edit-tpl-break-unpaid-btn"
          paidBtnTestID="work-edit-tpl-break-paid-btn"
          previewTestID="work-edit-tpl-preview"
        />
      </ActionSheetModal>
      <OvertimeEntryModal
        visible={otModalVisible}
        locale={locale}
        localDate={selectedDate}
        currencyMinorUnit={currencyMinorUnit}
        dayShifts={(selectedDayCell?.shifts ?? []).filter((sh) => sh.status !== 'CANCELLED')}
        editingEntry={editingOtEntry}
        busy={busy}
        onClose={() => {
          setOtModalVisible(false);
          setEditingOtEntry(null);
        }}
        onSubmit={(values) => void handleSubmitOvertime(values)}
      />
      {richExporter ? (
        <ExportCenterModal
          visible={exportCenterVisible}
          onClose={() => setExportCenterVisible(false)}
          locale={locale}
          richExporter={richExporter}
          currentBookId={bookId}
          jobs={jobs.map((j) => ({
            id: j.id,
            label: locale === 'ar' ? j.titleAr : j.titleEn,
          }))}
          defaultFormat="XLSX"
          defaultSections={['work', 'overtime', 'payroll', 'leavesAndNotes']}
          exportBytesToExternalDirectory={onExportBytes}
        />
      ) : null}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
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
  dayNoteText: {
    fontSize: 15,
    lineHeight: 22,
    color: LIGHT_PALETTE.textPrimary,
  },
  dayNoteHint: {
    fontSize: 12,
    color: LIGHT_PALETTE.textSecondary,
  },
  card: {
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  headerRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.xs,
  },
  titleDotRow: {
    alignItems: 'center',
    gap: SPACING.xs + 2,
  },
  colorDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  addJobBtn: {
    minHeight: 40,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.workAccent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addJobBtnText: {
    color: LIGHT_PALETTE.onAccent,
    fontWeight: '700',
    fontSize: 13,
  },
  jobListItem: {
    borderWidth: 1.5,
    borderColor: LIGHT_PALETTE.border,
    borderRadius: RADIUS.md,
    padding: SPACING.sm + 2,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
  },
  panelTabBtn: {
    minHeight: 42,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xs,
  },
  panelTabBtnActive: {
    backgroundColor: LIGHT_PALETTE.workAccent,
    borderColor: LIGHT_PALETTE.workAccent,
  },
  panelTabText: {
    fontSize: 13,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  panelTabTextActive: {
    color: LIGHT_PALETTE.onAccent,
  },
  inlineActionBtn: {
    minHeight: 36,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineActionBtnActive: {
    borderColor: LIGHT_PALETTE.workAccent,
    backgroundColor: LIGHT_PALETTE.workAccent,
  },
  inlineActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: LIGHT_PALETTE.workAccent,
  },
  inlineActionTextActive: {
    color: LIGHT_PALETTE.onAccent,
  },
  inlineDangerBtn: {
    minHeight: 36,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: '#F3C5C5',
    backgroundColor: '#FDF2F2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineDangerText: {
    fontSize: 12,
    fontWeight: '700',
    color: LIGHT_PALETTE.negative,
  },
  templateCardSelected: {
    borderWidth: 1.5,
    borderColor: LIGHT_PALETTE.workAccent,
  },
  templateQuickChip: {
    minHeight: 36,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.sm,
    backgroundColor: '#EDE9FE',
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.workAccent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  templateQuickChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: LIGHT_PALETTE.workAccent,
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
  caption: {
    fontSize: TYPOGRAPHY.captionSize,
    color: LIGHT_PALETTE.textSecondary,
  },
  detail: {
    fontSize: 14,
    color: LIGHT_PALETTE.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  row: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  half: {
    flex: 1,
  },
  button: {
    minHeight: TOUCH_TARGET_MIN_DP,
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
  dangerBtn: {
    minHeight: 44,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.negative,
    backgroundColor: '#FDF2F2',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  dangerBtnText: {
    color: LIGHT_PALETTE.negative,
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
