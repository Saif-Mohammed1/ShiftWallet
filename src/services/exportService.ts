import type { Clock } from '../core/domain/clock';
import type { SqlDriver } from '../core/ports/storage';
import { formatMinorToMajorString } from '../domain/money/money';
import type { LedgerService } from './ledgerService';

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export interface CsvExportResult {
  readonly csv: string;
  readonly rowCount: number;
  readonly exportedAtUtc: string;
}

export interface JsonExportPayload {
  readonly exportVersion: number;
  readonly exportedAtUtc: string;
  readonly bookId: string;
  readonly reportingCurrency: string;
  readonly balancesSummary: Awaited<ReturnType<LedgerService['getBookBalancesSummary']>>;
  readonly accounts: readonly {
    readonly id: string;
    readonly nameEn: string;
    readonly nameAr: string;
    readonly accountClass: string;
    readonly subType: string;
    readonly liquidityClass: string;
    readonly currencyCode: string;
    readonly balanceMinor: number;
    readonly balanceMajor: string;
  }[];
  readonly transactions: readonly {
    readonly id: string;
    readonly localDate: string;
    readonly kind: string;
    readonly status: string;
    readonly primaryCurrency: string;
    readonly totalAmountMinor: number;
    readonly totalAmountMajor: string;
    readonly note: string | null;
  }[];
}

/**
 * CSV and JSON Export service (F22 / T62).
 * Produces readable, deterministic exports whose totals match the live ledger exactly.
 */
export class ExportService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly ledger: LedgerService,
    private readonly clock: Clock,
  ) {}

  async exportTransactionsCsv(
    bookId: string,
    options?: { readonly startDate?: string; readonly endDate?: string; readonly includeReversed?: boolean },
  ): Promise<CsvExportResult> {
    const clauses = ['ft.book_id = ?'];
    const params: string[] = [bookId];
    if (options?.startDate) {
      clauses.push('ft.local_date >= ?');
      params.push(options.startDate);
    }
    if (options?.endDate) {
      clauses.push('ft.local_date <= ?');
      params.push(options.endDate);
    }
    if (!options?.includeReversed) {
      clauses.push("ft.status = 'POSTED'");
    }

    const rows = await this.driver.all<{
      id: string;
      local_date: string;
      kind: string;
      status: string;
      primary_currency: string;
      minor_unit: number;
      total_amount_minor: number;
      note: string | null;
    }>(
      `SELECT ft.id, ft.local_date, ft.kind, ft.status, ft.primary_currency,
              c.minor_unit, ft.total_amount_minor, ft.note
       FROM financial_transactions ft
       JOIN currencies c ON c.code = ft.primary_currency
       WHERE ${clauses.join(' AND ')}
       ORDER BY ft.local_date ASC, ft.created_at_utc ASC`,
      params,
    );

    const header = [
      'id',
      'local_date',
      'kind',
      'status',
      'currency',
      'amount_major',
      'amount_minor',
      'note',
    ].join(',');

    const lines = [header];
    for (const r of rows) {
      lines.push(
        [
          escapeCsvCell(r.id),
          escapeCsvCell(r.local_date),
          escapeCsvCell(r.kind),
          escapeCsvCell(r.status),
          escapeCsvCell(r.primary_currency),
          escapeCsvCell(formatMinorToMajorString(r.total_amount_minor, r.minor_unit)),
          escapeCsvCell(r.total_amount_minor),
          escapeCsvCell(r.note),
        ].join(','),
      );
    }

    // UTF-8 BOM ensures Arabic notes open cleanly in Excel/LibreOffice
    const csv = `\uFEFF${lines.join('\n')}\n`;
    return {
      csv,
      rowCount: rows.length,
      exportedAtUtc: this.clock.nowIso(),
    };
  }

  async exportBookJson(bookId: string): Promise<JsonExportPayload> {
    const balancesSummary = await this.ledger.getBookBalancesSummary(bookId);
    const activeAccounts = await this.ledger.listActiveAccounts(bookId);
    const currencyMinorUnits = new Map<string, number>();
    const curRows = await this.driver.all<{ code: string; minor_unit: number }>(
      'SELECT code, minor_unit FROM currencies',
    );
    for (const c of curRows) {
      currencyMinorUnits.set(c.code, c.minor_unit);
    }

    const accounts = [];
    for (const a of activeAccounts) {
      const bal = await this.ledger.getAccountNativeBalanceMinor(bookId, a.id);
      const mu = currencyMinorUnits.get(a.currencyCode) ?? 2;
      accounts.push({
        id: a.id,
        nameEn: a.nameEn,
        nameAr: a.nameAr,
        accountClass: a.accountClass,
        subType: a.subType,
        liquidityClass: a.liquidityClass,
        currencyCode: a.currencyCode,
        balanceMinor: bal,
        balanceMajor: formatMinorToMajorString(bal, mu),
      });
    }

    const txns = await this.ledger.searchTransactions(bookId, { includeReversed: true, limit: 500 });
    const transactions = txns.map((t) => {
      const mu = currencyMinorUnits.get(t.primaryCurrency) ?? 2;
      return {
        id: t.id,
        localDate: t.localDate,
        kind: t.kind,
        status: t.status,
        primaryCurrency: t.primaryCurrency,
        totalAmountMinor: t.totalAmountMinor,
        totalAmountMajor: formatMinorToMajorString(t.totalAmountMinor, mu),
        note: t.note,
      };
    });

    return {
      exportVersion: 1,
      exportedAtUtc: this.clock.nowIso(),
      bookId,
      reportingCurrency: balancesSummary.bookCurrency,
      balancesSummary,
      accounts,
      transactions,
    };
  }
}
