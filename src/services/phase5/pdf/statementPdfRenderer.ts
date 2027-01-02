import { formatMinorToMajorString, getDefaultCurrencyMinorUnit } from '../../../domain/money/money';
import { UnicodePdfDocument, type PdfRgb } from './unicodePdfWriter';

export type ReportLanguage = 'ar' | 'en' | 'bilingual';

export interface PdfCategoryRow {
  readonly nameEn: string;
  readonly nameAr: string;
  readonly amountMinor: number;
  readonly sharePercent: number | null;
  readonly children?: readonly {
    readonly nameEn: string;
    readonly nameAr: string;
    readonly amountMinor: number;
  }[];
}

export interface PdfBudgetRow {
  readonly name: string;
  readonly period: string;
  readonly currencyCode: string;
  readonly limitMinor: number;
  readonly spentMinor: number;
  readonly remainingMinor: number;
  readonly percentUsed: number;
}

export interface PdfWorkJobRow {
  readonly jobTitle: string;
  readonly currencyCode: string;
  readonly shiftCount: number;
  readonly paidHours: number;
  readonly overtimeHours: number;
  readonly earnedNetMinor: number;
  readonly receivedCashMinor: number;
  readonly outstandingMinor: number;
  readonly workCostMinor: number;
  readonly netProfitMinor: number;
}

export interface PdfTransactionRow {
  readonly id: string;
  readonly localDate: string;
  readonly kind: string;
  readonly status: string;
  readonly accountSummary: string;
  readonly categoryEn: string | null;
  readonly categoryAr: string | null;
  readonly currencyCode: string;
  readonly amountMinor: number;
  readonly tags: readonly string[];
  readonly note: string | null;
  readonly splitSummary: string | null;
}

export interface PdfForeignBalanceRow {
  readonly currencyCode: string;
  readonly totalMinor: number;
}

export interface StatementPdfInput {
  readonly bookName: string;
  readonly bookCurrency: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly balancesAsOfDate: string;
  readonly isHistoricalBalanceSnapshot: boolean;
  readonly generatedAtIso: string;
  readonly language: ReportLanguage;
  readonly includeCharts: boolean;
  readonly includeBudgets: boolean;
  readonly includeWork: boolean;
  readonly includeTransactions: boolean;
  readonly hideBalances: boolean;
  readonly hideSalaries: boolean;
  readonly hidePrivateNotes: boolean;
  readonly kpis: {
    readonly incomeMinor: number;
    readonly expenseMinor: number;
    readonly netFlowMinor: number;
    readonly availableLiquidMinor: number;
    readonly netWorthMinor: number;
    readonly receivablesMinor: number;
    readonly liabilitiesMinor: number;
    readonly allocatedSavingsMinor: number;
    readonly prevIncomeMinor?: number | null;
    readonly prevExpenseMinor?: number | null;
  };
  readonly foreignBalances: readonly PdfForeignBalanceRow[];
  readonly categories: readonly PdfCategoryRow[];
  readonly budgets: readonly PdfBudgetRow[];
  readonly workJobs: readonly PdfWorkJobRow[];
  readonly transactions: readonly PdfTransactionRow[];
  /**
   * D-08: total transactions matching the period, when known. The header always shows
   * shown/total; if shown < total a truncation warning is printed in the PDF and
   * returned in `warnings` — truncation is never silent.
   */
  readonly transactionsTotalCount?: number;
}

// Brand & semantic print-safe palette
const C_BRAND: PdfRgb = [0.06, 0.46, 0.43]; // Deep Teal #0F766E
const C_BRAND_DARK: PdfRgb = [0.05, 0.31, 0.31];
const C_BRAND_SOFT: PdfRgb = [0.92, 0.98, 0.97];
const C_INK: PdfRgb = [0.08, 0.11, 0.16];
const C_MUTED: PdfRgb = [0.39, 0.45, 0.53];
const C_BORDER: PdfRgb = [0.85, 0.88, 0.92];
const C_CARD_BG: PdfRgb = [0.97, 0.98, 0.99];
const C_ZEBRA: PdfRgb = [0.97, 0.98, 0.99];
const C_WHITE: PdfRgb = [1, 1, 1];
const C_GREEN: PdfRgb = [0.04, 0.5, 0.3];
const C_RED: PdfRgb = [0.76, 0.12, 0.18];
const C_AMBER: PdfRgb = [0.73, 0.42, 0.04];
const C_BAR_BG: PdfRgb = [0.91, 0.93, 0.96];

const KIND_LABELS_AR: Readonly<Record<string, string>> = {
  EXPENSE: 'مصروف',
  INCOME: 'دخل',
  TRANSFER: 'تحويل',
  OPENING: 'رصيد افتتاحي',
  PAY_RECEIPT: 'استلام راتب',
  DEBT_LEND: 'سلفة مُعطاة',
  DEBT_BORROW: 'اقتراض',
  DEBT_RECOVER: 'تحصيل سلفة',
  DEBT_REPAY: 'سداد دين',
  DEBT_OFFSET: 'مقاصة',
  REFUND: 'مرتجع',
  RECONCILIATION: 'تسوية',
  REVERSAL: 'عكس قيد',
  FX_EXCHANGE: 'صرف عملات',
  GAMEYA_CONTRIBUTION: 'قسط جمعية',
  GAMEYA_PAYOUT: 'قبض جمعية',
};

function fmtAmount(minor: number, currency: string, hidden = false): string {
  if (hidden) return '•••• ' + currency;
  const mu = getDefaultCurrencyMinorUnit(currency);
  const raw = formatMinorToMajorString(minor, mu);
  const neg = raw.startsWith('-');
  const unsigned = neg ? raw.slice(1) : raw;
  const [intPart, decPart] = unsigned.split('.');
  const withCommas = (intPart ?? '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const formatted = decPart !== undefined ? `${withCommas}.${decPart}` : withCommas;
  return `${neg ? '-' : ''}${formatted} ${currency}`;
}

function bi(lang: ReportLanguage, ar: string, en: string): string {
  if (lang === 'ar') return ar;
  if (lang === 'en') return en;
  return `${ar} / ${en}`;
}

function localizeKind(kind: string, lang: ReportLanguage): string {
  const ar = KIND_LABELS_AR[kind] ?? kind;
  if (lang === 'ar') return ar;
  if (lang === 'en') return kind;
  return `${ar} (${kind})`;
}

/**
 * Renders a print-ready A4 ShiftWallet financial & work statement with embedded Noto Sans +
 * Noto Sans Arabic Unicode fonts, RTL/LTR/Bilingual layout, vector charts, repeating table
 * headers, exact historical balance date labeling, and zero text clipping.
 */
export function renderStatementPdf(input: StatementPdfInput): {
  readonly bytes: Uint8Array;
  readonly pageCount: number;
  readonly warnings: readonly string[];
} {
  const warnings: string[] = [];
  const txnTotal = input.transactionsTotalCount ?? input.transactions.length;
  if (input.transactions.length < txnTotal) {
    warnings.push(
      `Transactions truncated: showing ${input.transactions.length} of ${txnTotal} matching transactions.`,
    );
  }
  const doc = new UnicodePdfDocument();
  const isRtl = input.language !== 'en';
  const baseDir: 'rtl' | 'ltr' = isRtl ? 'rtl' : 'ltr';
  const marginX = 34;
  const contentW = doc.pageWidth - marginX * 2;
  const leftX = marginX;
  const rightX = doc.pageWidth - marginX;
  const footerTopY = doc.pageHeight - 36;
  const maxBodyY = footerTopY - 14;

  let y = 26;

  const ensureSpace = (neededHeight: number, onNewPage?: () => void) => {
    if (y + neededHeight <= maxBodyY) return;
    doc.addPage();
    y = 34;
    // Subtle running top bar on continuation pages
    doc.drawRect(leftX, y - 10, contentW, 2, { fill: C_BRAND });
    doc.drawText(
      bi(
        input.language,
        `ShiftWallet — ${input.bookName} (${input.startDate} إلى ${input.endDate})`,
        `ShiftWallet — ${input.bookName} (${input.startDate} to ${input.endDate})`,
      ),
      isRtl ? rightX : leftX,
      y,
      { size: 8.5, bold: true, color: C_MUTED, align: isRtl ? 'right' : 'left', baseDir },
    );
    y += 18;
    onNewPage?.();
  };

  // === 1. BRANDED HEADER BANNER ===
  const bannerH = 68;
  doc.drawRect(leftX, y, contentW, bannerH, { fill: C_BRAND });
  doc.drawRect(leftX, y + bannerH - 4, contentW, 4, { fill: C_BRAND_DARK });

  doc.drawText(
    bi(input.language, 'كشف الحساب والتقرير المالي — ShiftWallet', 'ShiftWallet Financial Statement'),
    isRtl ? rightX - 14 : leftX + 14,
    y + 12,
    { size: 15, bold: true, color: C_WHITE, align: isRtl ? 'right' : 'left', baseDir },
  );

  const metaLine1 = bi(
    input.language,
    `الدفتر: ${input.bookName}  •  الفترة: ${input.startDate} إلى ${input.endDate}  •  العملة: ${input.bookCurrency}`,
    `Book: ${input.bookName}  •  Period: ${input.startDate} to ${input.endDate}  •  Currency: ${input.bookCurrency}`,
  );
  doc.drawText(metaLine1, isRtl ? rightX - 14 : leftX + 14, y + 36, {
    size: 9.2,
    color: C_BRAND_SOFT,
    align: isRtl ? 'right' : 'left',
    baseDir,
  });

  const genDate = input.generatedAtIso.slice(0, 16).replace('T', ' ');
  const snapLabel = input.isHistoricalBalanceSnapshot
    ? bi(
        input.language,
        `مرجعية الأرصدة: نهاية الفترة (${input.balancesAsOfDate})  •  تاريخ الإنشاء: ${genDate} UTC`,
        `Balances as of: Period End (${input.balancesAsOfDate})  •  Generated: ${genDate} UTC`,
      )
    : bi(
        input.language,
        `مرجعية الأرصدة: ${input.balancesAsOfDate}  •  تاريخ الإنشاء: ${genDate} UTC`,
        `Balances as of: ${input.balancesAsOfDate}  •  Generated: ${genDate} UTC`,
      );
  doc.drawText(snapLabel, isRtl ? rightX - 14 : leftX + 14, y + 51, {
    size: 8,
    color: [0.82, 0.95, 0.93],
    align: isRtl ? 'right' : 'left',
    baseDir,
  });

  y += bannerH + 14;

  // === 2. SUMMARY KPI CARDS (5 primary + optional obligations/savings) ===
  const primaryCards: { label: string; value: string; accent: PdfRgb }[] = [
    {
      label: bi(input.language, 'دخل الفترة', 'Period Income'),
      value: fmtAmount(input.kpis.incomeMinor, input.bookCurrency, input.hideBalances),
      accent: C_GREEN,
    },
    {
      label: bi(input.language, 'مصروف الفترة', 'Period Expense'),
      value: fmtAmount(input.kpis.expenseMinor, input.bookCurrency, input.hideBalances),
      accent: C_RED,
    },
    {
      label: bi(input.language, 'صافي التدفق', 'Net Flow'),
      value: fmtAmount(input.kpis.netFlowMinor, input.bookCurrency, input.hideBalances),
      accent: input.kpis.netFlowMinor >= 0 ? C_BRAND : C_RED,
    },
    {
      label: bi(
        input.language,
        `السيولة (${input.balancesAsOfDate})`,
        `Liquid (${input.balancesAsOfDate})`,
      ),
      value: fmtAmount(input.kpis.availableLiquidMinor, input.bookCurrency, input.hideBalances),
      accent: C_BRAND,
    },
    {
      label: bi(
        input.language,
        `صافي الثروة (${input.balancesAsOfDate})`,
        `Net Worth (${input.balancesAsOfDate})`,
      ),
      value: fmtAmount(input.kpis.netWorthMinor, input.bookCurrency, input.hideBalances),
      accent: C_INK,
    },
  ];

  const cardGap = 8;
  const colsRow1 = 3;
  const cardW3 = (contentW - cardGap * (colsRow1 - 1)) / colsRow1;
  const cardH = 44;

  const drawCardGrid = (
    cards: readonly { label: string; value: string; accent: PdfRgb }[],
    cols: number,
  ) => {
    const w = (contentW - cardGap * (cols - 1)) / cols;
    for (let idx = 0; idx < cards.length; idx += cols) {
      ensureSpace(cardH + 8);
      const slice = cards.slice(idx, idx + cols);
      for (let c = 0; c < slice.length; c += 1) {
        const card = slice[c]!;
        const visualCol = isRtl ? cols - 1 - c : c;
        const cx = leftX + visualCol * (w + cardGap);
        doc.drawRect(cx, y, w, cardH, { fill: C_CARD_BG, stroke: C_BORDER, lineWidth: 0.6 });
        doc.drawRect(cx, y, w, 3, { fill: card.accent });
        doc.drawText(card.label, isRtl ? cx + w - 8 : cx + 8, y + 9, {
          size: 7.8,
          color: C_MUTED,
          align: isRtl ? 'right' : 'left',
          baseDir,
        });
        doc.drawText(card.value, isRtl ? cx + w - 8 : cx + 8, y + 23, {
          size: 10.5,
          bold: true,
          color: card.accent,
          align: isRtl ? 'right' : 'left',
          baseDir: 'ltr',
        });
      }
      y += cardH + 8;
    }
  };

  drawCardGrid(primaryCards.slice(0, 3), 3);
  drawCardGrid(primaryCards.slice(3, 5), 2);
  void cardW3;

  // Optional Receivables / Liabilities / Savings row if any non-zero
  const secondaryCards: { label: string; value: string; accent: PdfRgb }[] = [];
  if (input.kpis.receivablesMinor !== 0) {
    secondaryCards.push({
      label: bi(input.language, 'المستحقات والحقوق', 'Receivables'),
      value: fmtAmount(input.kpis.receivablesMinor, input.bookCurrency, input.hideBalances),
      accent: C_BRAND,
    });
  }
  if (input.kpis.liabilitiesMinor !== 0) {
    secondaryCards.push({
      label: bi(input.language, 'الالتزامات والديون', 'Liabilities'),
      value: fmtAmount(input.kpis.liabilitiesMinor, input.bookCurrency, input.hideBalances),
      accent: C_AMBER,
    });
  }
  if (input.kpis.allocatedSavingsMinor !== 0) {
    secondaryCards.push({
      label: bi(input.language, 'أهداف الادخار', 'Allocated Savings'),
      value: fmtAmount(input.kpis.allocatedSavingsMinor, input.bookCurrency, input.hideBalances),
      accent: C_GREEN,
    });
  }
  if (secondaryCards.length > 0) {
    drawCardGrid(secondaryCards, secondaryCards.length);
  }

  // Previous period comparison strip (if available)
  if (
    !input.hideBalances &&
    (input.kpis.prevIncomeMinor !== undefined && input.kpis.prevIncomeMinor !== null)
  ) {
    const prevInc = input.kpis.prevIncomeMinor;
    const prevExp = input.kpis.prevExpenseMinor ?? 0;
    const diffExp = input.kpis.expenseMinor - prevExp;
    const diffInc = input.kpis.incomeMinor - prevInc;
    ensureSpace(24);
    doc.drawRect(leftX, y, contentW, 20, { fill: C_BRAND_SOFT, stroke: C_BORDER, lineWidth: 0.5 });
    const cmpText = bi(
      input.language,
      `مقارنة الفترة السابقة: فرق الدخل ${fmtAmount(diffInc, input.bookCurrency)}  |  فرق المصروف ${fmtAmount(diffExp, input.bookCurrency)}`,
      `vs Previous Period: Income delta ${fmtAmount(diffInc, input.bookCurrency)}  |  Expense delta ${fmtAmount(diffExp, input.bookCurrency)}`,
    );
    doc.drawText(cmpText, isRtl ? rightX - 8 : leftX + 8, y + 6, {
      size: 8.2,
      color: C_BRAND_DARK,
      align: isRtl ? 'right' : 'left',
      baseDir,
    });
    y += 26;
  }

  // Isolated foreign currencies notice (never mixed with book currency!)
  if (input.foreignBalances.length > 0 && !input.hideBalances) {
    ensureSpace(24);
    const fxList = input.foreignBalances
      .map((f) => fmtAmount(f.totalMinor, f.currencyCode))
      .join('  •  ');
    const fxLine = bi(
      input.language,
      `أرصدة عملات أجنبية معزولة عن إجمالي ${input.bookCurrency}: ${fxList}`,
      `Isolated Foreign Balances (excluded from ${input.bookCurrency} totals): ${fxList}`,
    );
    doc.drawRect(leftX, y, contentW, 20, { fill: [0.99, 0.96, 0.9], stroke: [0.92, 0.82, 0.6], lineWidth: 0.5 });
    doc.drawText(fxLine, isRtl ? rightX - 8 : leftX + 8, y + 6, {
      size: 8,
      color: C_AMBER,
      align: isRtl ? 'right' : 'left',
      baseDir,
    });
    y += 26;
  }

  const drawSectionHeader = (arTitle: string, enTitle: string) => {
    ensureSpace(28);
    y += 4;
    doc.drawRect(isRtl ? rightX - 4 : leftX, y + 2, 4, 14, { fill: C_BRAND });
    doc.drawText(
      bi(input.language, arTitle, enTitle),
      isRtl ? rightX - 10 : leftX + 10,
      y + 2,
      { size: 11, bold: true, color: C_INK, align: isRtl ? 'right' : 'left', baseDir },
    );
    y += 20;
    doc.drawLine(leftX, y - 2, rightX, y - 2, C_BORDER, 0.7);
    y += 4;
  };

  // === 3. SPENDING BREAKDOWN + VECTOR HORIZONTAL BAR CHARTS ===
  if (input.includeCharts && input.categories.length > 0 && !input.hideBalances) {
    drawSectionHeader('توزيع المصروفات حسب التصنيف', 'Spending Breakdown by Category');
    const positiveCats = input.categories.filter((c) => c.amountMinor > 0);
    const maxAmt = Math.max(1, ...positiveCats.map((c) => c.amountMinor));

    if (positiveCats.length === 0) {
      ensureSpace(20);
      doc.drawText(
        bi(input.language, 'لا توجد مصروفات صافية موجبة للرسم في هذه الفترة.', 'No positive net expenses to chart in this period.'),
        isRtl ? rightX : leftX,
        y,
        { size: 8.5, color: C_MUTED, align: isRtl ? 'right' : 'left', baseDir },
      );
      y += 18;
    } else {
      // D-08: all categories and all children are rendered (pagination handles length);
      // previously capped silently at 14 categories / 4 children.
      for (const cat of positiveCats) {
        ensureSpace(24);
        const label =
          input.language === 'ar'
            ? cat.nameAr
            : input.language === 'en'
              ? cat.nameEn
              : `${cat.nameAr} (${cat.nameEn})`;
        const pct =
          cat.sharePercent !== null && cat.sharePercent >= 0
            ? `${cat.sharePercent.toFixed(1)}%`
            : '—';
        const valStr = `${fmtAmount(cat.amountMinor, input.bookCurrency)}  (${pct})`;

        doc.drawText(label, isRtl ? rightX : leftX, y, {
          size: 8.8,
          bold: true,
          color: C_INK,
          align: isRtl ? 'right' : 'left',
          baseDir,
        });
        doc.drawText(valStr, isRtl ? leftX : rightX, y, {
          size: 8.5,
          bold: true,
          color: C_BRAND_DARK,
          align: isRtl ? 'left' : 'right',
          baseDir: 'ltr',
        });
        y += 12;

        // Vector progress bar
        const ratio = Math.min(1, Math.max(0.02, cat.amountMinor / maxAmt));
        const barW = contentW * ratio;
        doc.drawRect(leftX, y, contentW, 6, { fill: C_BAR_BG });
        doc.drawRect(isRtl ? rightX - barW : leftX, y, barW, 6, { fill: C_BRAND });
        y += 11;

        if (cat.children && cat.children.length > 0) {
          for (const sub of cat.children) {
            ensureSpace(12);
            const subLabel =
              input.language === 'ar'
                ? `• ${sub.nameAr}`
                : input.language === 'en'
                  ? `• ${sub.nameEn}`
                  : `• ${sub.nameAr} (${sub.nameEn})`;
            doc.drawText(subLabel, isRtl ? rightX - 12 : leftX + 12, y, {
              size: 7.8,
              color: C_MUTED,
              align: isRtl ? 'right' : 'left',
              baseDir,
            });
            doc.drawText(fmtAmount(sub.amountMinor, input.bookCurrency), isRtl ? leftX : rightX, y, {
              size: 7.8,
              color: C_MUTED,
              align: isRtl ? 'left' : 'right',
              baseDir: 'ltr',
            });
            y += 11;
          }
        }
      }
    }

    {
      const negativeCount = input.categories.length - positiveCats.length;
      ensureSpace(16);
      doc.drawText(
        bi(
          input.language,
          `التصنيفات المعروضة: ${positiveCats.length} من ${input.categories.length}` +
            (negativeCount > 0
              ? ` — ${negativeCount} تصنيف بمرتجعات صافية سالبة مستبعد من رسم النسب منعًا لتشويه التوزيع.`
              : '.'),
          `Categories shown: ${positiveCats.length} of ${input.categories.length}` +
            (negativeCount > 0
              ? ` — ${negativeCount} with net negative refund balances omitted from percentage bars.`
              : '.'),
        ),
        isRtl ? rightX : leftX,
        y,
        { size: 7.5, color: C_MUTED, align: isRtl ? 'right' : 'left', baseDir },
      );
      y += 14;
    }
  }

  // === 4. BUDGETS SUMMARY ===
  if (input.includeBudgets && input.budgets.length > 0 && !input.hideBalances) {
    drawSectionHeader(
      `ملخص الميزانيات (${input.budgets.length}/${input.budgets.length})`,
      `Budgets Summary (${input.budgets.length}/${input.budgets.length})`,
    );
    // D-08: all budgets rendered (was silently capped at 20).
    for (const b of input.budgets) {
      ensureSpace(24);
      doc.drawRect(leftX, y, contentW, 20, { fill: C_CARD_BG, stroke: C_BORDER, lineWidth: 0.4 });
      const titleTxt = `${b.name} (${b.period})`;
      const statTxt = `${fmtAmount(b.spentMinor, b.currencyCode)} / ${fmtAmount(b.limitMinor, b.currencyCode)} (${b.percentUsed.toFixed(1)}%)`;
      doc.drawText(titleTxt, isRtl ? rightX - 8 : leftX + 8, y + 6, {
        size: 8.3,
        bold: true,
        color: C_INK,
        align: isRtl ? 'right' : 'left',
        baseDir,
      });
      doc.drawText(statTxt, isRtl ? leftX + 8 : rightX - 8, y + 6, {
        size: 8.2,
        bold: true,
        color: b.percentUsed > 100 ? C_RED : C_BRAND_DARK,
        align: isRtl ? 'left' : 'right',
        baseDir: 'ltr',
      });
      y += 24;
    }
  }

  // === 5. WORK & PAYROLL SUMMARY ===
  if (input.includeWork && input.workJobs.length > 0) {
    drawSectionHeader('ملخص العمل والرواتب', 'Work & Payroll Summary');
    for (const j of input.workJobs) {
      ensureSpace(38);
      doc.drawRect(leftX, y, contentW, 34, { fill: C_CARD_BG, stroke: C_BORDER, lineWidth: 0.5 });
      const topLine = bi(
        input.language,
        `${j.jobTitle}  •  ${j.shiftCount} وردية  •  ${j.paidHours.toFixed(1)} س مدفوعة  •  أوفر تايم ${j.overtimeHours.toFixed(1)} س`,
        `${j.jobTitle}  •  ${j.shiftCount} shifts  •  ${j.paidHours.toFixed(1)}h paid  •  OT ${j.overtimeHours.toFixed(1)}h`,
      );
      doc.drawText(topLine, isRtl ? rightX - 8 : leftX + 8, y + 6, {
        size: 8.6,
        bold: true,
        color: C_INK,
        align: isRtl ? 'right' : 'left',
        baseDir,
      });
      const payLine = input.hideSalaries
        ? bi(input.language, 'تفاصيل الرواتب والأرباح مخفية حسب خيار الخصوصية.', 'Salary & profit figures hidden by privacy setting.')
        : bi(
            input.language,
            `المستحق: ${fmtAmount(j.earnedNetMinor, j.currencyCode)}  |  المستلم: ${fmtAmount(j.receivedCashMinor, j.currencyCode)}  |  المتبقي: ${fmtAmount(j.outstandingMinor, j.currencyCode)}  |  صافي الربح: ${fmtAmount(j.netProfitMinor, j.currencyCode)}`,
            `Earned: ${fmtAmount(j.earnedNetMinor, j.currencyCode)}  |  Received: ${fmtAmount(j.receivedCashMinor, j.currencyCode)}  |  Due: ${fmtAmount(j.outstandingMinor, j.currencyCode)}  |  Net Profit: ${fmtAmount(j.netProfitMinor, j.currencyCode)}`,
          );
      doc.drawText(payLine, isRtl ? rightX - 8 : leftX + 8, y + 19, {
        size: 7.9,
        color: C_MUTED,
        align: isRtl ? 'right' : 'left',
        baseDir,
      });
      y += 38;
    }
  }

  // === 6. TRANSACTIONS TABLE (with repeating header & multi-line wrapping) ===
  if (input.includeTransactions) {
    drawSectionHeader(
      `سجل المعاملات (${input.transactions.length}/${txnTotal})`,
      `Transactions Register (${input.transactions.length}/${txnTotal})`,
    );
    if (input.transactions.length < txnTotal) {
      ensureSpace(26);
      doc.drawRect(leftX, y, contentW, 20, { fill: [0.99, 0.96, 0.9], stroke: [0.92, 0.82, 0.6], lineWidth: 0.5 });
      doc.drawText(
        bi(
          input.language,
          `تحذير: المعاملات مقتطعة — المعروض ${input.transactions.length} من ${txnTotal}. صدّر XLSX/CSV للسجل الكامل.`,
          `WARNING: Transactions truncated — showing ${input.transactions.length} of ${txnTotal}. Export XLSX/CSV for the complete register.`,
        ),
        isRtl ? rightX - 8 : leftX + 8,
        y + 6,
        { size: 8.2, bold: true, color: C_AMBER, align: isRtl ? 'right' : 'left', baseDir },
      );
      y += 26;
    }

    if (input.transactions.length === 0) {
      ensureSpace(34);
      doc.drawRect(leftX, y, contentW, 28, { fill: C_CARD_BG, stroke: C_BORDER, lineWidth: 0.6 });
      doc.drawText(
        bi(
          input.language,
          'لا توجد معاملات مسجّلة في هذا الدفتر خلال الفترة المحددة.',
          'No transactions recorded in this book for the selected period.',
        ),
        doc.pageWidth / 2,
        y + 9,
        { size: 9, color: C_MUTED, align: 'center', baseDir },
      );
      y += 34;
    } else {
      // Column widths sum to contentW (~527.28 pt)
      // Logical order: Date, Kind, Account, Category, Amount, Notes/Details
      const cols: readonly {
        readonly key: 'date' | 'kind' | 'account' | 'category' | 'amount' | 'note';
        readonly w: number;
        readonly labelAr: string;
        readonly labelEn: string;
        readonly forceLtr?: boolean;
      }[] = [
        { key: 'date', w: 58, labelAr: 'التاريخ', labelEn: 'Date', forceLtr: true },
        { key: 'kind', w: 66, labelAr: 'النوع', labelEn: 'Kind' },
        { key: 'account', w: 86, labelAr: 'الحساب / التحويل', labelEn: 'Account' },
        { key: 'category', w: 78, labelAr: 'التصنيف', labelEn: 'Category' },
        { key: 'amount', w: 78, labelAr: 'المبلغ', labelEn: 'Amount', forceLtr: true },
        { key: 'note', w: contentW - (58 + 66 + 86 + 78 + 78), labelAr: 'الملاحظات والتفاصيل', labelEn: 'Notes & Details' },
      ];

      const visualCols = isRtl ? [...cols].reverse() : [...cols];
      const colXs: number[] = [];
      let cx = leftX;
      for (const col of visualCols) {
        colXs.push(cx);
        cx += col.w;
      }

      const drawTableHeader = () => {
        const hdrH = 20;
        doc.drawRect(leftX, y, contentW, hdrH, { fill: C_BRAND_DARK });
        for (let i = 0; i < visualCols.length; i += 1) {
          const col = visualCols[i]!;
          const x0 = colXs[i]!;
          const align = isRtl ? 'right' : 'left';
          const tx = isRtl ? x0 + col.w - 4 : x0 + 4;
          doc.drawText(bi(input.language, col.labelAr, col.labelEn), tx, y + 6, {
            size: 7.6,
            bold: true,
            color: C_WHITE,
            align,
            baseDir,
          });
        }
        y += hdrH;
      };

      ensureSpace(44);
      drawTableHeader();

      const cellFontSize = 7.6;
      const cellLineH = 10.6;
      const padV = 4;

      for (let rIdx = 0; rIdx < input.transactions.length; rIdx += 1) {
        const t = input.transactions[rIdx]!;
        const catText =
          input.language === 'ar'
            ? (t.categoryAr ?? t.categoryEn ?? '—')
            : input.language === 'en'
              ? (t.categoryEn ?? t.categoryAr ?? '—')
              : t.categoryAr && t.categoryEn && t.categoryAr !== t.categoryEn
                ? `${t.categoryAr} / ${t.categoryEn}`
                : (t.categoryAr ?? t.categoryEn ?? '—');

        const noteParts: string[] = [];
        if (!input.hidePrivateNotes && t.note) noteParts.push(t.note);
        if (t.tags.length > 0) noteParts.push(`#${t.tags.join(' #')}`);
        if (t.splitSummary) noteParts.push(t.splitSummary);
        if (t.status !== 'POSTED') noteParts.push(`[${t.status}]`);
        const fullNote = noteParts.join(' • ') || '—';

        const cellTexts: Record<string, string> = {
          date: t.localDate,
          kind: localizeKind(t.kind, input.language),
          account: t.accountSummary || '—',
          category: catText,
          amount: fmtAmount(t.amountMinor, t.currencyCode, input.hideBalances),
          note: fullNote,
        };

        const wrappedByCol = visualCols.map((col) =>
          doc.wrapText(
            cellTexts[col.key] ?? '',
            col.w - 8,
            cellFontSize,
            col.key === 'amount',
            col.forceLtr ? 'ltr' : 'auto',
          ),
        );
        const maxLines = Math.max(1, ...wrappedByCol.map((ls) => ls.length));
        const rowH = maxLines * cellLineH + padV * 2;

        ensureSpace(rowH + 2, drawTableHeader);

        if (rIdx % 2 === 1) {
          doc.drawRect(leftX, y, contentW, rowH, { fill: C_ZEBRA });
        }
        doc.drawLine(leftX, y + rowH, rightX, y + rowH, C_BORDER, 0.35);

        for (let i = 0; i < visualCols.length; i += 1) {
          const col = visualCols[i]!;
          const x0 = colXs[i]!;
          const lines = wrappedByCol[i]!;
          const isAmount = col.key === 'amount';
          const color: PdfRgb = isAmount
            ? t.kind === 'EXPENSE'
              ? C_RED
              : t.kind === 'INCOME' || t.kind === 'PAY_RECEIPT'
                ? C_GREEN
                : C_INK
            : C_INK;
          const align = isRtl ? 'right' : 'left';
          const tx = align === 'right' ? x0 + col.w - 4 : x0 + 4;

          for (let li = 0; li < lines.length; li += 1) {
            const line = lines[li]!;
            if (!line) continue;
            doc.drawText(line, tx, y + padV + li * cellLineH, {
              size: cellFontSize,
              bold: isAmount,
              color,
              align,
              baseDir: col.forceLtr ? 'ltr' : 'auto',
            });
          }
        }
        y += rowH;
      }
    }
  }

  // === 7. FOOTER & PAGE NUMBERS ON EVERY PAGE ===
  const totalPages = doc.pageCount;
  for (let p = 0; p < totalPages; p += 1) {
    doc.setPage(p);
    doc.drawLine(leftX, footerTopY - 4, rightX, footerTopY - 4, C_BORDER, 0.6);
    const leftFooter = bi(
      input.language,
      'ShiftWallet — تقرير محلي غير مشفر • للقراءة فقط',
      'ShiftWallet — Local Unencrypted Export • Read-Only Statement',
    );
    const pageNumText = bi(
      input.language,
      `صفحة ${p + 1} من ${totalPages}`,
      `Page ${p + 1} of ${totalPages}`,
    );
    doc.drawText(leftFooter, isRtl ? rightX : leftX, footerTopY + 2, {
      size: 7.5,
      color: C_MUTED,
      align: isRtl ? 'right' : 'left',
      baseDir,
    });
    doc.drawText(pageNumText, isRtl ? leftX : rightX, footerTopY + 2, {
      size: 7.5,
      bold: true,
      color: C_BRAND_DARK,
      align: isRtl ? 'left' : 'right',
      baseDir,
    });
  }

  return {
    bytes: doc.build({
      title: `ShiftWallet Statement ${input.startDate}..${input.endDate}`,
      subject: `Book: ${input.bookName} (${input.bookCurrency})`,
    }),
    pageCount: totalPages,
    warnings,
  };
}
