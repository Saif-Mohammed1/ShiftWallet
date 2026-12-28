import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { parseMajorToMinor } from '../../domain/money/money';
import type {
  AccountClass,
  AccountSubType,
  LiquidityClass,
  TransactionKind,
} from '../../domain/ledger/types';
import { rowDirectionForLocale, textAlignForLocale, writingDirectionForLocale } from '../../i18n/direction';
import {
  formatDayGroupHeader,
  formatMonthYearLabel,
  getTodayLocalDate,
  monthBounds,
  shiftYearMonth,
  type AppLocale,
} from '../../i18n/formatDate';
import { formatMoneyDisplay } from '../../i18n/formatMoney';
import type { BudgetService, BudgetStatus } from '../../services/budgetService';
import type {
  BookBalancesSummary,
  LedgerService,
} from '../../services/ledgerService';
import type { PeopleDebtService, PersonRecord, PersonStatement } from '../../services/peopleDebtService';
import type { GameyaService } from '../../services/phase4/gameyaService';
import type { ObligationsAndGoalsService } from '../../services/phase4/obligationsAndGoalsService';
import type { ScheduleService } from '../../services/phase4/scheduleService';
import type { WorkExpenseService } from '../../services/phase4/workExpenseService';
import type { ReconciliationService, ReconciliationSessionRecord } from '../../services/reconciliationService';
import type { HoldRecord, RefundHoldService } from '../../services/refundHoldService';
import type { WorkCoreService } from '../../services/work/workCoreService';
import { ActionSheetModal } from '../../ui/components/ActionSheetModal';
import { LabeledField } from '../../ui/components/LabeledField';
import { ScreenShell } from '../../ui/components/ScreenShell';
import { safeDiagnosticCode, toUserErrorSentence } from '../../ui/errors/errorSentence';
import { useActionLock } from '../../ui/hooks/useActionLock';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';
import type { LedgerNavFilter, PendingQuickAction } from '../shell/AppContext';
import {
  CategoryTagManagerModal,
  type CategoryItem,
  type TagItem,
} from './CategoryTagManagerModal';
import { ObligationsSection } from './ObligationsSection';
import {
  TransactionFormModal,
  type AccountWithBalance,
  type TransactionFormMode,
} from './TransactionFormModal';

export interface FinanceScreenRouteProps {
  readonly ledger: LedgerService;
  readonly peopleDebt?: PeopleDebtService;
  readonly refundHold?: RefundHoldService;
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
  readonly navFilter?: LedgerNavFilter | null;
  readonly onConsumeNavFilter?: () => void;
  readonly pendingQuickAction?: PendingQuickAction | null;
  readonly onConsumePendingQuickAction?: () => PendingQuickAction | null;
}

type FinanceSection = 'ledger' | 'accounts' | 'people' | 'budgets' | 'obligations';

type RegisterRow = Awaited<ReturnType<LedgerService['queryLedgerRegister']>>['items'][number];

const ACCOUNT_TYPE_OPTIONS: readonly {
  readonly subType: AccountSubType;
  readonly accountClass: AccountClass;
  readonly liquidityClass: LiquidityClass;
  readonly labelAr: string;
  readonly labelEn: string;
}[] = [
  { subType: 'CASH', accountClass: 'ASSET', liquidityClass: 'LIQUID', labelAr: 'نقدي', labelEn: 'Cash' },
  { subType: 'BANK', accountClass: 'ASSET', liquidityClass: 'LIQUID', labelAr: 'بنك', labelEn: 'Bank' },
  { subType: 'EWALLET', accountClass: 'ASSET', liquidityClass: 'LIQUID', labelAr: 'محفظة إلكترونية', labelEn: 'E-Wallet' },
  { subType: 'SAVINGS', accountClass: 'ASSET', liquidityClass: 'ALLOCATED_SAVINGS', labelAr: 'ادخار', labelEn: 'Savings' },
  { subType: 'CARD', accountClass: 'LIABILITY', liquidityClass: 'LIABILITY', labelAr: 'بطاقة ائتمان', labelEn: 'Credit Card' },
];

const CURRENCY_OPTIONS = ['EGP', 'USD', 'SAR', 'EUR'] as const;

function kindLabel(kind: TransactionKind, locale: AppLocale): string {
  const map: Record<TransactionKind, { ar: string; en: string }> = {
    EXPENSE: { ar: 'مصروف', en: 'Expense' },
    INCOME: { ar: 'دخل', en: 'Income' },
    TRANSFER: { ar: 'تحويل', en: 'Transfer' },
    OPENING: { ar: 'رصيد افتتاحي', en: 'Opening' },
    ADJUSTMENT: { ar: 'تسوية', en: 'Adjustment' },
    REVERSAL: { ar: 'قيد عكسي', en: 'Reversal' },
    DEBT_EVENT: { ar: 'سلفة / دين', en: 'Debt / IOU' },
    GAMEYA_EVENT: { ar: 'جمعية', en: 'Gameya' },
    REFUND: { ar: 'استرداد', en: 'Refund' },
    PAY_RECEIPT: { ar: 'استلام راتب', en: 'Payroll' },
  };
  const entry = map[kind];
  return entry ? (locale === 'ar' ? entry.ar : entry.en) : kind;
}

function subTypeLabel(subType: AccountSubType, locale: AppLocale): string {
  const opt = ACCOUNT_TYPE_OPTIONS.find((o) => o.subType === subType);
  if (opt) return locale === 'ar' ? opt.labelAr : opt.labelEn;
  return subType;
}

/**
 * Phase 4.1 Finance Screen:
 * - Primary view is the Monthly Transaction Register (day-grouped, searchable, filterable)
 * - Progressive disclosure modals for New Transaction, Add Account, Categories/Tags, Transaction Detail
 * - Full reachability for Expense/Income/Transfer/Split/Mixed/SharedBill/Refund/Holds/Accounts/Budgets/People/Obligations
 * - True RTL alignment, BiDi-safe money, permanent visible labels, keyboard avoidance
 */
export function FinanceScreenRoute({
  ledger,
  peopleDebt,
  refundHold,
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
  navFilter,
  onConsumeNavFilter,
  pendingQuickAction,
  onConsumePendingQuickAction,
}: FinanceScreenRouteProps): React.JSX.Element {
  const todayStr = getTodayLocalDate();
  const [initYear, initMonth] = todayStr.split('-').map(Number);

  const [section, setSection] = useState<FinanceSection>('ledger');
  const [viewYear, setViewYear] = useState(initYear || 2026);
  const [viewMonth, setViewMonth] = useState(initMonth || 12);

  // Register filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterKind, setFilterKind] = useState<TransactionKind | null>(null);
  const [filterAccountId, setFilterAccountId] = useState<string | null>(null);
  const [filterCategoryId, setFilterCategoryId] = useState<string | null>(null);
  const [filterTagId, setFilterTagId] = useState<string | null>(null);

  // Core loaded state
  const [accounts, setAccounts] = useState<readonly AccountWithBalance[]>([]);
  const [summary, setSummary] = useState<BookBalancesSummary | null>(null);
  const [registerItems, setRegisterItems] = useState<readonly RegisterRow[]>([]);
  const [registerTotal, setRegisterTotal] = useState(0);
  const [categories, setCategories] = useState<readonly CategoryItem[]>([]);
  const [tags, setTags] = useState<readonly TagItem[]>([]);
  const [activeHolds, setActiveHolds] = useState<readonly HoldRecord[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);

  // Modals
  const [txnModalVisible, setTxnModalVisible] = useState(false);
  const [txnModalMode, setTxnModalMode] = useState<TransactionFormMode>('EXPENSE');
  const [accountModalVisible, setAccountModalVisible] = useState(false);
  const [catManagerVisible, setCatManagerVisible] = useState(false);
  const [detailTxn, setDetailTxn] = useState<RegisterRow | null>(null);
  const [refundAmountInput, setRefundAmountInput] = useState('');

  // Add Account form state
  const [accountName, setAccountName] = useState('');
  const [accountSubType, setAccountSubType] = useState<AccountSubType>('CASH');
  const [accountCurrency, setAccountCurrency] = useState<string>('EGP');
  const [openingInput, setOpeningInput] = useState('');
  const [openingDateInput, setOpeningDateInput] = useState(todayStr);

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
  const [budgetCategoryId, setBudgetCategoryId] = useState<string | null>(null);
  const [reconActualInput, setReconActualInput] = useState('');
  const [activeRecon, setActiveRecon] = useState<ReconciliationSessionRecord | null>(null);

  const [feedback, setFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);
  const { busy, runExclusive } = useActionLock();

  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);
  const writingDir = writingDirectionForLocale(locale);

  // Apply external navigation drill-down filter (from Reports / Home / Settings)
  useEffect(() => {
    if (!navFilter) return;
    if (navFilter.section) setSection(navFilter.section);
    else setSection('ledger');
    if (navFilter.year && navFilter.month) {
      setViewYear(navFilter.year);
      setViewMonth(navFilter.month);
    }
    setFilterAccountId(navFilter.accountId ?? null);
    setFilterCategoryId(navFilter.categoryId ?? null);
    setFilterTagId(navFilter.tagId ?? null);
    setFilterKind((navFilter.kind as TransactionKind | undefined) ?? null);
    setSearchQuery(navFilter.search ?? '');
    onConsumeNavFilter?.();
  }, [navFilter, onConsumeNavFilter]);

  // Apply pending quick action from Home or Settings
  useEffect(() => {
    if (!pendingQuickAction) return;
    const action = onConsumePendingQuickAction?.() ?? pendingQuickAction;
    if (action === 'EXPENSE' || action === 'INCOME' || action === 'TRANSFER') {
      setSection('ledger');
      setTxnModalMode(action);
      setTxnModalVisible(true);
    } else if (action === 'ACCOUNT') {
      setSection('accounts');
      setAccountModalVisible(true);
    } else if (action === 'CATEGORIES') {
      setCatManagerVisible(true);
    }
  }, [pendingQuickAction, onConsumePendingQuickAction]);

  const bounds = useMemo(() => monthBounds(viewYear, viewMonth), [viewYear, viewMonth]);

  const [periodTotals, setPeriodTotals] = useState<{
    readonly incomeMinor: number;
    readonly expenseMinor: number;
    readonly netMinor: number;
  }>({ incomeMinor: 0, expenseMinor: 0, netMinor: 0 });

  const loadState = useCallback(async () => {
    const [activeAccounts, bookSummary, reg, periodSummary, cats, tagList] = await Promise.all([
      ledger.listAccountsWithBalances(bookId),
      ledger.getBookBalancesSummary(bookId),
      ledger.queryLedgerRegister(bookId, {
        fromDate: bounds.startDate,
        toDate: bounds.endDate,
        accountId: filterAccountId ?? undefined,
        kind: filterKind ?? undefined,
        categoryId: filterCategoryId ?? undefined,
        tagId: filterTagId ?? undefined,
        query: searchQuery || undefined,
        limit: 200,
      }),
      ledger.getPeriodIncomeExpenseSummary(bookId, bounds.startDate, bounds.endDate, {
        accountId: filterAccountId,
        kind: filterKind,
        categoryId: filterCategoryId,
        tagId: filterTagId,
        query: searchQuery || null,
      }),
      ledger.listCategories(bookId),
      ledger.listTags(bookId),
    ]);

    setAccounts(activeAccounts);
    setSummary(bookSummary);
    setRegisterItems(reg.items);
    setRegisterTotal(reg.totalCount);
    setPeriodTotals({
      incomeMinor: periodSummary.grossIncomeMinor,
      expenseMinor: periodSummary.grossExpenseMinor,
      netMinor: periodSummary.netIncomeMinor,
    });
    setCategories(cats);
    setTags(tagList);
    setSelectedAccountId((prev) => {
      if (prev && activeAccounts.some((a) => a.id === prev)) return prev;
      return activeAccounts[0]?.id ?? null;
    });

    if (refundHold) {
      setActiveHolds(await refundHold.listActiveHolds(bookId));
    }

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
  }, [
    bookId,
    bounds.endDate,
    bounds.startDate,
    budgets,
    filterAccountId,
    filterCategoryId,
    filterKind,
    filterTagId,
    ledger,
    peopleDebt,
    refundHold,
    searchQuery,
    selectedPersonId,
  ]);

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

  // Day-grouped register items
  const groupedByDay = useMemo(() => {
    const groups: { readonly localDate: string; readonly items: RegisterRow[] }[] = [];
    for (const item of registerItems) {
      const last = groups[groups.length - 1];
      if (last && last.localDate === item.localDate) {
        last.items.push(item);
      } else {
        groups.push({ localDate: item.localDate, items: [item] });
      }
    }
    return groups;
  }, [registerItems]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() || filterKind || filterAccountId || filterCategoryId || filterTagId,
  );

  const clearAllFilters = () => {
    setSearchQuery('');
    setFilterKind(null);
    setFilterAccountId(null);
    setFilterCategoryId(null);
    setFilterTagId(null);
  };

  const handleShiftMonth = (delta: number) => {
    const next = shiftYearMonth(viewYear, viewMonth, delta);
    setViewYear(next.year);
    setViewMonth(next.month);
  };

  const handleJumpTodayMonth = () => {
    const t = getTodayLocalDate();
    const [y, m] = t.split('-').map(Number);
    if (y && m) {
      setViewYear(y);
      setViewMonth(m);
    }
  };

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
          const typeMeta =
            ACCOUNT_TYPE_OPTIONS.find((o) => o.subType === accountSubType) ?? ACCOUNT_TYPE_OPTIONS[0]!;
          const created = await ledger.createAccount({
            bookId,
            accountClass: typeMeta.accountClass,
            subType: typeMeta.subType,
            liquidityClass: typeMeta.liquidityClass,
            currencyCode: accountCurrency,
            nameEn: name,
            nameAr: name,
          });
          const openingTrimmed = openingInput.trim();
          if (openingTrimmed !== '' && openingTrimmed !== '0') {
            const openingMinor = parseMajorToMinor(openingTrimmed, 2);
            const cleanOpenDate = /^\d{4}-\d{2}-\d{2}$/.test(openingDateInput.trim())
              ? openingDateInput.trim()
              : getTodayLocalDate();
            await ledger.postOpeningBalance({
              bookId,
              accountId: created.id,
              amountMinor: openingMinor,
              localDate: cleanOpenDate,
            });
          }
          setAccountName('');
          setOpeningInput('');
          setAccountSubType('CASH');
          setAccountCurrency('EGP');
          setSelectedAccountId(created.id);
          setAccountModalVisible(false);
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
    [
      accountCurrency,
      accountName,
      accountSubType,
      bookId,
      ledger,
      loadState,
      locale,
      onDataChanged,
      openingDateInput,
      openingInput,
      reportError,
      runExclusive,
    ],
  );

  const handleArchiveAccount = (accId: string) =>
    runExclusive(async () => {
      setFeedback(null);
      try {
        await ledger.archiveAccount(bookId, accId);
        if (filterAccountId === accId) setFilterAccountId(null);
        await loadState();
        onDataChanged?.();
        setFeedback({
          ok: true,
          text: locale === 'ar' ? 'تمت أرشفة الحساب مع الحفاظ على السجل التاريخي.' : 'Account archived safely.',
        });
      } catch (err) {
        reportError(err);
      }
    });

  const handleDeleteAccountIfUnused = (accId: string) =>
    runExclusive(async () => {
      setFeedback(null);
      try {
        await ledger.deleteAccountIfUnused(bookId, accId);
        if (filterAccountId === accId) setFilterAccountId(null);
        await loadState();
        onDataChanged?.();
        setFeedback({
          ok: true,
          text: locale === 'ar' ? 'تم حذف الحساب غير المستخدم نهائيًا.' : 'Unused account deleted.',
        });
      } catch (err) {
        reportError(err);
      }
    });

  const handleReverseTransaction = useCallback(
    (txnId: string) =>
      runExclusive(async () => {
        setFeedback(null);
        try {
          await ledger.reverseTransaction(bookId, txnId, 'User undo/reversal');
          setDetailTxn(null);
          await loadState();
          onDataChanged?.();
          setFeedback({
            ok: true,
            text: locale === 'ar' ? 'تم عكس المعاملة بقيد عكسي موثّق.' : 'Transaction reversed.',
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookId, ledger, loadState, locale, onDataChanged, reportError, runExclusive],
  );

  const handlePostRefund = useCallback(
    (origTxn: RegisterRow) =>
      runExclusive(async () => {
        if (!refundHold) return;
        const targetAcct = origTxn.accountId ?? selectedAccountId;
        if (!targetAcct) return;
        setFeedback(null);
        try {
          const amtMinor = parseMajorToMinor(refundAmountInput.trim(), 2);
          await refundHold.postRefund({
            bookId,
            originalTransactionId: origTxn.id,
            refundToAccountId: targetAcct,
            amountMinor: amtMinor,
            localDate: getTodayLocalDate(),
            note: locale === 'ar' ? `استرداد: ${origTxn.note ?? ''}` : `Refund: ${origTxn.note ?? ''}`,
          });
          setRefundAmountInput('');
          setDetailTxn(null);
          await loadState();
          onDataChanged?.();
          setFeedback({
            ok: true,
            text: locale === 'ar' ? 'تم تسجيل الاسترداد وخصمه من صافي المصروف.' : 'Refund posted.',
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookId, loadState, locale, onDataChanged, refundAmountInput, refundHold, reportError, runExclusive, selectedAccountId],
  );

  const handleReleaseHold = (holdId: string) =>
    runExclusive(async () => {
      if (!refundHold) return;
      setFeedback(null);
      try {
        await refundHold.releaseHold(bookId, holdId);
        await loadState();
        onDataChanged?.();
        setFeedback({ ok: true, text: locale === 'ar' ? 'تم فك الحجز المؤقت.' : 'Hold released.' });
      } catch (err) {
        reportError(err);
      }
    });

  const handleCaptureHold = (holdId: string) =>
    runExclusive(async () => {
      if (!refundHold) return;
      setFeedback(null);
      try {
        await refundHold.captureHold({
          bookId,
          holdId,
          localDate: getTodayLocalDate(),
        });
        await loadState();
        onDataChanged?.();
        setFeedback({ ok: true, text: locale === 'ar' ? 'تم تثبيت الحجز كمصروف فعلي.' : 'Hold captured as expense.' });
      } catch (err) {
        reportError(err);
      }
    });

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
        if (!peopleDebt || !selectedPersonId || (!selectedAccountId && action !== 'offset')) return;
        setFeedback(null);
        try {
          const amountMinor = parseMajorToMinor(debtAmountInput, 2);
          const today = getTodayLocalDate();
          if (action === 'lend' && selectedAccountId) {
            await peopleDebt.lendMoney({
              bookId,
              personId: selectedPersonId,
              fundingAccountId: selectedAccountId,
              currencyCode: 'EGP',
              amountMinor,
              localDate: today,
            });
          } else if (action === 'recover' && selectedAccountId) {
            await peopleDebt.recoverMoney({
              bookId,
              personId: selectedPersonId,
              targetAccountId: selectedAccountId,
              currencyCode: 'EGP',
              amountMinor,
              localDate: today,
            });
          } else if (action === 'borrow' && selectedAccountId) {
            await peopleDebt.borrowMoney({
              bookId,
              personId: selectedPersonId,
              targetAccountId: selectedAccountId,
              currencyCode: 'EGP',
              amountMinor,
              localDate: today,
            });
          } else if (action === 'repay' && selectedAccountId) {
            await peopleDebt.repayMoney({
              bookId,
              personId: selectedPersonId,
              fundingAccountId: selectedAccountId,
              currencyCode: 'EGP',
              amountMinor,
              localDate: today,
            });
          } else if (action === 'offset') {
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
          const name = budgetNameInput.trim() || (locale === 'ar' ? 'ميزانية شهرية' : 'Monthly Budget');
          await budgets.createBudget({
            bookId,
            nameEn: name,
            nameAr: name,
            periodKind: 'MONTHLY',
            currencyCode: summary?.bookCurrency ?? 'EGP',
            categoryId: budgetCategoryId,
            startDate: bounds.startDate,
            endDate: bounds.endDate,
            limitMinor,
          });
          setBudgetNameInput('');
          setBudgetLimitInput('');
          setBudgetCategoryId(null);
          await loadState();
          setFeedback({ ok: true, text: locale === 'ar' ? 'تم إنشاء الميزانية.' : 'Budget created.' });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookId, bounds.endDate, bounds.startDate, budgetCategoryId, budgetLimitInput, budgetNameInput, budgets, loadState, locale, reportError, runExclusive, summary?.bookCurrency],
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
            asOfDate: getTodayLocalDate(),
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

  const bookCurrency = summary?.bookCurrency ?? 'EGP';
  const liquidFormatted = summary
    ? formatMoneyDisplay(summary.availableLiquidMinor, 2, bookCurrency, locale)
    : '—';
  const netWorthFormatted = summary
    ? formatMoneyDisplay(summary.netWorthMinor, 2, bookCurrency, locale)
    : '—';

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.kind === 'EXPENSE' && c.parentId === null),
    [categories],
  );

  const activeFilterCategoryObj = filterCategoryId
    ? categories.find((c) => c.id === filterCategoryId) ?? null
    : null;

  return (
    <ScreenShell testID="screen-finance">
      {/* Compact Header Summary Card */}
      <View style={styles.summaryCard}>
        <View style={[styles.summaryTopRow, { flexDirection: rowDir }]}>
          <View style={styles.summaryCol}>
            <Text style={[styles.caption, { textAlign: align, writingDirection: writingDir }]}>
              {locale === 'ar' ? 'السيولة المتاحة' : 'Available Liquid'}
            </Text>
            <Text testID="finance-available-liquid" style={[styles.amount, { textAlign: align }]}>
              {liquidFormatted}
            </Text>
          </View>
          <View style={styles.summaryCol}>
            <Text style={[styles.caption, { textAlign: align, writingDirection: writingDir }]}>
              {locale === 'ar' ? 'صافي الثروة' : 'Net Worth'}
            </Text>
            <Text testID="finance-net-worth" style={[styles.subAmount, { textAlign: align }]}>
              {netWorthFormatted}
            </Text>
          </View>
        </View>

        <Text testID="finance-account-count" style={[styles.caption, { textAlign: align }]}>
          {locale === 'ar' ? `الحسابات النشطة: ${accounts.length}` : `Active accounts: ${accounts.length}`}
        </Text>

        {/* Sub-tabs */}
        <View style={[styles.segmentRow, { flexDirection: rowDir }]}>
          {(
            [
              ['ledger', 'finance-section-ledger', locale === 'ar' ? 'المعاملات' : 'Ledger'],
              ['accounts', 'finance-section-accounts', locale === 'ar' ? 'الحسابات' : 'Accounts'],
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
              <Text
                numberOfLines={1}
                style={[styles.segmentText, section === key && styles.segmentTextActive]}
              >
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
          <Text style={[styles.feedbackText, { textAlign: align, writingDirection: writingDir }]}>
            {feedback.text}
          </Text>
        </View>
      )}

      {/* ==================== LEDGER / MONTHLY TRANSACTION REGISTER ==================== */}
      {section === 'ledger' && (
        <>
          {/* Quick Action Buttons */}
          <View style={[styles.actionBar, { flexDirection: rowDir }]}>
            <Pressable
              testID="finance-add-txn-btn"
              accessibilityRole="button"
              onPress={() => {
                setTxnModalMode('EXPENSE');
                setTxnModalVisible(true);
              }}
              style={[styles.primaryActionBtn, accounts.length === 0 && styles.buttonDisabled]}
            >
              <Text style={styles.buttonText}>
                {locale === 'ar' ? '+ معاملة' : '+ Transaction'}
              </Text>
            </Pressable>
            <Pressable
              testID="finance-add-account-btn"
              accessibilityRole="button"
              onPress={() => setAccountModalVisible(true)}
              style={styles.secondaryActionBtn}
            >
              <Text style={styles.secondaryBtnText}>
                {locale === 'ar' ? '+ حساب' : '+ Account'}
              </Text>
            </Pressable>
            <Pressable
              testID="finance-manage-categories-btn"
              accessibilityRole="button"
              onPress={() => setCatManagerVisible(true)}
              style={styles.secondaryActionBtn}
            >
              <Text style={styles.secondaryBtnText}>
                {locale === 'ar' ? 'التصنيفات' : 'Categories'}
              </Text>
            </Pressable>
          </View>

          {accounts.length === 0 ? (
            <View testID="finance-empty-onboarding" style={styles.emptyCard}>
              <Text style={[styles.heading, { textAlign: align, writingDirection: writingDir }]}>
                {locale === 'ar' ? 'ابدأ بإضافة أول حساب مالي' : 'Start by adding your first account'}
              </Text>
              <Text style={[styles.caption, { textAlign: align, writingDirection: writingDir }]}>
                {locale === 'ar'
                  ? 'لا توجد بيانات وهمية. أضف حسابك النقدي أو البنكي لتسجيل معاملاتك ومتابعة السيولة والتقارير.'
                  : 'Zero fake data. Add your Cash or Bank account to start recording transactions and tracking liquidity.'}
              </Text>
              <Pressable
                testID="finance-empty-create-account-cta"
                accessibilityRole="button"
                onPress={() => setAccountModalVisible(true)}
                style={styles.button}
              >
                <Text style={styles.buttonText}>
                  {locale === 'ar' ? 'إنشاء أول حساب' : 'Create First Account'}
                </Text>
              </Pressable>
            </View>
          ) : (
            <>
              {/* Month Navigator + Period Summary */}
              <View style={styles.card}>
                <View style={[styles.monthNavRow, { flexDirection: rowDir }]}>
                  <Pressable
                    testID="finance-month-prev"
                    accessibilityRole="button"
                    onPress={() => handleShiftMonth(-1)}
                    style={styles.monthNavBtn}
                  >
                    <Text style={styles.monthNavArrow}>{locale === 'ar' ? '›' : '‹'}</Text>
                  </Pressable>
                  <Text testID="finance-month-label" style={styles.monthNavTitle}>
                    {formatMonthYearLabel(viewYear, viewMonth, locale)}
                  </Text>
                  <Pressable
                    testID="finance-month-next"
                    accessibilityRole="button"
                    onPress={() => handleShiftMonth(1)}
                    style={styles.monthNavBtn}
                  >
                    <Text style={styles.monthNavArrow}>{locale === 'ar' ? '‹' : '›'}</Text>
                  </Pressable>
                  <Pressable
                    testID="finance-month-today"
                    accessibilityRole="button"
                    onPress={handleJumpTodayMonth}
                    style={styles.todayChip}
                  >
                    <Text style={styles.todayChipText}>
                      {locale === 'ar' ? 'الحالي' : 'Today'}
                    </Text>
                  </Pressable>
                </View>

                <View style={[styles.totalsStrip, { flexDirection: rowDir }]}>
                  <View style={styles.totalBox}>
                    <Text style={styles.totalLabel}>{locale === 'ar' ? 'الدخل' : 'Income'}</Text>
                    <Text testID="finance-period-income" style={[styles.totalVal, styles.positiveText]}>
                      {formatMoneyDisplay(periodTotals.incomeMinor, 2, bookCurrency, locale)}
                    </Text>
                  </View>
                  <View style={styles.totalBox}>
                    <Text style={styles.totalLabel}>{locale === 'ar' ? 'المصروف' : 'Expense'}</Text>
                    <Text testID="finance-period-expense" style={[styles.totalVal, styles.negativeText]}>
                      {formatMoneyDisplay(periodTotals.expenseMinor, 2, bookCurrency, locale)}
                    </Text>
                  </View>
                  <View style={styles.totalBox}>
                    <Text style={styles.totalLabel}>{locale === 'ar' ? 'الصافي' : 'Net'}</Text>
                    <Text testID="finance-period-net" style={styles.totalVal}>
                      {formatMoneyDisplay(periodTotals.netMinor, 2, bookCurrency, locale)}
                    </Text>
                  </View>
                </View>
              </View>

              {/* Search & Filter Card */}
              <View style={styles.card}>
                <LabeledField
                  label={locale === 'ar' ? 'البحث في سجل الشهر' : 'Search Monthly Register'}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  placeholder={locale === 'ar' ? 'ابحث بالملاحظة أو التصنيف أو الحساب...' : 'Search by note, category, or account...'}
                  locale={locale}
                  testID="finance-search-input"
                />

                {/* Kind Filter Pills */}
                <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
                  {(
                    [
                      [null, 'finance-filter-all', locale === 'ar' ? 'الكل' : 'All'],
                      ['EXPENSE', 'finance-filter-expense', locale === 'ar' ? 'مصروف' : 'Expense'],
                      ['INCOME', 'finance-filter-income', locale === 'ar' ? 'دخل' : 'Income'],
                      ['TRANSFER', 'finance-filter-transfer', locale === 'ar' ? 'تحويل' : 'Transfer'],
                      ['DEBT_EVENT', 'finance-filter-debt', locale === 'ar' ? 'سلف' : 'Debt'],
                    ] as readonly [TransactionKind | null, string, string][]
                  ).map(([k, tid, lbl]) => (
                    <Pressable
                      key={tid}
                      testID={tid}
                      onPress={() => setFilterKind(k)}
                      style={[styles.chip, filterKind === k && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, filterKind === k && styles.chipTextActive]}>
                        {lbl}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                {/* Account Filter Pills */}
                {accounts.length > 1 && (
                  <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
                    {accounts.map((acc) => {
                      const active = filterAccountId === acc.id;
                      return (
                        <Pressable
                          key={acc.id}
                          onPress={() => setFilterAccountId(active ? null : acc.id)}
                          style={[styles.chip, active && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>
                            {locale === 'ar' ? acc.nameAr : acc.nameEn}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}

                {activeFilterCategoryObj && (
                  <View style={[styles.activeFilterBanner, { flexDirection: rowDir }]}>
                    <Text style={[styles.caption, { textAlign: align }]}>
                      {locale === 'ar'
                        ? `التصنيف المحدد: ${activeFilterCategoryObj.nameAr}`
                        : `Category filter: ${activeFilterCategoryObj.nameEn}`}
                    </Text>
                    <Pressable onPress={() => setFilterCategoryId(null)}>
                      <Text style={styles.clearLink}>×</Text>
                    </Pressable>
                  </View>
                )}

                <View style={[styles.resultMetaRow, { flexDirection: rowDir }]}>
                  <Text testID="finance-recent-count" style={[styles.caption, { textAlign: align }]}>
                    {locale === 'ar'
                      ? `المعاملات المعروضة: ${registerItems.length} من ${registerTotal}`
                      : `Showing ${registerItems.length} of ${registerTotal}`}
                  </Text>
                  {hasActiveFilters && (
                    <Pressable testID="finance-clear-filters-btn" onPress={clearAllFilters}>
                      <Text style={styles.clearLink}>
                        {locale === 'ar' ? 'مسح الفلاتر' : 'Clear filters'}
                      </Text>
                    </Pressable>
                  )}
                </View>
              </View>

              {/* Chronological Day-Grouped Transaction List */}
              <View testID="finance-txn-list" style={styles.txnListWrap}>
                {groupedByDay.length === 0 ? (
                  <View testID="finance-empty-month" style={styles.emptyCard}>
                    <Text style={[styles.detail, { textAlign: align, writingDirection: writingDir }]}>
                      {hasActiveFilters
                        ? locale === 'ar'
                          ? 'لا توجد معاملات مطابقة للبحث أو الفلاتر الحالية.'
                          : 'No transactions match your current search or filters.'
                        : locale === 'ar'
                          ? 'لا توجد معاملات مسجلة في هذا الشهر.'
                          : 'No transactions recorded for this month.'}
                    </Text>
                    {hasActiveFilters ? (
                      <Pressable onPress={clearAllFilters} style={styles.secondaryBtn}>
                        <Text style={styles.secondaryBtnText}>
                          {locale === 'ar' ? 'مسح الفلاتر' : 'Clear Filters'}
                        </Text>
                      </Pressable>
                    ) : (
                      <Pressable
                        onPress={() => {
                          setTxnModalMode('EXPENSE');
                          setTxnModalVisible(true);
                        }}
                        style={styles.button}
                      >
                        <Text style={styles.buttonText}>
                          {locale === 'ar' ? '+ إضافة أول معاملة لهذا الشهر' : '+ Add First Transaction'}
                        </Text>
                      </Pressable>
                    )}
                  </View>
                ) : (
                  groupedByDay.map((group) => (
                    <View key={group.localDate} style={styles.dayGroup}>
                      <Text
                        testID={`finance-day-header-${group.localDate}`}
                        style={[styles.dayHeader, { textAlign: align, writingDirection: writingDir }]}
                      >
                        {formatDayGroupHeader(group.localDate, locale)}
                      </Text>
                      {group.items.map((item) => {
                        const catLabel = item.categoryNameAr
                          ? item.parentCategoryNameAr
                            ? locale === 'ar'
                              ? `${item.parentCategoryNameAr} / ${item.categoryNameAr}`
                              : `${item.parentCategoryNameEn} / ${item.categoryNameEn}`
                            : locale === 'ar'
                              ? item.categoryNameAr
                              : item.categoryNameEn
                          : kindLabel(item.kind, locale);

                        const acctLabel =
                          item.kind === 'TRANSFER' && item.destinationAccountNameAr
                            ? locale === 'ar'
                              ? `${item.accountNameAr ?? ''} ← ${item.destinationAccountNameAr}`
                              : `${item.accountNameEn ?? ''} → ${item.destinationAccountNameEn}`
                            : locale === 'ar'
                              ? item.accountNameAr ?? ''
                              : item.accountNameEn ?? '';

                        const signedMinor =
                          item.kind === 'EXPENSE' ? -item.totalAmountMinor : item.totalAmountMinor;
                        const amountColor =
                          item.kind === 'INCOME' || item.kind === 'PAY_RECEIPT' || item.kind === 'REFUND'
                            ? styles.positiveText
                            : item.kind === 'EXPENSE'
                              ? styles.negativeText
                              : styles.neutralAmtText;

                        return (
                          <Pressable
                            key={item.id}
                            testID={`finance-txn-row-${item.id}`}
                            accessibilityRole="button"
                            onPress={() => {
                              setDetailTxn(item);
                              setRefundAmountInput('');
                            }}
                            style={styles.txnRow}
                          >
                            <View style={[styles.txnTopRow, { flexDirection: rowDir }]}>
                              <View style={styles.txnMainCol}>
                                <Text
                                  style={[styles.txnTitle, { textAlign: align, writingDirection: writingDir }]}
                                >
                                  {catLabel}
                                  {item.isSplit ? (locale === 'ar' ? ' (مقسّم)' : ' (Split)') : ''}
                                </Text>
                                {item.note ? (
                                  <Text
                                    style={[styles.txnNote, { textAlign: align, writingDirection: writingDir }]}
                                  >
                                    {item.note}
                                  </Text>
                                ) : null}
                              </View>
                              <Text style={[styles.txnAmount, amountColor]}>
                                {formatMoneyDisplay(signedMinor, 2, item.primaryCurrency, locale)}
                              </Text>
                            </View>
                            <View style={[styles.txnMetaRow, { flexDirection: rowDir }]}>
                              <Text style={[styles.caption, { textAlign: align }]}>
                                {acctLabel}
                                {item.personName ? ` • ${item.personName}` : ''}
                              </Text>
                              {item.tags.length > 0 && (
                                <Text style={styles.tagInline}>
                                  {item.tags.map((t) => `#${locale === 'ar' ? t.nameAr : t.nameEn}`).join(' ')}
                                </Text>
                              )}
                            </View>
                          </Pressable>
                        );
                      })}
                    </View>
                  ))
                )}

                {registerItems.length > 0 && (
                  <Pressable
                    testID="finance-reverse-latest-btn"
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => {
                      const latest = registerItems[0];
                      if (latest) void handleReverseTransaction(latest.id);
                    }}
                    style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {locale === 'ar' ? 'عكس آخر معاملة في الشهر (Undo)' : 'Reverse Latest in Month (Undo)'}
                    </Text>
                  </Pressable>
                )}
              </View>
            </>
          )}
        </>
      )}

      {/* ==================== ACCOUNTS SECTION ==================== */}
      {section === 'accounts' && (
        <View style={styles.card}>
          <View style={[styles.sectionHeaderRow, { flexDirection: rowDir }]}>
            <Text style={[styles.heading, { textAlign: align }]}>
              {locale === 'ar' ? 'الحسابات والمحافظ' : 'Accounts & Wallets'}
            </Text>
            <Pressable
              testID="finance-accounts-add-btn"
              onPress={() => setAccountModalVisible(true)}
              style={styles.smallPrimaryBtn}
            >
              <Text style={styles.smallPrimaryBtnText}>
                {locale === 'ar' ? '+ حساب جديد' : '+ New Account'}
              </Text>
            </Pressable>
          </View>

          {accounts.length === 0 ? (
            <Text style={[styles.caption, { textAlign: align }]}>
              {locale === 'ar' ? 'لم تُضف أي حسابات بعد.' : 'No accounts added yet.'}
            </Text>
          ) : (
            accounts.map((acc) => (
              <View key={acc.id} testID={`finance-account-card-${acc.nameEn}`} style={styles.accountCard}>
                <View style={[styles.txnTopRow, { flexDirection: rowDir }]}>
                  <View style={styles.txnMainCol}>
                    <Text style={[styles.txnTitle, { textAlign: align }]}>
                      {locale === 'ar' ? acc.nameAr : acc.nameEn}
                    </Text>
                    <Text style={[styles.caption, { textAlign: align }]}>
                      {subTypeLabel(acc.subType, locale)} • {acc.currencyCode}
                    </Text>
                  </View>
                  <Text style={styles.subAmount}>
                    {formatMoneyDisplay(acc.nativeBalanceMinor, 2, acc.currencyCode, locale)}
                  </Text>
                </View>
                <View style={[styles.miniBtnRow, { flexDirection: rowDir }]}>
                  <Pressable
                    onPress={() => {
                      setFilterAccountId(acc.id);
                      setSection('ledger');
                    }}
                    style={styles.miniChip}
                  >
                    <Text style={styles.miniChipText}>
                      {locale === 'ar' ? 'عرض المعاملات' : 'View Transactions'}
                    </Text>
                  </Pressable>
                  <Pressable
                    testID={`finance-archive-account-${acc.nameEn}`}
                    onPress={() => void handleArchiveAccount(acc.id)}
                    style={styles.miniChipDanger}
                  >
                    <Text style={styles.miniChipDangerText}>
                      {locale === 'ar' ? 'أرشفة' : 'Archive'}
                    </Text>
                  </Pressable>
                  <Pressable
                    testID={`finance-delete-account-${acc.nameEn}`}
                    onPress={() => void handleDeleteAccountIfUnused(acc.id)}
                    style={styles.miniChipDanger}
                  >
                    <Text style={styles.miniChipDangerText}>
                      {locale === 'ar' ? 'حذف (إن لم يُستخدم)' : 'Delete Unused'}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ))
          )}
        </View>
      )}

      {/* ==================== PEOPLE & IOUs SECTION ==================== */}
      {section === 'people' && peopleDebt && (
        <View style={styles.card}>
          <Text style={[styles.heading, { textAlign: align, writingDirection: writingDir }]}>
            {locale === 'ar' ? 'الأشخاص والسلف والمقاصة' : 'People, IOUs & Offset'}
          </Text>

          <LabeledField
            label={locale === 'ar' ? 'إضافة شخص جديد' : 'Add New Person'}
            value={personNameInput}
            onChangeText={setPersonNameInput}
            placeholder={locale === 'ar' ? 'مثال: أحمد' : 'e.g. Ahmed'}
            locale={locale}
            testID="people-name-input"
          />
          <View testID="people-create-btn">
            <Pressable
              accessibilityRole="button"
              disabled={busy || !personNameInput.trim()}
              onPress={() => void handleCreatePerson()}
              style={[styles.button, (busy || !personNameInput.trim()) && styles.buttonDisabled]}
            >
              <Text style={styles.buttonText}>
                {locale === 'ar' ? 'إضافة شخص' : 'Add Person'}
              </Text>
            </Pressable>
          </View>

          {people.length > 0 && (
            <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
              {people.map((p) => (
                <Pressable
                  key={p.id}
                  onPress={() => setSelectedPersonId(p.id)}
                  style={[styles.chip, selectedPersonId === p.id && styles.chipActive]}
                >
                  <Text style={[styles.chipText, selectedPersonId === p.id && styles.chipTextActive]}>
                    {p.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}

          {personStatement && (
            <View testID="people-statement-box" style={styles.infoBox}>
              <Text testID="people-selected-name" style={[styles.txnTitle, { textAlign: align }]}>
                {personStatement.person.name} ({people.length})
              </Text>
              <Text testID="people-receivable-total" style={[styles.detail, { textAlign: align }]}>
                {locale === 'ar' ? 'لك عنده: ' : 'Receivable: '}
                {formatMoneyDisplay(personStatement.receivableMinor, 2, personStatement.currencyCode, locale)}
              </Text>
              <Text testID="people-liability-total" style={[styles.detail, { textAlign: align }]}>
                {locale === 'ar' ? 'عليك له: ' : 'Liability: '}
                {formatMoneyDisplay(personStatement.liabilityMinor, 2, personStatement.currencyCode, locale)}
              </Text>
            </View>
          )}

          <LabeledField
            label={locale === 'ar' ? 'مبلغ السلفة / التسوية' : 'IOU / Settlement Amount'}
            unit={bookCurrency}
            value={debtAmountInput}
            onChangeText={setDebtAmountInput}
            keyboardType="decimal-pad"
            placeholder="0"
            locale={locale}
            testID="people-amount-input"
          />

          {(!selectedPersonId || !selectedAccountId) && (
            <Text style={[styles.disabledHint, { textAlign: align }]}>
              {!selectedAccountId
                ? locale === 'ar'
                  ? 'أنشئ حسابًا ماليًا أولًا لتسجيل السلف.'
                  : 'Create an account first to record IOUs.'
                : locale === 'ar'
                  ? 'أضف شخصًا واختره أولًا.'
                  : 'Add and select a person first.'}
            </Text>
          )}

          <View style={[styles.actionRow, { flexDirection: rowDir }]}>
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

          <View style={[styles.actionRow, { flexDirection: rowDir }]}>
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

      {/* ==================== BUDGETS, HOLDS & RECONCILIATION ==================== */}
      {section === 'budgets' && (
        <>
          {budgets && (
            <View style={styles.card}>
              <Text style={[styles.heading, { textAlign: align, writingDirection: writingDir }]}>
                {locale === 'ar' ? 'الميزانيات الشهرية' : 'Monthly Budgets'}
              </Text>
              <LabeledField
                label={locale === 'ar' ? 'اسم الميزانية' : 'Budget Name'}
                value={budgetNameInput}
                onChangeText={setBudgetNameInput}
                placeholder={locale === 'ar' ? 'مثال: ميزانية الطعام' : 'e.g. Food Budget'}
                locale={locale}
                testID="budget-name-input"
              />
              <LabeledField
                label={locale === 'ar' ? 'الحد الأقصى الشهري' : 'Monthly Limit'}
                unit={bookCurrency}
                value={budgetLimitInput}
                onChangeText={setBudgetLimitInput}
                keyboardType="decimal-pad"
                placeholder="1500"
                locale={locale}
                testID="budget-limit-input"
              />
              <Text style={[styles.caption, { textAlign: align }]}>
                {locale === 'ar' ? 'التصنيف (اختياري — اتركه فارغًا لكل المصاريف)' : 'Category (optional — leave empty for all expenses)'}
              </Text>
              <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
                <Pressable
                  onPress={() => setBudgetCategoryId(null)}
                  style={[styles.chip, budgetCategoryId === null && styles.chipActive]}
                >
                  <Text style={[styles.chipText, budgetCategoryId === null && styles.chipTextActive]}>
                    {locale === 'ar' ? 'كل المصاريف' : 'All Expenses'}
                  </Text>
                </Pressable>
                {expenseCategories.slice(0, 10).map((c) => (
                  <Pressable
                    key={c.id}
                    onPress={() => setBudgetCategoryId(c.id)}
                    style={[styles.chip, budgetCategoryId === c.id && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, budgetCategoryId === c.id && styles.chipTextActive]}>
                      {locale === 'ar' ? c.nameAr : c.nameEn}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <View testID="budget-create-btn">
                <Pressable
                  accessibilityRole="button"
                  disabled={busy || !budgetLimitInput.trim()}
                  onPress={() => void handleCreateBudget()}
                  style={[styles.button, (busy || !budgetLimitInput.trim()) && styles.buttonDisabled]}
                >
                  <Text style={styles.buttonText}>{locale === 'ar' ? 'إنشاء ميزانية' : 'Create Budget'}</Text>
                </Pressable>
              </View>
              {budgetList.map((b) => {
                const pct = Math.min(100, Math.max(0, b.percentUsed));
                return (
                  <View key={b.budget.id} testID={`budget-item-${b.budget.id}`} style={styles.infoBox}>
                    <View style={[styles.txnTopRow, { flexDirection: rowDir }]}>
                      <Text style={[styles.txnTitle, { textAlign: align }]}>
                        {locale === 'ar' ? b.budget.nameAr : b.budget.nameEn}
                      </Text>
                      <Text style={styles.caption}>{b.percentUsed}%</Text>
                    </View>
                    <View style={styles.progressTrack}>
                      <View
                        style={[
                          styles.progressFill,
                          {
                            width: `${pct}%`,
                            backgroundColor:
                              b.percentUsed >= 100
                                ? LIGHT_PALETTE.negative
                                : b.percentUsed >= 80
                                  ? LIGHT_PALETTE.warning
                                  : LIGHT_PALETTE.financePrimary,
                          },
                        ]}
                      />
                    </View>
                    <Text style={[styles.caption, { textAlign: align }]}>
                      {formatMoneyDisplay(b.spentMinor, 2, b.budget.currencyCode, locale)} /{' '}
                      {formatMoneyDisplay(b.budget.limitMinor, 2, b.budget.currencyCode, locale)}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}

          {/* Pending Holds Manager (F09 / T10 reachability) */}
          {refundHold && (
            <View style={styles.card}>
              <Text style={[styles.heading, { textAlign: align }]}>
                {locale === 'ar' ? `الحجوزات المؤقتة (${activeHolds.length})` : `Pending Holds (${activeHolds.length})`}
              </Text>
              {activeHolds.length === 0 ? (
                <Text style={[styles.caption, { textAlign: align }]}>
                  {locale === 'ar'
                    ? 'لا توجد حجوزات مؤقتة حاليًا. يمكنك إضافة حجز مؤقت من زر "+ معاملة".'
                    : 'No pending holds. Place a hold from "+ Transaction".'}
                </Text>
              ) : (
                activeHolds.map((h) => (
                  <View key={h.id} testID={`hold-item-${h.id}`} style={styles.infoBox}>
                    <Text style={[styles.detail, { textAlign: align }]}>
                      {h.note ?? (locale === 'ar' ? 'حجز مؤقت' : 'Hold')} •{' '}
                      {formatMoneyDisplay(h.amountMinor, 2, h.currencyCode, locale)}
                    </Text>
                    <View style={[styles.miniBtnRow, { flexDirection: rowDir }]}>
                      <Pressable
                        testID={`hold-capture-${h.id}`}
                        onPress={() => void handleCaptureHold(h.id)}
                        style={styles.miniChip}
                      >
                        <Text style={styles.miniChipText}>
                          {locale === 'ar' ? 'تثبيت كمصروف' : 'Capture'}
                        </Text>
                      </Pressable>
                      <Pressable
                        testID={`hold-release-${h.id}`}
                        onPress={() => void handleReleaseHold(h.id)}
                        style={styles.miniChipDanger}
                      >
                        <Text style={styles.miniChipDangerText}>
                          {locale === 'ar' ? 'فك الحجز' : 'Release'}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ))
              )}
            </View>
          )}

          {reconciliation && (
            <View style={styles.card}>
              <Text style={[styles.heading, { textAlign: align }]}>
                {locale === 'ar' ? 'التسوية والمطابقة' : 'Reconciliation'}
              </Text>
              <LabeledField
                label={locale === 'ar' ? 'الرصيد الفعلي المعدود' : 'Actual Counted Balance'}
                unit={bookCurrency}
                value={reconActualInput}
                onChangeText={setReconActualInput}
                keyboardType="decimal-pad"
                placeholder="0"
                locale={locale}
                testID="recon-actual-input"
              />
              {!selectedAccountId && (
                <Text style={[styles.disabledHint, { textAlign: align }]}>
                  {locale === 'ar' ? 'أنشئ حسابًا أولًا لإجراء التسوية.' : 'Create an account first.'}
                </Text>
              )}
              <View testID="recon-start-btn">
                <Pressable
                  accessibilityRole="button"
                  disabled={busy || !selectedAccountId || !reconActualInput.trim()}
                  onPress={() => void handleStartRecon()}
                  style={[
                    styles.secondaryBtn,
                    (busy || !selectedAccountId || !reconActualInput.trim()) && styles.buttonDisabled,
                  ]}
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

      {/* ==================== OBLIGATIONS SECTION ==================== */}
      {section === 'obligations' && (
        <ObligationsSection
          bookId={bookId}
          bookCurrency={bookCurrency}
          selectedAccountId={selectedAccountId}
          accounts={accounts}
          latestExpenseTransactionId={registerItems.find((t) => t.kind === 'EXPENSE')?.id ?? null}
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

      {/* ==================== MODALS ==================== */}
      <TransactionFormModal
        visible={txnModalVisible}
        initialMode={txnModalMode}
        onClose={() => setTxnModalVisible(false)}
        onSaved={({ localDate }) => {
          // Auto-jump to saved transaction's month if outside currently viewed month (U21)
          const [sy, sm] = localDate.split('-').map(Number);
          if (sy && sm && (sy !== viewYear || sm !== viewMonth)) {
            setViewYear(sy);
            setViewMonth(sm);
          }
          setFeedback({
            ok: true,
            text: locale === 'ar' ? 'تم تسجيل المعاملة بنجاح بقيد متوازن.' : 'Balanced transaction saved.',
          });
          void loadState();
          onDataChanged?.();
        }}
        ledger={ledger}
        peopleDebt={peopleDebt}
        refundHold={refundHold}
        bookId={bookId}
        accounts={accounts}
        categories={categories}
        tags={tags}
        people={people}
        locale={locale}
        defaultDate={
          viewYear === initYear && viewMonth === initMonth
            ? todayStr
            : `${viewYear}-${String(viewMonth).padStart(2, '0')}-01`
        }
      />

      <ActionSheetModal
        visible={accountModalVisible}
        title={locale === 'ar' ? 'إضافة حساب جديد' : 'Add New Account'}
        subtitle={
          locale === 'ar'
            ? 'اختر نوع الحساب والعملة والرصيد الافتتاحي إن وجد.'
            : 'Choose account type, currency, and optional opening balance.'
        }
        locale={locale}
        testID="finance-account-modal"
        onClose={() => setAccountModalVisible(false)}
      >
        <LabeledField
          label={locale === 'ar' ? 'اسم الحساب' : 'Account Name'}
          required
          value={accountName}
          onChangeText={setAccountName}
          placeholder={locale === 'ar' ? 'مثال: Cash أو البنك الأهلي' : 'e.g. Cash or Bank'}
          locale={locale}
          testID="finance-account-name-input"
        />

        <View style={styles.block}>
          <Text style={[styles.caption, { textAlign: align }]}>
            {locale === 'ar' ? 'نوع الحساب' : 'Account Type'}
          </Text>
          <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
            {ACCOUNT_TYPE_OPTIONS.map((opt) => (
              <Pressable
                key={opt.subType}
                testID={`finance-account-type-${opt.subType}`}
                onPress={() => setAccountSubType(opt.subType)}
                style={[styles.chip, accountSubType === opt.subType && styles.chipActive]}
              >
                <Text style={[styles.chipText, accountSubType === opt.subType && styles.chipTextActive]}>
                  {locale === 'ar' ? opt.labelAr : opt.labelEn}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.block}>
          <Text style={[styles.caption, { textAlign: align }]}>
            {locale === 'ar' ? 'العملة' : 'Currency'}
          </Text>
          <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
            {CURRENCY_OPTIONS.map((cur) => (
              <Pressable
                key={cur}
                onPress={() => setAccountCurrency(cur)}
                style={[styles.chip, accountCurrency === cur && styles.chipActive]}
              >
                <Text style={[styles.chipText, accountCurrency === cur && styles.chipTextActive]}>
                  {cur}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <LabeledField
          label={locale === 'ar' ? 'الرصيد الافتتاحي (اختياري)' : 'Opening Balance (optional)'}
          unit={accountCurrency}
          value={openingInput}
          onChangeText={setOpeningInput}
          keyboardType="decimal-pad"
          placeholder="0"
          locale={locale}
          testID="finance-opening-balance-input"
        />

        <LabeledField
          label={locale === 'ar' ? 'تاريخ الرصيد الافتتاحي' : 'Opening Balance Date'}
          value={openingDateInput}
          onChangeText={setOpeningDateInput}
          placeholder="YYYY-MM-DD"
          locale={locale}
          testID="finance-opening-date-input"
        />

        <View testID="finance-create-account-btn">
          <Pressable
            accessibilityRole="button"
            disabled={busy || !accountName.trim()}
            onPress={() => void handleCreateAccount()}
            style={[styles.button, (busy || !accountName.trim()) && styles.buttonDisabled]}
          >
            <Text style={styles.buttonText}>
              {locale === 'ar' ? 'حفظ الحساب' : 'Save Account'}
            </Text>
          </Pressable>
        </View>
      </ActionSheetModal>

      <CategoryTagManagerModal
        visible={catManagerVisible}
        onClose={() => setCatManagerVisible(false)}
        ledger={ledger}
        bookId={bookId}
        locale={locale}
        onChanged={() => {
          void loadState();
          onDataChanged?.();
        }}
      />

      {/* Transaction Detail + Refund + Reverse Modal */}
      <ActionSheetModal
        visible={detailTxn !== null}
        title={locale === 'ar' ? 'تفاصيل المعاملة' : 'Transaction Details'}
        locale={locale}
        testID="finance-txn-detail-modal"
        onClose={() => setDetailTxn(null)}
      >
        {detailTxn && (
          <>
            <View style={styles.infoBox}>
              <Text style={[styles.txnTitle, { textAlign: align }]}>
                {detailTxn.categoryNameAr
                  ? locale === 'ar'
                    ? detailTxn.categoryNameAr
                    : detailTxn.categoryNameEn
                  : kindLabel(detailTxn.kind, locale)}
              </Text>
              <Text style={[styles.subAmount, { textAlign: align }]}>
                {formatMoneyDisplay(detailTxn.totalAmountMinor, 2, detailTxn.primaryCurrency, locale)}
              </Text>
              <Text style={[styles.caption, { textAlign: align }]}>
                {locale === 'ar' ? 'التاريخ: ' : 'Date: '}
                {detailTxn.localDate}
              </Text>
              {detailTxn.accountNameAr && (
                <Text style={[styles.caption, { textAlign: align }]}>
                  {locale === 'ar' ? 'الحساب: ' : 'Account: '}
                  {locale === 'ar' ? detailTxn.accountNameAr : detailTxn.accountNameEn}
                  {detailTxn.destinationAccountNameAr
                    ? ` → ${locale === 'ar' ? detailTxn.destinationAccountNameAr : detailTxn.destinationAccountNameEn}`
                    : ''}
                </Text>
              )}
              {detailTxn.note && (
                <Text style={[styles.detail, { textAlign: align }]}>{detailTxn.note}</Text>
              )}
              {detailTxn.tags.length > 0 && (
                <Text style={[styles.tagInline, { textAlign: align }]}>
                  {detailTxn.tags.map((t) => `#${locale === 'ar' ? t.nameAr : t.nameEn}`).join('  ')}
                </Text>
              )}
            </View>

            {detailTxn.kind === 'EXPENSE' && detailTxn.status === 'POSTED' && refundHold && (
              <View style={styles.refundBox}>
                <Text style={[styles.txnTitle, { textAlign: align }]}>
                  {locale === 'ar' ? 'تسجيل استرداد (Refund)' : 'Record Refund'}
                </Text>
                <LabeledField
                  label={locale === 'ar' ? 'مبلغ الاسترداد' : 'Refund Amount'}
                  unit={detailTxn.primaryCurrency}
                  value={refundAmountInput}
                  onChangeText={setRefundAmountInput}
                  keyboardType="decimal-pad"
                  placeholder={String(detailTxn.totalAmountMinor / 100)}
                  locale={locale}
                  testID="finance-refund-amount-input"
                />
                <Pressable
                  testID="finance-refund-submit-btn"
                  accessibilityRole="button"
                  disabled={busy || !refundAmountInput.trim()}
                  onPress={() => void handlePostRefund(detailTxn)}
                  style={[
                    styles.secondaryBtn,
                    (busy || !refundAmountInput.trim()) && styles.buttonDisabled,
                  ]}
                >
                  <Text style={styles.secondaryBtnText}>
                    {locale === 'ar' ? 'حفظ الاسترداد' : 'Post Refund'}
                  </Text>
                </Pressable>
              </View>
            )}

            {detailTxn.status === 'POSTED' && (
              <Pressable
                testID="finance-detail-reverse-btn"
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void handleReverseTransaction(detailTxn.id)}
                style={[styles.dangerBtn, busy && styles.buttonDisabled]}
              >
                <Text style={styles.dangerBtnText}>
                  {locale === 'ar' ? 'عكس المعاملة (قيد عكسي آمن)' : 'Reverse Transaction (Safe Undo)'}
                </Text>
              </Pressable>
            )}
          </>
        )}
      </ActionSheetModal>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  summaryCard: {
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  summaryTopRow: { justifyContent: 'space-between', gap: SPACING.md },
  summaryCol: { flex: 1, gap: 2 },
  card: {
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  emptyCard: {
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  heading: {
    fontSize: TYPOGRAPHY.headingSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  amount: {
    fontSize: 22,
    fontWeight: '700',
    color: LIGHT_PALETTE.financePrimary,
    fontVariant: ['tabular-nums'],
  },
  subAmount: {
    fontSize: 17,
    fontWeight: '700',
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
    gap: 4,
    marginTop: SPACING.xs,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 40,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
    paddingHorizontal: 2,
  },
  segmentBtnActive: {
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderColor: LIGHT_PALETTE.financePrimary,
  },
  segmentText: {
    fontSize: 12,
    fontWeight: '600',
    color: LIGHT_PALETTE.textPrimary,
  },
  segmentTextActive: {
    color: LIGHT_PALETTE.onAccent,
  },
  actionBar: { gap: SPACING.xs },
  primaryActionBtn: {
    flex: 1.4,
    minHeight: TOUCH_TARGET_MIN_DP,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.sm,
  },
  secondaryActionBtn: {
    flex: 1,
    minHeight: TOUCH_TARGET_MIN_DP,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: LIGHT_PALETTE.surface,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.sm,
  },
  monthNavRow: { alignItems: 'center', justifyContent: 'space-between', gap: SPACING.xs },
  monthNavBtn: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
    justifyContent: 'center',
    alignItems: 'center',
  },
  monthNavArrow: { fontSize: 20, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  monthNavTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: TYPOGRAPHY.bodySize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  todayChip: {
    paddingHorizontal: SPACING.sm,
    height: 36,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.financeSoft,
    justifyContent: 'center',
    alignItems: 'center',
  },
  todayChipText: { fontSize: TYPOGRAPHY.captionSize, fontWeight: '700', color: LIGHT_PALETTE.financePrimary },
  totalsStrip: { gap: SPACING.xs },
  totalBox: {
    flex: 1,
    backgroundColor: LIGHT_PALETTE.background,
    borderRadius: RADIUS.sm,
    padding: SPACING.xs + 2,
    alignItems: 'center',
    gap: 2,
  },
  totalLabel: { fontSize: 11, color: LIGHT_PALETTE.textSecondary },
  totalVal: { fontSize: 13, fontWeight: '700', color: LIGHT_PALETTE.textPrimary, fontVariant: ['tabular-nums'] },
  positiveText: { color: LIGHT_PALETTE.positive },
  negativeText: { color: LIGHT_PALETTE.negative },
  neutralAmtText: { color: LIGHT_PALETTE.workAccent },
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
  activeFilterBanner: {
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: SPACING.xs + 2,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.financeSoft,
  },
  resultMetaRow: { justifyContent: 'space-between', alignItems: 'center' },
  clearLink: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.financePrimary, fontWeight: '700' },
  txnListWrap: { gap: SPACING.sm },
  dayGroup: { gap: SPACING.xs },
  dayHeader: {
    fontSize: TYPOGRAPHY.captionSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textSecondary,
    paddingHorizontal: SPACING.xs,
  },
  txnRow: {
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    padding: SPACING.sm + 2,
    gap: 4,
  },
  txnTopRow: { justifyContent: 'space-between', alignItems: 'flex-start', gap: SPACING.sm },
  txnMainCol: { flex: 1, gap: 2 },
  txnTitle: { fontSize: TYPOGRAPHY.bodySize, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  txnNote: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.textSecondary },
  txnAmount: { fontSize: TYPOGRAPHY.bodySize, fontWeight: '700', fontVariant: ['tabular-nums'] },
  txnMetaRow: { justifyContent: 'space-between', alignItems: 'center', gap: SPACING.xs },
  tagInline: { fontSize: 11, color: LIGHT_PALETTE.financePrimary, fontWeight: '600' },
  sectionHeaderRow: { justifyContent: 'space-between', alignItems: 'center', gap: SPACING.sm },
  smallPrimaryBtn: {
    paddingHorizontal: SPACING.sm,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.financePrimary,
  },
  smallPrimaryBtnText: { fontSize: TYPOGRAPHY.captionSize, fontWeight: '700', color: LIGHT_PALETTE.onAccent },
  accountCard: {
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    borderRadius: RADIUS.md,
    padding: SPACING.sm + 2,
    backgroundColor: LIGHT_PALETTE.background,
    gap: SPACING.xs,
  },
  miniBtnRow: { gap: SPACING.xs },
  miniChip: {
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.surface,
  },
  miniChipText: { fontSize: TYPOGRAPHY.captionSize, fontWeight: '600', color: LIGHT_PALETTE.financePrimary },
  miniChipDanger: {
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: '#F3C5C5',
    backgroundColor: '#FDF2F2',
  },
  miniChipDangerText: { fontSize: TYPOGRAPHY.captionSize, fontWeight: '600', color: LIGHT_PALETTE.negative },
  progressTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: LIGHT_PALETTE.border,
    overflow: 'hidden',
    marginVertical: 4,
  },
  progressFill: { height: 8, borderRadius: 4 },
  disabledHint: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.warning },
  block: { gap: SPACING.xs },
  refundBox: {
    padding: SPACING.sm,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
    gap: SPACING.xs,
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
  dangerBtn: {
    minHeight: TOUCH_TARGET_MIN_DP,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#FDF2F2',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.negative,
    paddingHorizontal: SPACING.md,
  },
  dangerBtnText: { color: LIGHT_PALETTE.negative, fontSize: TYPOGRAPHY.bodySize, fontWeight: '700' },
  secondaryBtnText: {
    color: LIGHT_PALETTE.textPrimary,
    fontSize: TYPOGRAPHY.captionSize,
    fontWeight: '600',
  },
  buttonDisabled: { opacity: 0.45 },
  buttonText: { color: LIGHT_PALETTE.onAccent, fontSize: TYPOGRAPHY.bodySize, fontWeight: '700' },
  actionRow: { gap: SPACING.sm },
  half: { flex: 1 },
  infoBox: {
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    gap: 4,
  },
  feedbackBox: { padding: SPACING.md, borderRadius: RADIUS.md },
  feedbackOk: { backgroundColor: LIGHT_PALETTE.financeSoft },
  feedbackErr: { backgroundColor: '#FEE2E2' },
  feedbackText: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.textPrimary, fontWeight: '600' },
});
