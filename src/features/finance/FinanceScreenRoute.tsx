import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';

import { getDefaultCurrencyMinorUnit, parseMajorToMinor } from '../../domain/money/money';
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
  AccountGroupRecord,
  BookBalancesSummary,
  CurrencyRecord,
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
import { AccountPickerField } from '../../ui/components/AccountPickerField';
import { ActionSheetModal } from '../../ui/components/ActionSheetModal';
import { CurrencyPickerModal } from '../../ui/components/CurrencyPickerModal';
import { DatePickerField } from '../../ui/components/DatePickerField';
import { LabeledField } from '../../ui/components/LabeledField';
import { ScreenShell } from '../../ui/components/ScreenShell';
import { safeDiagnosticCode, toUserErrorSentence } from '../../ui/errors/errorSentence';
import { useActionLock } from '../../ui/hooks/useActionLock';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';
import type { LedgerNavFilter, PendingQuickAction } from '../shell/AppContext';
import { AccountGroupsModal } from './AccountGroupsModal';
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
import { RulesManagerModal } from './RulesManagerModal';
import { strToU8 } from 'fflate';
import type { AttachmentRecord, AttachmentVaultService } from '../../services/phase5/attachmentVaultService';
import type { RulesAndBulkService } from '../../services/phase5/rulesAndBulkService';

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
  readonly rulesAndBulk?: RulesAndBulkService;
  readonly attachments?: AttachmentVaultService;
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
  { subType: 'RECEIVABLE', accountClass: 'ASSET', liquidityClass: 'RECEIVABLE', labelAr: 'مستحقات', labelEn: 'Receivable' },
  { subType: 'LIABILITY', accountClass: 'LIABILITY', liquidityClass: 'LIABILITY', labelAr: 'التزام', labelEn: 'Liability' },
  { subType: 'CUSTODY', accountClass: 'ASSET', liquidityClass: 'CUSTODY', labelAr: 'أمانة / عهدة', labelEn: 'Custody' },
  { subType: 'RESTRICTED_REWARDS', accountClass: 'ASSET', liquidityClass: 'RESTRICTED', labelAr: 'مكافآت وقسائم', labelEn: 'Rewards' },
];

const ACCOUNT_COLOR_SWATCHES = ['#0F766E', '#1D4ED8', '#6D28D9', '#B45309', '#BE123C', '#047857'] as const;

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

function localizeSystemNote(note: string | null, locale: AppLocale): string | null {
  if (!note) return null;
  if (locale === 'ar' && note.trim() === 'Opening balance') {
    return 'رصيد افتتاحي';
  }
  return note;
}

/**
 * Phase 4.2 Finance Screen:
 * - Race-free stable-ID selection across People, Accounts, and Groups (P0 R02 / R07 / R08)
 * - Organizational Account Groups (F02) with collapsible sections, per-currency subtotals,
 *   safe archive-with-move, and zero-posting account group moves
 * - Searchable 40-currency ISO catalog with accurate minor units & visual DatePickerField
 * - Primary Monthly Transaction Register with group/account/category/kind/search filters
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
  rulesAndBulk,
  attachments,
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
  const [filterGroupId, setFilterGroupId] = useState<string | null>(null);
  const [filterCategoryId, setFilterCategoryId] = useState<string | null>(null);
  const [filterTagId, setFilterTagId] = useState<string | null>(null);

  // Core loaded state
  const [accounts, setAccounts] = useState<readonly AccountWithBalance[]>([]);
  const [archivedAccounts, setArchivedAccounts] = useState<readonly AccountWithBalance[]>([]);
  const [showArchivedAccounts, setShowArchivedAccounts] = useState(false);
  const [accountGroups, setAccountGroups] = useState<readonly AccountGroupRecord[]>([]);
  const [currencies, setCurrencies] = useState<readonly CurrencyRecord[]>([]);
  const [summary, setSummary] = useState<BookBalancesSummary | null>(null);
  const [registerItems, setRegisterItems] = useState<readonly RegisterRow[]>([]);
  const [registerTotal, setRegisterTotal] = useState(0);
  const [categories, setCategories] = useState<readonly CategoryItem[]>([]);
  const [tags, setTags] = useState<readonly TagItem[]>([]);
  const [activeHolds, setActiveHolds] = useState<readonly HoldRecord[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);

  // Modals & Phase 5 Bulk Edit / Attachments state
  const [txnModalVisible, setTxnModalVisible] = useState(false);
  const [txnModalMode, setTxnModalMode] = useState<TransactionFormMode>('EXPENSE');
  const [accountModalVisible, setAccountModalVisible] = useState(false);
  const [groupsModalVisible, setGroupsModalVisible] = useState(false);
  const [currencyPickerVisible, setCurrencyPickerVisible] = useState(false);
  const [catManagerVisible, setCatManagerVisible] = useState(false);
  const [rulesModalVisible, setRulesModalVisible] = useState(false);
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkSelectedIds, setBulkSelectedIds] = useState<readonly string[]>([]);
  const [detailTxn, setDetailTxn] = useState<RegisterRow | null>(null);
  const [detailAttachments, setDetailAttachments] = useState<readonly AttachmentRecord[]>([]);
  const [attReceiptInput, setAttReceiptInput] = useState('');
  const [refundAmountInput, setRefundAmountInput] = useState('');

  // Add Account form state (STRICTLY separated from Edit Account state!)
  const [accountName, setAccountName] = useState('');
  const [accountSubType, setAccountSubType] = useState<AccountSubType>('CASH');
  const [accountCurrency, setAccountCurrency] = useState<string>('EGP');
  const [accountGroupId, setAccountGroupId] = useState<string | null>(null);
  const [accountColor, setAccountColor] = useState<string>(ACCOUNT_COLOR_SWATCHES[0]);
  const [openingInput, setOpeningInput] = useState('');
  const [openingDateInput, setOpeningDateInput] = useState(todayStr);

  // Edit Account modal state (organizational edits only — never changes currency/type/liquidity!)
  const [editingAccount, setEditingAccount] = useState<AccountWithBalance | null>(null);
  const [editAccountName, setEditAccountName] = useState('');
  const [editAccountGroupId, setEditAccountGroupId] = useState<string | null>(null);
  const [editAccountSortInput, setEditAccountSortInput] = useState('0');
  const [editAccountColor, setEditAccountColor] = useState<string>(ACCOUNT_COLOR_SWATCHES[0]);
  const [inlineGroupOpen, setInlineGroupOpen] = useState(false);
  const [inlineGroupName, setInlineGroupName] = useState('');

  // People & IOUs state (race-free stable-ID selection via ref + monotonic sequence!)
  const [people, setPeople] = useState<readonly PersonRecord[]>([]);
  const [archivedPeople, setArchivedPeople] = useState<readonly PersonRecord[]>([]);
  const [showArchivedPeople, setShowArchivedPeople] = useState(false);
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [personSelectionLost, setPersonSelectionLost] = useState(false);
  const [personStatement, setPersonStatement] = useState<PersonStatement | null>(null);
  const [personNameInput, setPersonNameInput] = useState('');
  const [editingPersonId, setEditingPersonId] = useState<string | null>(null);
  const [editPersonNameInput, setEditPersonNameInput] = useState('');
  const [debtAmountInput, setDebtAmountInput] = useState('');
  const [offsetConsent, setOffsetConsent] = useState(false);

  // Stable refs & monotonic request tokens preventing stale async overwrites (R02 / Section 2)
  const selectedPersonIdRef = useRef<string | null>(null);
  const selectedAccountIdRef = useRef<string | null>(null);
  const personSelectionLostRef = useRef(false);
  const stateReqSeqRef = useRef(0);
  const personStmtReqSeqRef = useRef(0);

  const selectPersonStable = useCallback((id: string | null) => {
    selectedPersonIdRef.current = id;
    setSelectedPersonId(id);
    if (id !== null) {
      personSelectionLostRef.current = false;
      setPersonSelectionLost(false);
    }
  }, []);

  const markPersonSelectionLost = useCallback((lost: boolean) => {
    personSelectionLostRef.current = lost;
    setPersonSelectionLost(lost);
  }, []);

  const selectAccountStable = useCallback((id: string | null) => {
    selectedAccountIdRef.current = id;
    setSelectedAccountId(id);
  }, []);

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
    setFilterGroupId(null);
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

  const loadPersonStatementOnly = useCallback(
    async (personId: string | null, currencyCode: string) => {
      const reqId = ++personStmtReqSeqRef.current;
      if (!peopleDebt || !personId) {
        if (reqId === personStmtReqSeqRef.current) setPersonStatement(null);
        return;
      }
      try {
        const stmt = await peopleDebt.getPersonStatement(bookId, personId, currencyCode);
        if (reqId !== personStmtReqSeqRef.current) return;
        // Double-check the statement still matches the active ref selection!
        if (selectedPersonIdRef.current !== personId) return;
        setPersonStatement(stmt);
      } catch {
        if (reqId !== personStmtReqSeqRef.current) return;
        setPersonStatement(null);
      }
    },
    [bookId, peopleDebt],
  );

  // NOTE: selectedPersonId & selectedAccountId are intentionally NOT dependencies of loadState!
  // We read their latest values from refs so user taps NEVER trigger full Finance reloads or stale overwrites.
  const loadState = useCallback(async () => {
    const reqId = ++stateReqSeqRef.current;
    const [allAccounts, groupList, curList, bookSummary, reg, periodSummary, cats, tagList] = await Promise.all([
      ledger.listAccountsWithBalances(bookId, { includeArchived: true }),
      ledger.listAccountGroups(bookId),
      ledger.listCurrencies(),
      ledger.getBookBalancesSummary(bookId),
      ledger.queryLedgerRegister(bookId, {
        fromDate: bounds.startDate,
        toDate: bounds.endDate,
        accountId: filterAccountId ?? undefined,
        accountGroupId: filterGroupId ?? undefined,
        kind: filterKind ?? undefined,
        categoryId: filterCategoryId ?? undefined,
        tagId: filterTagId ?? undefined,
        query: searchQuery || undefined,
        limit: 200,
      }),
      ledger.getPeriodIncomeExpenseSummary(bookId, bounds.startDate, bounds.endDate, {
        accountId: filterAccountId,
        accountGroupId: filterGroupId,
        kind: filterKind,
        categoryId: filterCategoryId,
        tagId: filterTagId,
        query: searchQuery || null,
      }),
      ledger.listCategories(bookId),
      ledger.listTags(bookId),
    ]);
    if (reqId !== stateReqSeqRef.current) return;

    const activeAccounts = allAccounts.filter((a) => a.archivedAtUtc === null);
    const archivedAccts = allAccounts.filter((a) => a.archivedAtUtc !== null);

    setAccounts(activeAccounts);
    setArchivedAccounts(archivedAccts);
    setAccountGroups(groupList);
    setCurrencies(curList);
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

    const curAcctId = selectedAccountIdRef.current;
    if (curAcctId && activeAccounts.some((a) => a.id === curAcctId)) {
      // Preserve user's chosen account cleanly
    } else {
      const fallbackAcctId = activeAccounts[0]?.id ?? null;
      selectedAccountIdRef.current = fallbackAcctId;
      setSelectedAccountId(fallbackAcctId);
    }

    if (refundHold) {
      const holds = await refundHold.listActiveHolds(bookId);
      if (reqId !== stateReqSeqRef.current) return;
      setActiveHolds(holds);
    }

    if (peopleDebt) {
      const allPeople = await peopleDebt.listPeople(bookId, { includeArchived: true });
      if (reqId !== stateReqSeqRef.current) return;
      const activePeople = allPeople.filter((p) => p.archivedAtUtc === null);
      const archPeople = allPeople.filter((p) => p.archivedAtUtc !== null);
      setPeople(activePeople);
      setArchivedPeople(archPeople);

      const curPersonId = selectedPersonIdRef.current;
      let resolvedPersonId: string | null = curPersonId;
      if (curPersonId !== null) {
        if (!activePeople.some((p) => p.id === curPersonId)) {
          // NEVER silently switch to activePeople[0] when the user's selected person vanished!
          resolvedPersonId = null;
          selectedPersonIdRef.current = null;
          setSelectedPersonId(null);
          markPersonSelectionLost(true);
        }
      } else if (activePeople.length > 0 && !personSelectionLostRef.current) {
        resolvedPersonId = activePeople[0]!.id;
        selectedPersonIdRef.current = resolvedPersonId;
        setSelectedPersonId(resolvedPersonId);
      }

      const stmtCurrency =
        activeAccounts.find((a) => a.id === selectedAccountIdRef.current)?.currencyCode ??
        bookSummary.bookCurrency;
      await loadPersonStatementOnly(resolvedPersonId, stmtCurrency);
    }

    if (budgets) {
      const bList = await budgets.listBudgetStatuses(bookId);
      if (reqId !== stateReqSeqRef.current) return;
      setBudgetList(bList);
    }
  }, [
    bookId,
    bounds.endDate,
    bounds.startDate,
    budgets,
    filterAccountId,
    filterCategoryId,
    filterGroupId,
    filterKind,
    filterTagId,
    ledger,
    loadPersonStatementOnly,
    markPersonSelectionLost,
    peopleDebt,
    refundHold,
    searchQuery,
  ]);

  useEffect(() => {
    void loadState();
  }, [loadState, revision]);

  // Dedicated lightweight effect when user switches selectedPersonId or selectedAccountId (ZERO full-screen reload!)
  const activeSelectedAccount = useMemo(
    () => accounts.find((a) => a.id === selectedAccountId) ?? null,
    [accounts, selectedAccountId],
  );
  const peopleCurrency = activeSelectedAccount?.currencyCode ?? summary?.bookCurrency ?? 'EGP';

  useEffect(() => {
    if (!peopleDebt) return;
    void loadPersonStatementOnly(selectedPersonId, peopleCurrency);
  }, [loadPersonStatementOnly, peopleCurrency, peopleDebt, selectedPersonId]);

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
    searchQuery.trim() || filterKind || filterAccountId || filterGroupId || filterCategoryId || filterTagId,
  );

  const clearAllFilters = () => {
    setSearchQuery('');
    setFilterKind(null);
    setFilterAccountId(null);
    setFilterGroupId(null);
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
          const minorUnit =
            currencies.find((c) => c.code === accountCurrency)?.minorUnit ??
            getDefaultCurrencyMinorUnit(accountCurrency);
          const created = await ledger.createAccount({
            bookId,
            accountClass: typeMeta.accountClass,
            subType: typeMeta.subType,
            liquidityClass: typeMeta.liquidityClass,
            currencyCode: accountCurrency,
            nameEn: name,
            nameAr: name,
            groupId: accountGroupId,
            color: accountColor,
          });
          const openingTrimmed = openingInput.trim();
          if (openingTrimmed !== '' && openingTrimmed !== '0') {
            const openingMinor = parseMajorToMinor(openingTrimmed, minorUnit);
            const cleanOpenDate = /^\d{4}-\d{2}-\d{2}$/.test(openingDateInput.trim())
              ? openingDateInput.trim()
              : getTodayLocalDate();
            await ledger.postOpeningBalance({
              bookId,
              accountId: created.id,
              amountMinor: openingMinor,
              localDate: cleanOpenDate,
              note: locale === 'ar' ? 'رصيد افتتاحي' : 'Opening balance',
            });
          }
          setAccountName('');
          setOpeningInput('');
          setAccountSubType('CASH');
          setAccountCurrency(summary?.bookCurrency ?? 'EGP');
          setAccountGroupId(null);
          setAccountColor(ACCOUNT_COLOR_SWATCHES[0]);
          selectAccountStable(created.id);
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
      accountColor,
      accountCurrency,
      accountGroupId,
      accountName,
      accountSubType,
      bookId,
      currencies,
      ledger,
      loadState,
      locale,
      onDataChanged,
      openingDateInput,
      openingInput,
      reportError,
      runExclusive,
      selectAccountStable,
      summary?.bookCurrency,
    ],
  );

  const openEditAccountModal = useCallback(
    (acc: AccountWithBalance) => {
      setEditingAccount(acc);
      setEditAccountName(locale === 'ar' ? acc.nameAr : acc.nameEn);
      setEditAccountGroupId(acc.groupId ?? null);
      setEditAccountSortInput(String(acc.sortOrder ?? 0));
      setEditAccountColor(acc.color ?? ACCOUNT_COLOR_SWATCHES[0]);
      setInlineGroupOpen(false);
      setInlineGroupName('');
    },
    [locale],
  );

  const handleQuickCreateGroup = useCallback(
    (target: 'create' | 'edit') =>
      runExclusive(async () => {
        const trimmed = inlineGroupName.trim();
        if (!trimmed) return;
        setFeedback(null);
        try {
          const created = await ledger.createAccountGroup({
            bookId,
            nameEn: trimmed,
            nameAr: trimmed,
            sortOrder: accountGroups.length,
          });
          setInlineGroupName('');
          setInlineGroupOpen(false);
          if (target === 'create') {
            setAccountGroupId(created.id);
          } else {
            setEditAccountGroupId(created.id);
          }
          await loadState();
          onDataChanged?.();
        } catch (err) {
          reportError(err);
        }
      }),
    [
      accountGroups.length,
      bookId,
      inlineGroupName,
      ledger,
      loadState,
      onDataChanged,
      reportError,
      runExclusive,
    ],
  );

  const handleSaveEditAccount = useCallback(
    () =>
      runExclusive(async () => {
        if (!editingAccount) return;
        setFeedback(null);
        try {
          const trimmed = editAccountName.trim();
          if (!trimmed) {
            setFeedback({
              ok: false,
              text: locale === 'ar' ? 'أدخل اسم الحساب.' : 'Enter an account name.',
            });
            return;
          }
          const parsedSort = Number.parseInt(editAccountSortInput.trim(), 10);
          await ledger.updateAccount(bookId, editingAccount.id, {
            nameEn: trimmed,
            nameAr: trimmed,
            groupId: editAccountGroupId,
            sortOrder: Number.isFinite(parsedSort) ? parsedSort : editingAccount.sortOrder ?? 0,
            color: editAccountColor,
          });
          setEditingAccount(null);
          await loadState();
          onDataChanged?.();
          setFeedback({
            ok: true,
            text:
              locale === 'ar'
                ? 'تم تحديث بيانات الحساب ونقله للمجموعة دون أي أثر محاسبي.'
                : 'Account updated cleanly with zero accounting impact.',
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [
      bookId,
      editAccountColor,
      editAccountGroupId,
      editAccountName,
      editAccountSortInput,
      editingAccount,
      ledger,
      loadState,
      locale,
      onDataChanged,
      reportError,
      runExclusive,
    ],
  );

  const handleToggleGroupCollapse = useCallback(
    (group: AccountGroupRecord) =>
      runExclusive(async () => {
        try {
          await ledger.updateAccountGroup(bookId, group.id, { isCollapsed: !group.isCollapsed });
          await loadState();
        } catch (err) {
          reportError(err);
        }
      }),
    [bookId, ledger, loadState, reportError, runExclusive],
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

  const handleUnarchiveAccount = (accId: string) =>
    runExclusive(async () => {
      setFeedback(null);
      try {
        await ledger.unarchiveAccount(bookId, accId);
        await loadState();
        onDataChanged?.();
        setFeedback({
          ok: true,
          text: locale === 'ar' ? 'تمت إعادة تفعيل الحساب بنجاح.' : 'Account reactivated.',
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

  useEffect(() => {
    if (!detailTxn || !attachments) {
      setDetailAttachments([]);
      return;
    }
    void attachments
      .listAttachmentsForOwner(bookId, 'TXN', detailTxn.id)
      .then(setDetailAttachments)
      .catch(() => setDetailAttachments([]));
  }, [attachments, bookId, detailTxn]);

  const toggleBulkSelect = useCallback((txnId: string) => {
    setBulkSelectedIds((prev) =>
      prev.includes(txnId) ? prev.filter((id) => id !== txnId) : [...prev, txnId],
    );
  }, []);

  const handleBulkMarkReconciled = useCallback(
    () =>
      runExclusive(async () => {
        if (!rulesAndBulk || bulkSelectedIds.length === 0) return;
        setFeedback(null);
        try {
          const res = await rulesAndBulk.bulkUpdateTransactionMetadata({
            bookId,
            transactionIds: bulkSelectedIds,
            setReconciled: true,
            reason: 'User bulk review confirmation',
          });
          setBulkSelectedIds([]);
          setBulkMode(false);
          await loadState();
          onDataChanged?.();
          setFeedback({
            ok: true,
            text:
              locale === 'ar'
                ? `تمت مراجعة ${res.updatedCount} معاملة وتوثيق التعديل في سجل التدقيق.`
                : `Marked ${res.updatedCount} transaction(s) reviewed (audited).`,
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookId, bulkSelectedIds, loadState, locale, onDataChanged, reportError, rulesAndBulk, runExclusive],
  );

  const handleBulkApplyTag = useCallback(
    (tagId: string) =>
      runExclusive(async () => {
        if (!rulesAndBulk || bulkSelectedIds.length === 0) return;
        setFeedback(null);
        try {
          const res = await rulesAndBulk.bulkUpdateTransactionMetadata({
            bookId,
            transactionIds: bulkSelectedIds,
            addTagIds: [tagId],
            reason: 'User bulk tag assignment',
          });
          setBulkSelectedIds([]);
          setBulkMode(false);
          await loadState();
          onDataChanged?.();
          setFeedback({
            ok: true,
            text:
              locale === 'ar'
                ? `تم إضافة الوسم إلى ${res.updatedCount} معاملة بنجاح.`
                : `Added tag to ${res.updatedCount} transaction(s).`,
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookId, bulkSelectedIds, loadState, locale, onDataChanged, reportError, rulesAndBulk, runExclusive],
  );

  const handleAttachReceiptNote = useCallback(
    (txn: RegisterRow) =>
      runExclusive(async () => {
        if (!attachments || !attReceiptInput.trim()) return;
        setFeedback(null);
        try {
          const content = attReceiptInput.trim();
          const safeStamp = txn.localDate.replace(/[^0-9]/g, '');
          await attachments.attachFile({
            bookId,
            ownerType: 'TXN',
            ownerId: txn.id,
            fileName: `receipt_${safeStamp}_${detailAttachments.length + 1}.txt`,
            mimeType: 'text/plain',
            bytes: strToU8(content),
          });
          setAttReceiptInput('');
          const list = await attachments.listAttachmentsForOwner(bookId, 'TXN', txn.id);
          setDetailAttachments(list);
          onDataChanged?.();
          setFeedback({
            ok: true,
            text:
              locale === 'ar'
                ? 'تم تشفير وحفظ المرفق داخل الخزنة المشفرة (AES-256-GCM).'
                : 'Encrypted attachment saved to private vault (AES-256-GCM).',
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [attReceiptInput, attachments, bookId, detailAttachments.length, locale, onDataChanged, reportError, runExclusive],
  );

  const handleDeleteAttachment = useCallback(
    (attId: string, txnId: string) =>
      runExclusive(async () => {
        if (!attachments) return;
        try {
          await attachments.deleteAttachment(attId);
          const list = await attachments.listAttachmentsForOwner(bookId, 'TXN', txnId);
          setDetailAttachments(list);
          onDataChanged?.();
        } catch (err) {
          reportError(err);
        }
      }),
    [attachments, bookId, onDataChanged, reportError, runExclusive],
  );

  const handlePostRefund = useCallback(
    (origTxn: RegisterRow) =>
      runExclusive(async () => {
        if (!refundHold) return;
        const targetAcct = origTxn.accountId ?? selectedAccountIdRef.current;
        if (!targetAcct) return;
        setFeedback(null);
        try {
          const minorUnit = getDefaultCurrencyMinorUnit(origTxn.primaryCurrency);
          const amtMinor = parseMajorToMinor(refundAmountInput.trim(), minorUnit);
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
    [bookId, loadState, locale, onDataChanged, refundAmountInput, refundHold, reportError, runExclusive],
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
          Keyboard.dismiss();
          // Pin newly created person in ref BEFORE loadState() so selection NEVER snaps back to person #1!
          selectPersonStable(p.id);
          await loadState();
          onDataChanged?.();
          setFeedback({ ok: true, text: locale === 'ar' ? 'تمت إضافة الشخص وتحديده.' : 'Person added and selected.' });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookId, loadState, locale, onDataChanged, peopleDebt, personNameInput, reportError, runExclusive, selectPersonStable],
  );

  const handleUpdatePerson = useCallback(
    () =>
      runExclusive(async () => {
        if (!peopleDebt || !editingPersonId) return;
        setFeedback(null);
        try {
          await peopleDebt.updatePerson(bookId, editingPersonId, { name: editPersonNameInput });
          setEditingPersonId(null);
          setEditPersonNameInput('');
          await loadState();
          onDataChanged?.();
          setFeedback({ ok: true, text: locale === 'ar' ? 'تم تحديث اسم الشخص.' : 'Person updated.' });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookId, editPersonNameInput, editingPersonId, loadState, locale, onDataChanged, peopleDebt, reportError, runExclusive],
  );

  const handleArchivePerson = useCallback(
    (personId: string) =>
      runExclusive(async () => {
        if (!peopleDebt) return;
        setFeedback(null);
        try {
          await peopleDebt.archivePerson(bookId, personId);
          if (selectedPersonIdRef.current === personId) {
            selectPersonStable(null);
            markPersonSelectionLost(true);
            setPersonStatement(null);
          }
          if (editingPersonId === personId) {
            setEditingPersonId(null);
            setEditPersonNameInput('');
          }
          await loadState();
          onDataChanged?.();
          setFeedback({
            ok: true,
            text:
              locale === 'ar'
                ? 'تمت أرشفة الشخص مع حفظ كامل سجل السلف التاريخي.'
                : 'Person archived safely with full IOU history preserved.',
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookId, editingPersonId, loadState, locale, markPersonSelectionLost, onDataChanged, peopleDebt, reportError, runExclusive, selectPersonStable],
  );

  const handleUnarchivePerson = useCallback(
    (personId: string) =>
      runExclusive(async () => {
        if (!peopleDebt) return;
        setFeedback(null);
        try {
          await peopleDebt.unarchivePerson(bookId, personId);
          selectPersonStable(personId);
          await loadState();
          onDataChanged?.();
          setFeedback({ ok: true, text: locale === 'ar' ? 'تمت إعادة تفعيل الشخص.' : 'Person reactivated.' });
        } catch (err) {
          reportError(err);
        }
      }),
    [bookId, loadState, locale, onDataChanged, peopleDebt, reportError, runExclusive, selectPersonStable],
  );

  const handleDebtAction = useCallback(
    (action: 'lend' | 'recover' | 'borrow' | 'repay' | 'offset') =>
      runExclusive(async () => {
        const personId = selectedPersonIdRef.current;
        const acctId = selectedAccountIdRef.current;
        if (!peopleDebt || !personId || (!acctId && action !== 'offset')) return;
        // Guard against stale/archived selection: verify personId & acctId exist in active state
        const activePerson = people.find((p) => p.id === personId);
        if (!activePerson) {
          markPersonSelectionLost(true);
          selectPersonStable(null);
          setFeedback({
            ok: false,
            text:
              locale === 'ar'
                ? 'الشخص المختار غير نشط. اختر الشخص مرة أخرى قبل الحفظ.'
                : 'Selected person is no longer active. Select a person again.',
          });
          return;
        }
        const activeAcct = action === 'offset' ? null : accounts.find((a) => a.id === acctId) ?? null;
        if (action !== 'offset' && !activeAcct) {
          setFeedback({
            ok: false,
            text: locale === 'ar' ? 'اختر حسابًا ماليًا نشطًا أولًا.' : 'Select an active account first.',
          });
          return;
        }
        setFeedback(null);
        try {
          const curCode = activeAcct?.currencyCode ?? peopleCurrency;
          const minorUnit = activeAcct?.minorUnit ?? getDefaultCurrencyMinorUnit(curCode);
          const amountMinor = parseMajorToMinor(debtAmountInput, minorUnit);
          const today = getTodayLocalDate();
          if (action === 'lend' && activeAcct) {
            await peopleDebt.lendMoney({
              bookId,
              personId,
              fundingAccountId: activeAcct.id,
              currencyCode: curCode,
              amountMinor,
              localDate: today,
            });
          } else if (action === 'recover' && activeAcct) {
            await peopleDebt.recoverMoney({
              bookId,
              personId,
              targetAccountId: activeAcct.id,
              currencyCode: curCode,
              amountMinor,
              localDate: today,
            });
          } else if (action === 'borrow' && activeAcct) {
            await peopleDebt.borrowMoney({
              bookId,
              personId,
              targetAccountId: activeAcct.id,
              currencyCode: curCode,
              amountMinor,
              localDate: today,
            });
          } else if (action === 'repay' && activeAcct) {
            await peopleDebt.repayMoney({
              bookId,
              personId,
              fundingAccountId: activeAcct.id,
              currencyCode: curCode,
              amountMinor,
              localDate: today,
            });
          } else if (action === 'offset') {
            await peopleDebt.mutualOffset({
              bookId,
              personId,
              currencyCode: curCode,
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
            text:
              locale === 'ar'
                ? `تم تسجيل حركة السلف لحساب (${activePerson.name}) بقيد متوازن.`
                : `Balanced debt event posted for ${activePerson.name}.`,
          });
        } catch (err) {
          reportError(err);
        }
      }),
    [
      accounts,
      bookId,
      debtAmountInput,
      loadState,
      locale,
      offsetConsent,
      onDataChanged,
      people,
      peopleCurrency,
      peopleDebt,
      reportError,
      runExclusive,
      selectPersonStable,
    ],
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
  const bookMinorUnit = getDefaultCurrencyMinorUnit(bookCurrency);
  const liquidFormatted = summary
    ? formatMoneyDisplay(summary.availableLiquidMinor, bookMinorUnit, bookCurrency, locale)
    : '—';
  const netWorthFormatted = summary
    ? formatMoneyDisplay(summary.netWorthMinor, bookMinorUnit, bookCurrency, locale)
    : '—';

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.kind === 'EXPENSE' && c.parentId === null),
    [categories],
  );

  const activeFilterCategoryObj = filterCategoryId
    ? categories.find((c) => c.id === filterCategoryId) ?? null
    : null;

  const activeFilterGroupObj = filterGroupId
    ? accountGroups.find((g) => g.id === filterGroupId) ?? null
    : null;

  const selectedPersonRecord = useMemo(
    () => people.find((p) => p.id === selectedPersonId) ?? null,
    [people, selectedPersonId],
  );

  const accountCountsByGroup = useMemo(() => {
    const map = new Map<string, number>();
    for (const acc of accounts) {
      if (acc.groupId) {
        map.set(acc.groupId, (map.get(acc.groupId) ?? 0) + 1);
      }
    }
    return map;
  }, [accounts]);

  const formatAccountChipLabel = useCallback(
    (acc: AccountWithBalance) =>
      `${locale === 'ar' ? acc.nameAr : acc.nameEn} • ${subTypeLabel(acc.subType, locale)} (${acc.currencyCode})`,
    [locale],
  );

  const groupedAccountSections = useMemo(() => {
    const activeGroupIds = new Set(accountGroups.map((g) => g.id));
    const sections = accountGroups.map((group) => {
      const members = accounts.filter((a) => a.groupId === group.id);
      const totalsByCurrency = new Map<string, { minor: number; minorUnit: number }>();
      for (const acc of members) {
        const cur = totalsByCurrency.get(acc.currencyCode) ?? {
          minor: 0,
          minorUnit: acc.minorUnit ?? getDefaultCurrencyMinorUnit(acc.currencyCode),
        };
        cur.minor += acc.nativeBalanceMinor;
        totalsByCurrency.set(acc.currencyCode, cur);
      }
      return {
        group,
        members,
        currencyTotals: Array.from(totalsByCurrency.entries()).map(([currencyCode, v]) => ({
          currencyCode,
          minor: v.minor,
          minorUnit: v.minorUnit,
        })),
      };
    });
    const ungrouped = accounts.filter((a) => !a.groupId || !activeGroupIds.has(a.groupId));
    return { sections, ungrouped };
  }, [accountGroups, accounts]);

  const renderAccountCard = (acc: AccountWithBalance, isArchived = false) => {
    const minorUnit = acc.minorUnit ?? getDefaultCurrencyMinorUnit(acc.currencyCode);
    const groupObj = acc.groupId ? accountGroups.find((g) => g.id === acc.groupId) : null;
    return (
      <View
        key={acc.id}
        testID={`finance-account-card-${acc.nameEn}`}
        style={[styles.accountCard, isArchived && styles.accountCardArchived]}
      >
        <View style={[styles.txnTopRow, { flexDirection: rowDir }]}>
          <View style={styles.txnMainCol}>
            <View style={[styles.accountTitleRow, { flexDirection: rowDir }]}>
              <View
                style={[
                  styles.colorDot,
                  { backgroundColor: acc.color ?? LIGHT_PALETTE.financePrimary },
                ]}
              />
              <Text style={[styles.txnTitle, { textAlign: align }]}>
                {locale === 'ar' ? acc.nameAr : acc.nameEn}
              </Text>
            </View>
            <Text style={[styles.caption, { textAlign: align }]}>
              {subTypeLabel(acc.subType, locale)} • {acc.currencyCode}
              {groupObj ? ` • ${locale === 'ar' ? groupObj.nameAr : groupObj.nameEn}` : ''}
            </Text>
          </View>
          <Text style={styles.subAmount}>
            {formatMoneyDisplay(acc.nativeBalanceMinor, minorUnit, acc.currencyCode, locale)}
          </Text>
        </View>
        <View style={[styles.miniBtnRow, { flexDirection: rowDir, flexWrap: 'wrap' }]}>
          {!isArchived ? (
            <>
              <Pressable
                onPress={() => {
                  setFilterGroupId(null);
                  setFilterAccountId(acc.id);
                  setSection('ledger');
                }}
                style={styles.miniChip}
              >
                <Text style={styles.miniChipText}>
                  {locale === 'ar' ? 'المعاملات' : 'Transactions'}
                </Text>
              </Pressable>
              <Pressable
                testID={`finance-edit-account-${acc.id}`}
                onPress={() => openEditAccountModal(acc)}
                style={styles.miniChip}
              >
                <Text style={styles.miniChipText}>
                  {locale === 'ar' ? 'تعديل / نقل' : 'Edit / Move'}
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
            </>
          ) : (
            <Pressable
              testID={`finance-unarchive-account-${acc.id}`}
              onPress={() => void handleUnarchiveAccount(acc.id)}
              style={styles.miniChip}
            >
              <Text style={styles.miniChipText}>
                {locale === 'ar' ? 'إعادة تفعيل' : 'Reactivate'}
              </Text>
            </Pressable>
          )}
        </View>
      </View>
    );
  };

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

          {rulesAndBulk && accounts.length > 0 && (
            <View style={[styles.actionBar, { flexDirection: rowDir }]}>
              <Pressable
                testID="finance-open-rules-btn"
                accessibilityRole="button"
                onPress={() => setRulesModalVisible(true)}
                style={styles.secondaryActionBtn}
              >
                <Text style={styles.secondaryBtnText}>
                  {locale === 'ar' ? 'قواعد التصنيف' : 'Auto Rules'}
                </Text>
              </Pressable>
              <Pressable
                testID="finance-bulk-mode-btn"
                accessibilityRole="button"
                onPress={() => {
                  setBulkMode((prev) => !prev);
                  setBulkSelectedIds([]);
                }}
                style={[styles.secondaryActionBtn, bulkMode && styles.primaryActionBtn]}
              >
                <Text style={bulkMode ? styles.buttonText : styles.secondaryBtnText}>
                  {bulkMode
                    ? locale === 'ar'
                      ? `إلغاء التحديد (${bulkSelectedIds.length})`
                      : `Cancel Bulk (${bulkSelectedIds.length})`
                    : locale === 'ar'
                      ? 'تعديل جماعي'
                      : 'Bulk Edit'}
                </Text>
              </Pressable>
            </View>
          )}

          {bulkMode && rulesAndBulk && (
            <View testID="finance-bulk-bar" style={styles.refundBox}>
              <Text style={[styles.caption, { textAlign: align }]}>
                {locale === 'ar'
                  ? `اضغط على المعاملات لتحديدها (${bulkSelectedIds.length} محدد):`
                  : `Tap transactions to select (${bulkSelectedIds.length} selected):`}
              </Text>
              <View style={[styles.actionBar, { flexDirection: rowDir }]}>
                <Pressable
                  testID="finance-bulk-reconcile-btn"
                  disabled={busy || bulkSelectedIds.length === 0}
                  onPress={() => void handleBulkMarkReconciled()}
                  style={[
                    styles.primaryActionBtn,
                    (busy || bulkSelectedIds.length === 0) && styles.buttonDisabled,
                  ]}
                >
                  <Text style={styles.buttonText}>
                    {locale === 'ar' ? 'تمت المراجعة ✓' : 'Mark Reviewed ✓'}
                  </Text>
                </Pressable>
                {tags[0] && (
                  <Pressable
                    testID="finance-bulk-tag-btn"
                    disabled={busy || bulkSelectedIds.length === 0}
                    onPress={() => void handleBulkApplyTag(tags[0]!.id)}
                    style={[
                      styles.secondaryActionBtn,
                      (busy || bulkSelectedIds.length === 0) && styles.buttonDisabled,
                    ]}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {locale === 'ar' ? `+ #${tags[0]!.nameAr}` : `+ #${tags[0]!.nameEn}`}
                    </Text>
                  </Pressable>
                )}
              </View>
            </View>
          )}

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
                      {formatMoneyDisplay(periodTotals.incomeMinor, bookMinorUnit, bookCurrency, locale)}
                    </Text>
                  </View>
                  <View style={styles.totalBox}>
                    <Text style={styles.totalLabel}>{locale === 'ar' ? 'المصروف' : 'Expense'}</Text>
                    <Text testID="finance-period-expense" style={[styles.totalVal, styles.negativeText]}>
                      {formatMoneyDisplay(periodTotals.expenseMinor, bookMinorUnit, bookCurrency, locale)}
                    </Text>
                  </View>
                  <View style={styles.totalBox}>
                    <Text style={styles.totalLabel}>{locale === 'ar' ? 'الصافي' : 'Net'}</Text>
                    <Text testID="finance-period-net" style={styles.totalVal}>
                      {formatMoneyDisplay(periodTotals.netMinor, bookMinorUnit, bookCurrency, locale)}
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

                {/* Account Group Filter Pills (F02) */}
                {accountGroups.length > 0 && (
                  <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
                    {accountGroups.map((grp) => {
                      const active = filterGroupId === grp.id;
                      return (
                        <Pressable
                          key={grp.id}
                          testID={`finance-filter-group-${grp.id}`}
                          onPress={() => {
                            setFilterGroupId(active ? null : grp.id);
                            if (!active) setFilterAccountId(null);
                          }}
                          style={[styles.chip, active && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>
                            {locale === 'ar' ? `مجموعة: ${grp.nameAr}` : `Group: ${grp.nameEn}`}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}

                {/* Disambiguated Account Filter Pills (keyed by account.id) */}
                {accounts.length > 1 && (
                  <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
                    {accounts.map((acc) => {
                      const active = filterAccountId === acc.id;
                      return (
                        <Pressable
                          key={acc.id}
                          testID={`finance-filter-account-${acc.id}`}
                          onPress={() => {
                            setFilterAccountId(active ? null : acc.id);
                            if (!active) setFilterGroupId(null);
                          }}
                          style={[styles.chip, active && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>
                            {formatAccountChipLabel(acc)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}

                {activeFilterGroupObj && (
                  <View style={[styles.activeFilterBanner, { flexDirection: rowDir }]}>
                    <Text style={[styles.caption, { textAlign: align }]}>
                      {locale === 'ar'
                        ? `مجموعة الحسابات: ${activeFilterGroupObj.nameAr}`
                        : `Account group filter: ${activeFilterGroupObj.nameEn}`}
                    </Text>
                    <Pressable onPress={() => setFilterGroupId(null)}>
                      <Text style={styles.clearLink}>×</Text>
                    </Pressable>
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
                        const displayNote = localizeSystemNote(item.note, locale);
                        const rowMinorUnit = getDefaultCurrencyMinorUnit(item.primaryCurrency);

                        const isBulkSelected = bulkMode && bulkSelectedIds.includes(item.id);
                        return (
                          <Pressable
                            key={item.id}
                            testID={`finance-txn-row-${item.id}`}
                            accessibilityRole="button"
                            onPress={() => {
                              if (bulkMode && item.status === 'POSTED') {
                                toggleBulkSelect(item.id);
                                return;
                              }
                              setDetailTxn(item);
                              setRefundAmountInput('');
                              setAttReceiptInput('');
                            }}
                            style={[
                              styles.txnRow,
                              isBulkSelected && {
                                borderColor: LIGHT_PALETTE.financePrimary,
                                backgroundColor: '#ECFDF5',
                              },
                            ]}
                          >
                            <View style={[styles.txnTopRow, { flexDirection: rowDir }]}>
                              <View style={styles.txnMainCol}>
                                <Text
                                  style={[styles.txnTitle, { textAlign: align, writingDirection: writingDir }]}
                                >
                                  {bulkMode ? (isBulkSelected ? '☑ ' : '☐ ') : ''}
                                  {catLabel}
                                  {item.isSplit ? (locale === 'ar' ? ' (مقسّم)' : ' (Split)') : ''}
                                </Text>
                                {displayNote ? (
                                  <Text
                                    style={[styles.txnNote, { textAlign: align, writingDirection: writingDir }]}
                                  >
                                    {displayNote}
                                  </Text>
                                ) : null}
                              </View>
                              <Text style={[styles.txnAmount, amountColor]}>
                                {formatMoneyDisplay(signedMinor, rowMinorUnit, item.primaryCurrency, locale)}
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

      {/* ==================== ACCOUNTS & ACCOUNT GROUPS SECTION (F02) ==================== */}
      {section === 'accounts' && (
        <View style={styles.card}>
          <View style={[styles.sectionHeaderRow, { flexDirection: rowDir }]}>
            <Text style={[styles.heading, { textAlign: align }]}>
              {locale === 'ar' ? 'الحسابات والمجموعات' : 'Accounts & Groups'}
            </Text>
            <View style={[styles.miniBtnRow, { flexDirection: rowDir }]}>
              <Pressable
                testID="finance-manage-groups-btn"
                onPress={() => setGroupsModalVisible(true)}
                style={styles.miniChip}
              >
                <Text style={styles.miniChipText}>
                  {locale === 'ar' ? 'إدارة المجموعات' : 'Manage Groups'}
                </Text>
              </Pressable>
              <Pressable
                testID="finance-accounts-add-btn"
                onPress={() => setAccountModalVisible(true)}
                style={styles.smallPrimaryBtn}
              >
                <Text style={styles.smallPrimaryBtnText}>
                  {locale === 'ar' ? '+ حساب' : '+ Account'}
                </Text>
              </Pressable>
            </View>
          </View>

          {accounts.length === 0 && accountGroups.length === 0 ? (
            <Text style={[styles.caption, { textAlign: align }]}>
              {locale === 'ar'
                ? 'لم تُضف أي حسابات أو مجموعات بعد. أضف حسابك الأول أو أنشئ مجموعات تنظيمية.'
                : 'No accounts or groups yet. Add your first account or create organizational groups.'}
            </Text>
          ) : (
            <>
              {/* Collapsible Account Groups with Per-Currency Subtotals (never raw-summing mixed currencies!) */}
              {groupedAccountSections.sections.map(({ group, members, currencyTotals }) => (
                <View
                  key={group.id}
                  testID={`finance-group-section-${group.id}`}
                  style={styles.groupBox}
                >
                  <Pressable
                    testID={`finance-group-toggle-${group.id}`}
                    accessibilityRole="button"
                    onPress={() => void handleToggleGroupCollapse(group)}
                    style={[styles.groupHeaderRow, { flexDirection: rowDir }]}
                  >
                    <View style={[styles.accountTitleRow, { flexDirection: rowDir, flex: 1 }]}>
                      <View
                        style={[
                          styles.colorDot,
                          { backgroundColor: group.color ?? LIGHT_PALETTE.financePrimary },
                        ]}
                      />
                      <Text style={[styles.txnTitle, { textAlign: align }]}>
                        {locale === 'ar' ? group.nameAr : group.nameEn} ({members.length})
                      </Text>
                    </View>
                    <Text style={styles.caption}>{group.isCollapsed ? '▸' : '▾'}</Text>
                  </Pressable>

                  <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
                    {currencyTotals.length === 0 ? (
                      <Text style={[styles.caption, { textAlign: align }]}>
                        {locale === 'ar' ? 'مجموعة فارغة' : 'Empty group'}
                      </Text>
                    ) : (
                      currencyTotals.map((ct) => (
                        <View key={ct.currencyCode} style={styles.subtotalBadge}>
                          <Text style={styles.subtotalBadgeText}>
                            {formatMoneyDisplay(ct.minor, ct.minorUnit, ct.currencyCode, locale)}
                          </Text>
                        </View>
                      ))
                    )}
                    {members.length > 0 && (
                      <Pressable
                        testID={`finance-group-view-txns-${group.id}`}
                        onPress={() => {
                          setFilterAccountId(null);
                          setFilterGroupId(group.id);
                          setSection('ledger');
                        }}
                        style={styles.miniChip}
                      >
                        <Text style={styles.miniChipText}>
                          {locale === 'ar' ? 'معاملات المجموعة' : 'Group Ledger'}
                        </Text>
                      </Pressable>
                    )}
                  </View>

                  {!group.isCollapsed && members.map((acc) => renderAccountCard(acc, false))}
                </View>
              ))}

              {/* Ungrouped Accounts */}
              {groupedAccountSections.ungrouped.length > 0 && (
                <View style={styles.groupBox}>
                  {accountGroups.length > 0 && (
                    <Text style={[styles.caption, { textAlign: align, fontWeight: '700' }]}>
                      {locale === 'ar'
                        ? `بدون مجموعة (${groupedAccountSections.ungrouped.length})`
                        : `Ungrouped (${groupedAccountSections.ungrouped.length})`}
                    </Text>
                  )}
                  {groupedAccountSections.ungrouped.map((acc) => renderAccountCard(acc, false))}
                </View>
              )}
            </>
          )}

          {/* Archived Accounts Toggle + Reactivate */}
          {archivedAccounts.length > 0 && (
            <View style={styles.block}>
              <Pressable
                testID="finance-toggle-archived-accounts"
                onPress={() => setShowArchivedAccounts((v) => !v)}
                style={styles.secondaryBtn}
              >
                <Text style={styles.secondaryBtnText}>
                  {showArchivedAccounts
                    ? locale === 'ar'
                      ? `إخفاء الحسابات المؤرشفة (${archivedAccounts.length})`
                      : `Hide Archived Accounts (${archivedAccounts.length})`
                    : locale === 'ar'
                      ? `عرض الحسابات المؤرشفة (${archivedAccounts.length})`
                      : `Show Archived Accounts (${archivedAccounts.length})`}
                </Text>
              </Pressable>
              {showArchivedAccounts && archivedAccounts.map((acc) => renderAccountCard(acc, true))}
            </View>
          )}
        </View>
      )}

      {/* ==================== PEOPLE & IOUs SECTION (Race-Free Selection P0 / R02) ==================== */}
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

          {personSelectionLost && (
            <View testID="people-selection-lost-banner" style={styles.warningBox}>
              <Text style={[styles.warningText, { textAlign: align, writingDirection: writingDir }]}>
                {locale === 'ar'
                  ? 'تنبيه: الشخص الذي كان محددًا لم يعد نشطًا. يرجى اختيار شخص قبل تسجيل أي حركة جديدة.'
                  : 'Notice: Previously selected person is no longer active. Please select a person before saving.'}
              </Text>
            </View>
          )}

          {people.length > 0 && (
            <View style={styles.block}>
              <Text style={[styles.caption, { textAlign: align }]}>
                {locale === 'ar' ? `اختر الشخص (${people.length})` : `Select Person (${people.length})`}
              </Text>
              <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
                {people.map((p) => {
                  const active = selectedPersonId === p.id;
                  return (
                    <Pressable
                      key={p.id}
                      testID={`people-select-${p.id}`}
                      accessibilityRole="button"
                      onPress={() => selectPersonStable(p.id)}
                      style={[styles.chip, active && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {p.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {selectedPersonRecord && (
            <View testID="people-statement-box" style={styles.infoBox}>
              <View style={[styles.sectionHeaderRow, { flexDirection: rowDir }]}>
                <Text testID="people-selected-name" style={[styles.txnTitle, { textAlign: align, flex: 1 }]}>
                  {selectedPersonRecord.name} ({people.length})
                </Text>
                <View style={[styles.miniBtnRow, { flexDirection: rowDir }]}>
                  <Pressable
                    testID={`people-edit-btn-${selectedPersonRecord.id}`}
                    onPress={() => {
                      setEditingPersonId(selectedPersonRecord.id);
                      setEditPersonNameInput(selectedPersonRecord.name);
                    }}
                    style={styles.miniChip}
                  >
                    <Text style={styles.miniChipText}>
                      {locale === 'ar' ? 'تعديل' : 'Edit'}
                    </Text>
                  </Pressable>
                  <Pressable
                    testID={`people-archive-btn-${selectedPersonRecord.id}`}
                    onPress={() => void handleArchivePerson(selectedPersonRecord.id)}
                    style={styles.miniChipDanger}
                  >
                    <Text style={styles.miniChipDangerText}>
                      {locale === 'ar' ? 'أرشفة' : 'Archive'}
                    </Text>
                  </Pressable>
                </View>
              </View>

              {editingPersonId === selectedPersonRecord.id && (
                <View style={styles.inlineEditBox}>
                  <LabeledField
                    label={locale === 'ar' ? 'الاسم الجديد للشخص' : 'New Person Name'}
                    value={editPersonNameInput}
                    onChangeText={setEditPersonNameInput}
                    locale={locale}
                    testID="people-edit-name-input"
                  />
                  <View style={[styles.actionRow, { flexDirection: rowDir }]}>
                    <Pressable
                      testID="people-edit-save-btn"
                      onPress={() => void handleUpdatePerson()}
                      style={[styles.button, styles.half]}
                    >
                      <Text style={styles.buttonText}>{locale === 'ar' ? 'حفظ الاسم' : 'Save Name'}</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        setEditingPersonId(null);
                        setEditPersonNameInput('');
                      }}
                      style={[styles.secondaryBtn, styles.half]}
                    >
                      <Text style={styles.secondaryBtnText}>{locale === 'ar' ? 'إلغاء' : 'Cancel'}</Text>
                    </Pressable>
                  </View>
                </View>
              )}

              {personStatement && personStatement.person.id === selectedPersonRecord.id && (
                <>
                  <Text testID="people-receivable-total" style={[styles.detail, { textAlign: align }]}>
                    {locale === 'ar' ? 'لك عنده: ' : 'Receivable: '}
                    {formatMoneyDisplay(
                      personStatement.receivableMinor,
                      getDefaultCurrencyMinorUnit(personStatement.currencyCode),
                      personStatement.currencyCode,
                      locale,
                    )}
                  </Text>
                  <Text testID="people-liability-total" style={[styles.detail, { textAlign: align }]}>
                    {locale === 'ar' ? 'عليك له: ' : 'Liability: '}
                    {formatMoneyDisplay(
                      personStatement.liabilityMinor,
                      getDefaultCurrencyMinorUnit(personStatement.currencyCode),
                      personStatement.currencyCode,
                      locale,
                    )}
                  </Text>
                  {personStatement.events.length > 0 && (
                    <View style={styles.personEventsList}>
                      <Text style={[styles.caption, { textAlign: align, fontWeight: '700' }]}>
                        {locale === 'ar'
                          ? `سجل الحركات (${personStatement.events.length})`
                          : `History (${personStatement.events.length})`}
                      </Text>
                      {personStatement.events.slice(0, 6).map((ev) => (
                        <Text key={ev.id} style={[styles.caption, { textAlign: align }]}>
                          • {ev.localDate} — {ev.eventType}:{' '}
                          {formatMoneyDisplay(
                            ev.amountMinor,
                            getDefaultCurrencyMinorUnit(ev.currencyCode),
                            ev.currencyCode,
                            locale,
                          )}
                        </Text>
                      ))}
                    </View>
                  )}
                </>
              )}
            </View>
          )}

          {/* Grouped, searchable Account selector for Debt actions (keyed strictly by account.id!) */}
          {accounts.length > 0 && (
            <View style={styles.block}>
              <AccountPickerField
                label={locale === 'ar' ? 'الحساب المستخدم للسلفة' : 'Funding / Target Account'}
                accounts={accounts}
                accountGroups={accountGroups}
                selectedAccountId={selectedAccountId}
                onSelectAccount={(id) => selectAccountStable(id)}
                locale={locale}
                triggerTestID="people-account-picker-trigger"
                searchTestID="people-account-search-input"
                itemTestIDPrefix="people-account"
                showSelectedBalance
              />
            </View>
          )}

          <LabeledField
            label={locale === 'ar' ? 'مبلغ السلفة / التسوية' : 'IOU / Settlement Amount'}
            unit={peopleCurrency}
            value={debtAmountInput}
            onChangeText={setDebtAmountInput}
            keyboardType="decimal-pad"
            placeholder="0"
            locale={locale}
            testID="people-amount-input"
          />

          {/* Pre-action target confirmation summary */}
          {selectedPersonRecord && activeSelectedAccount ? (
            <View testID="people-target-confirm" style={styles.confirmStrip}>
              <Text style={[styles.caption, { textAlign: align, writingDirection: writingDir }]}>
                {locale === 'ar'
                  ? `سيتم التسجيل لحساب: ${selectedPersonRecord.name} • عبر: ${formatAccountChipLabel(activeSelectedAccount)}`
                  : `Target: ${selectedPersonRecord.name} • Account: ${formatAccountChipLabel(activeSelectedAccount)}`}
              </Text>
            </View>
          ) : (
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

          {/* Show Archived People + Reactivate */}
          {archivedPeople.length > 0 && (
            <View style={styles.block}>
              <Pressable
                testID="people-toggle-archived"
                onPress={() => setShowArchivedPeople((v) => !v)}
                style={styles.secondaryBtn}
              >
                <Text style={styles.secondaryBtnText}>
                  {showArchivedPeople
                    ? locale === 'ar'
                      ? `إخفاء الأشخاص المؤرشفين (${archivedPeople.length})`
                      : `Hide Archived People (${archivedPeople.length})`
                    : locale === 'ar'
                      ? `عرض الأشخاص المؤرشفين (${archivedPeople.length})`
                      : `Show Archived People (${archivedPeople.length})`}
                </Text>
              </Pressable>
              {showArchivedPeople &&
                archivedPeople.map((ap) => (
                  <View key={ap.id} style={[styles.infoBox, { flexDirection: rowDir, alignItems: 'center', justifyContent: 'space-between' }]}>
                    <Text style={styles.detail}>{ap.name}</Text>
                    <Pressable
                      testID={`people-unarchive-${ap.id}`}
                      onPress={() => void handleUnarchivePerson(ap.id)}
                      style={styles.miniChip}
                    >
                      <Text style={styles.miniChipText}>
                        {locale === 'ar' ? 'إعادة تفعيل' : 'Reactivate'}
                      </Text>
                    </Pressable>
                  </View>
                ))}
            </View>
          )}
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
                      {formatMoneyDisplay(
                        b.spentMinor,
                        getDefaultCurrencyMinorUnit(b.budget.currencyCode),
                        b.budget.currencyCode,
                        locale,
                      )}{' '}
                      /{' '}
                      {formatMoneyDisplay(
                        b.budget.limitMinor,
                        getDefaultCurrencyMinorUnit(b.budget.currencyCode),
                        b.budget.currencyCode,
                        locale,
                      )}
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
                      {formatMoneyDisplay(
                        h.amountMinor,
                        getDefaultCurrencyMinorUnit(h.currencyCode),
                        h.currencyCode,
                        locale,
                      )}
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
        onSaved={(localDate) => {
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
        accountGroups={accountGroups}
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

      {/* Add Account Modal (Sticky Footer above Android nav bar / R01 + 40 Currencies + Account Groups + DatePickerField) */}
      <ActionSheetModal
        visible={accountModalVisible}
        title={locale === 'ar' ? 'إضافة حساب جديد' : 'Add New Account'}
        subtitle={
          locale === 'ar'
            ? 'اختر نوع الحساب والمجموعة والعملة والرصيد الافتتاحي إن وجد.'
            : 'Choose account type, group, currency, and optional opening balance.'
        }
        locale={locale}
        testID="finance-account-modal"
        onClose={() => {
          setAccountModalVisible(false);
          setInlineGroupOpen(false);
          setInlineGroupName('');
        }}
        footer={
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
        }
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

        {/* Organizational Account Group selector + inline + New Group shortcut (v0.4.3) */}
        <View style={styles.block}>
          <Text style={[styles.caption, { textAlign: align }]}>
            {locale === 'ar' ? 'مجموعة الحساب (تنظيمية اختيارية)' : 'Account Group (optional)'}
          </Text>
          <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
            <Pressable
              testID="finance-account-group-none"
              onPress={() => setAccountGroupId(null)}
              style={[styles.chip, accountGroupId === null && styles.chipActive]}
            >
              <Text style={[styles.chipText, accountGroupId === null && styles.chipTextActive]}>
                {locale === 'ar' ? 'بدون مجموعة' : 'Ungrouped'}
              </Text>
            </Pressable>
            {accountGroups.map((g) => (
              <Pressable
                key={g.id}
                testID={`finance-account-group-${g.id}`}
                onPress={() => setAccountGroupId(g.id)}
                style={[styles.chip, accountGroupId === g.id && styles.chipActive]}
              >
                <Text style={[styles.chipText, accountGroupId === g.id && styles.chipTextActive]}>
                  {locale === 'ar' ? g.nameAr : g.nameEn}
                </Text>
              </Pressable>
            ))}
            <Pressable
              testID="finance-account-inline-new-group-btn"
              accessibilityRole="button"
              onPress={() => setInlineGroupOpen((v) => !v)}
              style={[styles.chip, styles.inlineAddChip]}
            >
              <Text style={[styles.chipText, styles.inlineAddChipText]}>
                {locale === 'ar' ? '+ مجموعة جديدة' : '+ New Group'}
              </Text>
            </Pressable>
          </View>
          {inlineGroupOpen && (
            <View style={styles.inlineGroupBox}>
              <LabeledField
                label={locale === 'ar' ? 'اسم المجموعة الجديدة' : 'New Group Name'}
                value={inlineGroupName}
                onChangeText={setInlineGroupName}
                placeholder={locale === 'ar' ? 'مثال: بنوك / محافظ' : 'e.g. Banks / Wallets'}
                locale={locale}
                testID="finance-account-inline-group-name-input"
              />
              <View style={[styles.actionRow, { flexDirection: rowDir }]}>
                <Pressable
                  testID="finance-account-inline-group-save-btn"
                  accessibilityRole="button"
                  disabled={busy || !inlineGroupName.trim()}
                  onPress={() => void handleQuickCreateGroup('create')}
                  style={[
                    styles.button,
                    styles.half,
                    (busy || !inlineGroupName.trim()) && styles.buttonDisabled,
                  ]}
                >
                  <Text style={styles.buttonText}>
                    {locale === 'ar' ? 'إنشاء واختيار' : 'Create & Select'}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    setInlineGroupOpen(false);
                    setInlineGroupName('');
                  }}
                  style={[styles.secondaryBtn, styles.half]}
                >
                  <Text style={styles.secondaryBtnText}>
                    {locale === 'ar' ? 'إلغاء' : 'Cancel'}
                  </Text>
                </Pressable>
              </View>
            </View>
          )}
        </View>

        {/* Searchable ISO-4217 Currency Selector Trigger */}
        <View style={styles.block}>
          <Text style={[styles.caption, { textAlign: align }]}>
            {locale === 'ar' ? 'العملة' : 'Currency'}
          </Text>
          <Pressable
            testID="finance-account-currency-picker-btn"
            accessibilityRole="button"
            onPress={() => setCurrencyPickerVisible(true)}
            style={[styles.pickerTriggerBtn, { flexDirection: rowDir }]}
          >
            <Text style={styles.pickerTriggerText}>
              {(() => {
                const found = currencies.find((c) => c.code === accountCurrency);
                if (!found) return accountCurrency;
                return `${found.code} (${found.symbol}) — ${locale === 'ar' ? found.nameAr : found.nameEn} [${found.minorUnit}]`;
              })()}
            </Text>
            <Text style={styles.clearLink}>
              {locale === 'ar' ? 'تغيير' : 'Change'}
            </Text>
          </Pressable>
        </View>

        {/* Account Color Swatches */}
        <View style={styles.block}>
          <Text style={[styles.caption, { textAlign: align }]}>
            {locale === 'ar' ? 'لون الحساب' : 'Account Color'}
          </Text>
          <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
            {ACCOUNT_COLOR_SWATCHES.map((hex) => (
              <Pressable
                key={hex}
                onPress={() => setAccountColor(hex)}
                style={[
                  styles.swatch,
                  { backgroundColor: hex },
                  accountColor === hex && styles.swatchActive,
                ]}
              />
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

        <DatePickerField
          label={locale === 'ar' ? 'تاريخ الرصيد الافتتاحي' : 'Opening Balance Date'}
          value={openingDateInput}
          onChange={setOpeningDateInput}
          locale={locale}
          testID="finance-opening-date-input"
        />
      </ActionSheetModal>

      {/* Edit Account Modal (Organizational Edits ONLY — never alters currency/type/journal!) */}
      <ActionSheetModal
        visible={editingAccount !== null}
        title={locale === 'ar' ? 'تعديل الحساب / نقله لمجموعة' : 'Edit Account / Move Group'}
        subtitle={
          locale === 'ar'
            ? 'تغيير الاسم أو المجموعة أو الترتيب تنظيمي فقط ولا ينشئ أي قيد محاسبي.'
            : 'Renaming, reordering, or moving groups is strictly organizational with zero accounting impact.'
        }
        locale={locale}
        testID="finance-edit-account-modal"
        onClose={() => setEditingAccount(null)}
        footer={
          <View style={[styles.actionRow, { flexDirection: rowDir }]}>
            <Pressable
              testID="finance-edit-account-save-btn"
              accessibilityRole="button"
              disabled={busy || !editAccountName.trim()}
              onPress={() => void handleSaveEditAccount()}
              style={[styles.button, styles.half, (busy || !editAccountName.trim()) && styles.buttonDisabled]}
            >
              <Text style={styles.buttonText}>{locale === 'ar' ? 'حفظ التعديل' : 'Save Changes'}</Text>
            </Pressable>
            <Pressable
              onPress={() => setEditingAccount(null)}
              style={[styles.secondaryBtn, styles.half]}
            >
              <Text style={styles.secondaryBtnText}>{locale === 'ar' ? 'إلغاء' : 'Cancel'}</Text>
            </Pressable>
          </View>
        }
      >
        {editingAccount && (
          <>
            <View style={styles.infoBox}>
              <Text style={[styles.caption, { textAlign: align }]}>
                {locale === 'ar'
                  ? `النوع: ${subTypeLabel(editingAccount.subType, locale)} • العملة: ${editingAccount.currencyCode} (ثابتان محاسبيًا)`
                  : `Type: ${subTypeLabel(editingAccount.subType, locale)} • Currency: ${editingAccount.currencyCode} (immutable)`}
              </Text>
            </View>
            <LabeledField
              label={locale === 'ar' ? 'اسم الحساب' : 'Account Name'}
              required
              value={editAccountName}
              onChangeText={setEditAccountName}
              locale={locale}
              testID="finance-edit-account-name-input"
            />
            <View style={styles.block}>
              <Text style={[styles.caption, { textAlign: align }]}>
                {locale === 'ar' ? 'المجموعة التنظيمية' : 'Account Group'}
              </Text>
              <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
                <Pressable
                  testID="finance-edit-account-group-none"
                  onPress={() => setEditAccountGroupId(null)}
                  style={[styles.chip, editAccountGroupId === null && styles.chipActive]}
                >
                  <Text style={[styles.chipText, editAccountGroupId === null && styles.chipTextActive]}>
                    {locale === 'ar' ? 'بدون مجموعة' : 'Ungrouped'}
                  </Text>
                </Pressable>
                {accountGroups.map((g) => (
                  <Pressable
                    key={g.id}
                    testID={`finance-edit-account-group-${g.id}`}
                    onPress={() => setEditAccountGroupId(g.id)}
                    style={[styles.chip, editAccountGroupId === g.id && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, editAccountGroupId === g.id && styles.chipTextActive]}>
                      {locale === 'ar' ? g.nameAr : g.nameEn}
                    </Text>
                  </Pressable>
                ))}
                <Pressable
                  testID="finance-edit-account-inline-new-group-btn"
                  accessibilityRole="button"
                  onPress={() => setInlineGroupOpen((v) => !v)}
                  style={[styles.chip, styles.inlineAddChip]}
                >
                  <Text style={[styles.chipText, styles.inlineAddChipText]}>
                    {locale === 'ar' ? '+ مجموعة جديدة' : '+ New Group'}
                  </Text>
                </Pressable>
              </View>
              {inlineGroupOpen && (
                <View style={styles.inlineGroupBox}>
                  <LabeledField
                    label={locale === 'ar' ? 'اسم المجموعة الجديدة' : 'New Group Name'}
                    value={inlineGroupName}
                    onChangeText={setInlineGroupName}
                    placeholder={locale === 'ar' ? 'مثال: بنوك / محافظ' : 'e.g. Banks / Wallets'}
                    locale={locale}
                    testID="finance-edit-account-inline-group-name-input"
                  />
                  <View style={[styles.actionRow, { flexDirection: rowDir }]}>
                    <Pressable
                      testID="finance-edit-account-inline-group-save-btn"
                      accessibilityRole="button"
                      disabled={busy || !inlineGroupName.trim()}
                      onPress={() => void handleQuickCreateGroup('edit')}
                      style={[
                        styles.button,
                        styles.half,
                        (busy || !inlineGroupName.trim()) && styles.buttonDisabled,
                      ]}
                    >
                      <Text style={styles.buttonText}>
                        {locale === 'ar' ? 'إنشاء واختيار' : 'Create & Select'}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        setInlineGroupOpen(false);
                        setInlineGroupName('');
                      }}
                      style={[styles.secondaryBtn, styles.half]}
                    >
                      <Text style={styles.secondaryBtnText}>
                        {locale === 'ar' ? 'إلغاء' : 'Cancel'}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              )}
            </View>
            <LabeledField
              label={locale === 'ar' ? 'ترتيب العرض (رقم)' : 'Display Order'}
              value={editAccountSortInput}
              onChangeText={setEditAccountSortInput}
              keyboardType="number-pad"
              locale={locale}
              testID="finance-edit-account-sort-input"
            />
            <View style={styles.block}>
              <Text style={[styles.caption, { textAlign: align }]}>
                {locale === 'ar' ? 'اللون' : 'Color'}
              </Text>
              <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
                {ACCOUNT_COLOR_SWATCHES.map((hex) => (
                  <Pressable
                    key={hex}
                    onPress={() => setEditAccountColor(hex)}
                    style={[
                      styles.swatch,
                      { backgroundColor: hex },
                      editAccountColor === hex && styles.swatchActive,
                    ]}
                  />
                ))}
              </View>
            </View>
          </>
        )}
      </ActionSheetModal>

      <AccountGroupsModal
        visible={groupsModalVisible}
        onClose={() => setGroupsModalVisible(false)}
        ledger={ledger}
        bookId={bookId}
        locale={locale}
        accountCountsByGroup={accountCountsByGroup}
        onChanged={() => {
          void loadState();
          onDataChanged?.();
        }}
      />

      <CurrencyPickerModal
        visible={currencyPickerVisible}
        currencies={currencies}
        selectedCode={accountCurrency}
        locale={locale}
        onSelect={(code) => {
          setAccountCurrency(code);
          setCurrencyPickerVisible(false);
        }}
        onClose={() => setCurrencyPickerVisible(false)}
      />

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
                {formatMoneyDisplay(
                  detailTxn.totalAmountMinor,
                  getDefaultCurrencyMinorUnit(detailTxn.primaryCurrency),
                  detailTxn.primaryCurrency,
                  locale,
                )}
              </Text>
              <Text style={[styles.caption, { textAlign: align }]}>
                {locale === 'ar' ? 'التاريخ: ' : 'Date: '}
                {`\u2066${detailTxn.localDate}\u2069`}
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
              {localizeSystemNote(detailTxn.note, locale) && (
                <Text style={[styles.detail, { textAlign: align }]}>
                  {localizeSystemNote(detailTxn.note, locale)}
                </Text>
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
                  placeholder={String(
                    detailTxn.totalAmountMinor /
                      10 ** getDefaultCurrencyMinorUnit(detailTxn.primaryCurrency),
                  )}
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

            {attachments && (
              <View testID="txn-detail-attachments" style={styles.refundBox}>
                <Text style={[styles.txnTitle, { textAlign: align }]}>
                  {locale === 'ar'
                    ? `المرفقات المشفّرة (${detailAttachments.length})`
                    : `Encrypted Attachments (${detailAttachments.length})`}
                </Text>
                {detailAttachments.map((att) => (
                  <View key={att.id} style={[styles.txnTopRow, { flexDirection: rowDir }]}>
                    <Text style={[styles.caption, { flex: 1, textAlign: align }]}>
                      🔒 {att.fileName} ({att.sizeBytes} B)
                    </Text>
                    <Pressable
                      testID={`txn-att-delete-${att.id}`}
                      disabled={busy}
                      onPress={() => void handleDeleteAttachment(att.id, detailTxn.id)}
                      style={styles.secondaryActionBtn}
                    >
                      <Text style={styles.secondaryBtnText}>
                        {locale === 'ar' ? 'حذف' : 'Delete'}
                      </Text>
                    </Pressable>
                  </View>
                ))}
                <LabeledField
                  label={locale === 'ar' ? 'إرفاق إيصال / مرجع مشفّر (AES-256-GCM)' : 'Attach Encrypted Receipt / Note'}
                  value={attReceiptInput}
                  onChangeText={setAttReceiptInput}
                  placeholder={locale === 'ar' ? 'مثال: رقم الفاتورة #4821 أو تفاصيل الإيصال' : 'e.g. Receipt #4821 details'}
                  locale={locale}
                  testID="txn-attach-receipt-input"
                />
                <Pressable
                  testID="txn-attach-receipt-btn"
                  accessibilityRole="button"
                  disabled={busy || !attReceiptInput.trim()}
                  onPress={() => void handleAttachReceiptNote(detailTxn)}
                  style={[
                    styles.secondaryBtn,
                    (busy || !attReceiptInput.trim()) && styles.buttonDisabled,
                  ]}
                >
                  <Text style={styles.secondaryBtnText}>
                    {locale === 'ar' ? 'تشفير وحفظ المرفق' : 'Encrypt & Attach'}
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

      {rulesAndBulk && (
        <RulesManagerModal
          visible={rulesModalVisible}
          onClose={() => setRulesModalVisible(false)}
          rulesAndBulk={rulesAndBulk}
          ledger={ledger}
          bookId={bookId}
          locale={locale}
          onApplied={() => {
            void loadState();
            onDataChanged?.();
          }}
        />
      )}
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
  groupBox: {
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    borderRadius: RADIUS.md,
    padding: SPACING.sm,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    gap: SPACING.xs,
  },
  groupHeaderRow: {
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 36,
    gap: SPACING.xs,
  },
  subtotalBadge: {
    paddingHorizontal: SPACING.sm,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.financeSoft,
  },
  subtotalBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: LIGHT_PALETTE.financePrimary,
    fontVariant: ['tabular-nums'],
  },
  accountCard: {
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    borderRadius: RADIUS.md,
    padding: SPACING.sm + 2,
    backgroundColor: LIGHT_PALETTE.surface,
    gap: SPACING.xs,
  },
  accountCardArchived: { opacity: 0.72 },
  accountTitleRow: { alignItems: 'center', gap: 6 },
  colorDot: { width: 10, height: 10, borderRadius: 5 },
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
  warningBox: {
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.warning,
  },
  warningText: { fontSize: TYPOGRAPHY.captionSize, color: '#92400E', fontWeight: '600' },
  inlineEditBox: {
    marginTop: SPACING.xs,
    paddingTop: SPACING.xs,
    borderTopWidth: 1,
    borderTopColor: LIGHT_PALETTE.border,
    gap: SPACING.xs,
  },
  personEventsList: {
    marginTop: SPACING.xs,
    paddingTop: SPACING.xs,
    borderTopWidth: 1,
    borderTopColor: LIGHT_PALETTE.border,
    gap: 2,
  },
  confirmStrip: {
    padding: SPACING.xs + 2,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.financeSoft,
  },
  pickerTriggerBtn: {
    minHeight: TOUCH_TARGET_MIN_DP,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.background,
    paddingHorizontal: SPACING.sm + 2,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  pickerTriggerText: {
    flex: 1,
    fontSize: TYPOGRAPHY.bodySize,
    fontWeight: '600',
    color: LIGHT_PALETTE.textPrimary,
  },
  swatch: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  swatchActive: {
    borderColor: LIGHT_PALETTE.textPrimary,
  },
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
  inlineAddChip: {
    borderStyle: 'dashed',
    borderColor: LIGHT_PALETTE.financePrimary,
    backgroundColor: LIGHT_PALETTE.financeSoft,
  },
  inlineAddChipText: {
    color: LIGHT_PALETTE.financePrimary,
    fontWeight: '700',
  },
  inlineGroupBox: {
    marginTop: 6,
    padding: SPACING.sm,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.financePrimary,
    backgroundColor: LIGHT_PALETTE.financeSoft,
    gap: SPACING.xs,
  },
});
