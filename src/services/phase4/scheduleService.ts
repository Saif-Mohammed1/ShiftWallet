import type { Clock } from '../../core/domain/clock';
import { DomainError } from '../../core/domain/errors';
import type { IdGenerator } from '../../core/domain/ids';
import {
  addDaysToLocalDate,
  daysInMonth,
  formatLocalDate,
  parseLocalDate,
} from '../../core/domain/work/shiftTime';
import type { SqlDriver } from '../../core/ports/storage';
import { assertPositiveMinor, negateMinor, type MinorUnits } from '../../domain/money/money';
import type { LedgerService } from '../ledgerService';

export type ScheduleKind = 'EXPENSE' | 'INCOME' | 'TRANSFER';
export type ScheduleFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
export type OccurrenceStatus = 'PLANNED' | 'POSTED' | 'SKIPPED' | 'CANCELLED';

export interface ScheduleRecord {
  readonly id: string;
  readonly bookId: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly kind: ScheduleKind;
  readonly frequency: ScheduleFrequency;
  readonly intervalCount: number;
  readonly anchorDate: string;
  readonly nextDueDate: string;
  readonly endDate: string | null;
  readonly amountMinor: number;
  readonly currencyCode: string;
  readonly sourceAccountId: string;
  readonly destinationAccountId: string | null;
  readonly categoryId: string | null;
  readonly autoPost: boolean;
  readonly note: string | null;
  readonly archivedAtUtc: string | null;
}

export interface ScheduledOccurrenceRecord {
  readonly id: string;
  readonly scheduleId: string;
  readonly bookId: string;
  readonly occurrenceDate: string;
  readonly amountMinor: number;
  readonly currencyCode: string;
  readonly status: OccurrenceStatus;
  readonly transactionId: string | null;
  readonly postedAtUtc: string | null;
  readonly note: string | null;
}

interface ScheduleRow {
  id: string;
  book_id: string;
  name_en: string;
  name_ar: string;
  kind: ScheduleKind;
  frequency: ScheduleFrequency;
  interval_count: number;
  anchor_date: string;
  next_due_date: string;
  end_date: string | null;
  amount_minor: number;
  currency_code: string;
  source_account_id: string;
  destination_account_id: string | null;
  category_id: string | null;
  auto_post: number;
  note: string | null;
  archived_at_utc: string | null;
}

interface OccurrenceRow {
  id: string;
  schedule_id: string;
  book_id: string;
  occurrence_date: string;
  amount_minor: number;
  currency_code: string;
  status: OccurrenceStatus;
  transaction_id: string | null;
  posted_at_utc: string | null;
  note: string | null;
}

function mapSchedule(r: ScheduleRow): ScheduleRecord {
  return {
    id: r.id,
    bookId: r.book_id,
    nameEn: r.name_en,
    nameAr: r.name_ar,
    kind: r.kind,
    frequency: r.frequency,
    intervalCount: r.interval_count,
    anchorDate: r.anchor_date,
    nextDueDate: r.next_due_date,
    endDate: r.end_date,
    amountMinor: r.amount_minor,
    currencyCode: r.currency_code,
    sourceAccountId: r.source_account_id,
    destinationAccountId: r.destination_account_id,
    categoryId: r.category_id,
    autoPost: r.auto_post === 1,
    note: r.note,
    archivedAtUtc: r.archived_at_utc,
  };
}

function mapOccurrence(r: OccurrenceRow): ScheduledOccurrenceRecord {
  return {
    id: r.id,
    scheduleId: r.schedule_id,
    bookId: r.book_id,
    occurrenceDate: r.occurrence_date,
    amountMinor: r.amount_minor,
    currencyCode: r.currency_code,
    status: r.status,
    transactionId: r.transaction_id,
    postedAtUtc: r.posted_at_utc,
    note: r.note,
  };
}

/** Advances an anchor date by `stepIndex * intervalCount` according to frequency (clamping month-end days). */
export function advanceScheduleDate(
  anchorDate: string,
  frequency: ScheduleFrequency,
  intervalCount: number,
  stepIndex: number,
): string {
  const { year, month, day } = parseLocalDate(anchorDate);
  const delta = intervalCount * stepIndex;
  if (delta === 0) return anchorDate;
  if (frequency === 'DAILY') return addDaysToLocalDate(anchorDate, delta);
  if (frequency === 'WEEKLY') return addDaysToLocalDate(anchorDate, delta * 7);

  const monthsToAdd =
    frequency === 'MONTHLY' ? delta : frequency === 'QUARTERLY' ? delta * 3 : delta * 12;
  const zeroBasedMonth = month - 1 + monthsToAdd;
  const targetYear = year + Math.floor(zeroBasedMonth / 12);
  const targetMonth = (((zeroBasedMonth % 12) + 12) % 12) + 1;
  const clampedDay = Math.min(day, daysInMonth(targetYear, targetMonth));
  return formatLocalDate(targetYear, targetMonth, clampedDay);
}

/**
 * Bills, Subscriptions & Recurring Transactions Service (F13 / T17, T18, T48).
 *
 * Guarantees:
 * - `UNIQUE (schedule_id, occurrence_date)` ensures regenerating or reopening after app
 *   restart NEVER creates a duplicate occurrence (T17).
 * - Skipping an occurrence then editing the schedule template preserves all past `POSTED`
 *   and `SKIPPED` occurrences without duplicating future entries (T48).
 * - Posting an occurrence atomically writes ONE balanced journal (`source='SCHEDULE'`,
 *   `external_key='sched:<scheduleId>:<date>'`) and transitions the occurrence to `POSTED`
 *   in the same SQLite transaction (T18).
 */
export class ScheduleService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly ledger: LedgerService,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async createSchedule(params: {
    readonly bookId: string;
    readonly nameEn: string;
    readonly nameAr?: string;
    readonly kind: ScheduleKind;
    readonly frequency: ScheduleFrequency;
    readonly intervalCount?: number;
    readonly anchorDate: string;
    readonly endDate?: string | null;
    readonly amountMinor: MinorUnits;
    readonly currencyCode?: string;
    readonly sourceAccountId: string;
    readonly destinationAccountId?: string | null;
    readonly categoryId?: string | null;
    readonly autoPost?: boolean;
    readonly note?: string | null;
  }): Promise<ScheduleRecord> {
    const nameEn = params.nameEn.trim();
    const nameAr = (params.nameAr ?? params.nameEn).trim();
    if (!nameEn) throw new DomainError('INVALID_INPUT', 'Schedule name is required');
    parseLocalDate(params.anchorDate);
    if (params.endDate) parseLocalDate(params.endDate);
    const amount = assertPositiveMinor(params.amountMinor, 'schedule.amountMinor');
    if (params.kind === 'TRANSFER' && !params.destinationAccountId) {
      throw new DomainError('INVALID_INPUT', 'Transfer schedule requires destinationAccountId');
    }

    const id = this.ids.next('sch');
    const now = this.clock.nowIso();
    const intervalCount = params.intervalCount ?? 1;

    await this.driver.run(
      `INSERT INTO schedules (
        id, book_id, name_en, name_ar, kind, frequency, interval_count,
        anchor_date, next_due_date, end_date, amount_minor, currency_code,
        source_account_id, destination_account_id, category_id, auto_post,
        note, created_at_utc, updated_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        params.bookId,
        nameEn,
        nameAr,
        params.kind,
        params.frequency,
        intervalCount,
        params.anchorDate,
        params.anchorDate,
        params.endDate ?? null,
        amount,
        params.currencyCode ?? 'EGP',
        params.sourceAccountId,
        params.destinationAccountId ?? null,
        params.categoryId ?? null,
        params.autoPost ? 1 : 0,
        params.note ?? null,
        now,
        now,
      ],
    );
    return this.getScheduleOrThrow(id);
  }

  async getScheduleOrThrow(scheduleId: string): Promise<ScheduleRecord> {
    const row = await this.driver.get<ScheduleRow>('SELECT * FROM schedules WHERE id = ?', [
      scheduleId,
    ]);
    if (!row) throw new DomainError('SCHEDULE_NOT_FOUND', `Schedule "${scheduleId}" not found`);
    return mapSchedule(row);
  }

  async listSchedules(bookId: string, includeArchived = false): Promise<readonly ScheduleRecord[]> {
    const rows = await this.driver.all<ScheduleRow>(
      includeArchived
        ? 'SELECT * FROM schedules WHERE book_id = ? ORDER BY next_due_date ASC'
        : 'SELECT * FROM schedules WHERE book_id = ? AND archived_at_utc IS NULL ORDER BY next_due_date ASC',
      [bookId],
    );
    return rows.map(mapSchedule);
  }

  /**
   * Edits a schedule template (e.g. amount or note) and updates ONLY future `PLANNED`
   * occurrences — strictly preserving `POSTED` and `SKIPPED` history (T48).
   */
  async updateScheduleTemplate(params: {
    readonly scheduleId: string;
    readonly amountMinor?: MinorUnits;
    readonly nameEn?: string;
    readonly nameAr?: string;
    readonly endDate?: string | null;
    readonly note?: string | null;
  }): Promise<ScheduleRecord> {
    const sch = await this.getScheduleOrThrow(params.scheduleId);
    const nextAmount =
      params.amountMinor !== undefined
        ? assertPositiveMinor(params.amountMinor, 'schedule.amountMinor')
        : sch.amountMinor;
    if (params.endDate) parseLocalDate(params.endDate);
    const now = this.clock.nowIso();

    await this.driver.transaction(async (tx) => {
      await tx.run(
        `UPDATE schedules
         SET name_en = ?, name_ar = ?, amount_minor = ?, end_date = ?, note = ?, updated_at_utc = ?
         WHERE id = ?`,
        [
          params.nameEn?.trim() || sch.nameEn,
          params.nameAr?.trim() || sch.nameAr,
          nextAmount,
          params.endDate !== undefined ? params.endDate : sch.endDate,
          params.note !== undefined ? params.note : sch.note,
          now,
          sch.id,
        ],
      );

      // Update ONLY unposted future PLANNED occurrences; POSTED and SKIPPED stay immutable!
      await tx.run(
        `UPDATE scheduled_occurrences SET amount_minor = ? WHERE schedule_id = ? AND status = 'PLANNED'`,
        [nextAmount, sch.id],
      );
    });

    return this.getScheduleOrThrow(sch.id);
  }

  /**
   * Idempotently materializes planned occurrences for all active schedules up to `horizonDate`.
   * Re-running after reopen / restart produces ZERO duplicate occurrences (T17, T48).
   */
  async generateOccurrencesUpTo(
    bookId: string,
    horizonDate: string,
  ): Promise<{ readonly createdCount: number; readonly occurrences: readonly ScheduledOccurrenceRecord[] }> {
    parseLocalDate(horizonDate);
    const schedules = await this.listSchedules(bookId);
    const now = this.clock.nowIso();
    let createdCount = 0;

    for (const sch of schedules) {
      const capDate = sch.endDate && sch.endDate < horizonDate ? sch.endDate : horizonDate;
      let step = 0;
      while (step < 1000) {
        const occDate = advanceScheduleDate(sch.anchorDate, sch.frequency, sch.intervalCount, step);
        if (occDate > capDate) break;
        step += 1;

        const existing = await this.driver.get<{ id: string }>(
          'SELECT id FROM scheduled_occurrences WHERE schedule_id = ? AND occurrence_date = ?',
          [sch.id, occDate],
        );
        if (existing) continue;

        await this.driver.run(
          `INSERT INTO scheduled_occurrences (
            id, schedule_id, book_id, occurrence_date, amount_minor, currency_code,
            status, created_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, 'PLANNED', ?)`,
          [this.ids.next('occ'), sch.id, bookId, occDate, sch.amountMinor, sch.currencyCode, now],
        );
        createdCount += 1;
      }

      // Advance next_due_date to earliest remaining PLANNED occurrence
      const nextPlanned = await this.driver.get<{ occurrence_date: string }>(
        `SELECT occurrence_date FROM scheduled_occurrences
         WHERE schedule_id = ? AND status = 'PLANNED'
         ORDER BY occurrence_date ASC LIMIT 1`,
        [sch.id],
      );
      if (nextPlanned) {
        await this.driver.run('UPDATE schedules SET next_due_date = ?, updated_at_utc = ? WHERE id = ?', [
          nextPlanned.occurrence_date,
          now,
          sch.id,
        ]);
      }
    }

    const occurrences = await this.listOccurrences(bookId);
    return { createdCount, occurrences };
  }

  async listOccurrences(
    bookId: string,
    status?: OccurrenceStatus,
  ): Promise<readonly ScheduledOccurrenceRecord[]> {
    const rows = status
      ? await this.driver.all<OccurrenceRow>(
          'SELECT * FROM scheduled_occurrences WHERE book_id = ? AND status = ? ORDER BY occurrence_date ASC',
          [bookId, status],
        )
      : await this.driver.all<OccurrenceRow>(
          'SELECT * FROM scheduled_occurrences WHERE book_id = ? ORDER BY occurrence_date ASC',
          [bookId],
        );
    return rows.map(mapOccurrence);
  }

  async skipOccurrence(occurrenceId: string, note?: string | null): Promise<ScheduledOccurrenceRecord> {
    const row = await this.driver.get<OccurrenceRow>(
      'SELECT * FROM scheduled_occurrences WHERE id = ?',
      [occurrenceId],
    );
    if (!row) throw new DomainError('OCCURRENCE_NOT_FOUND', `Occurrence "${occurrenceId}" not found`);
    if (row.status !== 'PLANNED') {
      throw new DomainError('OCCURRENCE_ALREADY_SETTLED', `Occurrence is already ${row.status}`);
    }
    await this.driver.run(
      `UPDATE scheduled_occurrences SET status = 'SKIPPED', note = COALESCE(?, note) WHERE id = ?`,
      [note ?? null, row.id],
    );
    const updated = await this.driver.get<OccurrenceRow>(
      'SELECT * FROM scheduled_occurrences WHERE id = ?',
      [row.id],
    );
    return mapOccurrence(updated!);
  }

  /**
   * Pays/posts a planned occurrence ONCE into the Finance ledger inside a single atomic
   * transaction (T18). Re-calling on an already `POSTED` occurrence returns it deduplicated
   * with ZERO duplicate journal entries (safe across app restarts!).
   */
  async postOccurrence(params: {
    readonly occurrenceId: string;
    readonly actualDate?: string;
    readonly actualAmountMinor?: MinorUnits;
  }): Promise<{ readonly occurrence: ScheduledOccurrenceRecord; readonly deduplicated: boolean }> {
    const row = await this.driver.get<OccurrenceRow>(
      'SELECT * FROM scheduled_occurrences WHERE id = ?',
      [params.occurrenceId],
    );
    if (!row) {
      throw new DomainError('OCCURRENCE_NOT_FOUND', `Occurrence "${params.occurrenceId}" not found`);
    }
    if (row.status === 'POSTED' && row.transaction_id) {
      return { occurrence: mapOccurrence(row), deduplicated: true };
    }
    if (row.status !== 'PLANNED') {
      throw new DomainError(
        'OCCURRENCE_ALREADY_SETTLED',
        `Cannot post occurrence in status ${row.status}`,
      );
    }

    const sch = await this.getScheduleOrThrow(row.schedule_id);
    const amount =
      params.actualAmountMinor !== undefined
        ? assertPositiveMinor(params.actualAmountMinor, 'actualAmountMinor')
        : row.amount_minor;
    const postDate = params.actualDate ?? row.occurrence_date;
    parseLocalDate(postDate);

    const externalKey = `sched:${sch.id}:${row.occurrence_date}`;
    const now = this.clock.nowIso();

    let postings;
    if (sch.kind === 'EXPENSE') {
      const expControl = await this.ledger.getOrCreateSystemAccountId(
        sch.bookId,
        'EXPENSE_CONTROL',
        sch.currencyCode,
      );
      postings = [
        {
          accountId: expControl,
          currencyCode: sch.currencyCode,
          nativeAmountMinor: amount,
          bookAmountMinor: amount,
          fxRateDecimal: '1',
          categoryId: sch.categoryId,
          memo: sch.nameEn,
        },
        {
          accountId: sch.sourceAccountId,
          currencyCode: sch.currencyCode,
          nativeAmountMinor: negateMinor(amount),
          bookAmountMinor: negateMinor(amount),
          fxRateDecimal: '1',
          memo: sch.nameEn,
        },
      ];
    } else if (sch.kind === 'INCOME') {
      const incControl = await this.ledger.getOrCreateSystemAccountId(
        sch.bookId,
        'INCOME_CONTROL',
        sch.currencyCode,
      );
      postings = [
        {
          accountId: sch.sourceAccountId,
          currencyCode: sch.currencyCode,
          nativeAmountMinor: amount,
          bookAmountMinor: amount,
          fxRateDecimal: '1',
          memo: sch.nameEn,
        },
        {
          accountId: incControl,
          currencyCode: sch.currencyCode,
          nativeAmountMinor: negateMinor(amount),
          bookAmountMinor: negateMinor(amount),
          fxRateDecimal: '1',
          categoryId: sch.categoryId,
          memo: sch.nameEn,
        },
      ];
    } else {
      postings = [
        {
          accountId: sch.destinationAccountId!,
          currencyCode: sch.currencyCode,
          nativeAmountMinor: amount,
          bookAmountMinor: amount,
          fxRateDecimal: '1',
          memo: sch.nameEn,
        },
        {
          accountId: sch.sourceAccountId,
          currencyCode: sch.currencyCode,
          nativeAmountMinor: negateMinor(amount),
          bookAmountMinor: negateMinor(amount),
          fxRateDecimal: '1',
          memo: sch.nameEn,
        },
      ];
    }

    await this.ledger.postJournal({
      bookId: sch.bookId,
      kind: sch.kind,
      source: 'SCHEDULE',
      externalKey,
      localDate: postDate,
      primaryCurrency: sch.currencyCode,
      totalAmountMinor: amount,
      note: sch.note ?? sch.nameEn,
      postings,
      afterInsertInTx: async (tx, posted) => {
        await tx.run(
          `UPDATE scheduled_occurrences
           SET status = 'POSTED', amount_minor = ?, transaction_id = ?, posted_at_utc = ?
           WHERE id = ?`,
          [amount, posted.transactionId, now, row.id],
        );
      },
    });

    const updated = await this.driver.get<OccurrenceRow>(
      'SELECT * FROM scheduled_occurrences WHERE id = ?',
      [row.id],
    );
    return { occurrence: mapOccurrence(updated!), deduplicated: false };
  }
}
