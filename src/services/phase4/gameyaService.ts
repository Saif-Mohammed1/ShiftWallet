import type { Clock } from '../../core/domain/clock';
import { DomainError } from '../../core/domain/errors';
import type { IdGenerator } from '../../core/domain/ids';
import { parseLocalDate } from '../../core/domain/work/shiftTime';
import type { SqlDriver } from '../../core/ports/storage';
import {
  assertNonNegativeMinor,
  assertPositiveMinor,
  negateMinor,
  type MinorUnits,
} from '../../domain/money/money';
import type { PostingDraft } from '../../domain/ledger/types';
import type { LedgerService } from '../ledgerService';
import { advanceScheduleDate } from './scheduleService';

export type GameyaStatus = 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
export type GameyaInstallmentStatus = 'PENDING' | 'PARTIAL' | 'PAID' | 'MISSED';

export interface GameyaCircleRecord {
  readonly id: string;
  readonly bookId: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly organizerName: string | null;
  readonly currencyCode: string;
  readonly installmentMinor: number;
  readonly totalInstallments: number;
  readonly myTurnIndex: number;
  readonly frequency: 'WEEKLY' | 'MONTHLY';
  readonly startDate: string;
  readonly payoutExpectedDate: string;
  readonly receivableAccountId: string;
  readonly liabilityAccountId: string;
  readonly status: GameyaStatus;
  readonly note: string | null;
}

export interface GameyaInstallmentRecord {
  readonly id: string;
  readonly circleId: string;
  readonly turnNumber: number;
  readonly dueDate: string;
  readonly expectedMinor: number;
  readonly paidMinor: number;
  readonly status: GameyaInstallmentStatus;
  readonly transactionId: string | null;
}

export interface GameyaCircleStatus {
  readonly circle: GameyaCircleRecord;
  readonly totalPoolMinor: number;
  readonly paidTotalMinor: number;
  readonly remainingExpectedMinor: number;
  readonly receivableRightMinor: number; // Pre-payout right (0 after payout!)
  readonly liabilityObligationMinor: number; // Post-payout obligation (0 before payout!)
  readonly payoutReceived: boolean;
  readonly grossPayoutMinor: number;
  readonly installments: readonly GameyaInstallmentRecord[];
}

interface CircleRow {
  id: string;
  book_id: string;
  name_en: string;
  name_ar: string;
  organizer_name: string | null;
  currency_code: string;
  installment_minor: number;
  total_installments: number;
  my_turn_index: number;
  frequency: 'WEEKLY' | 'MONTHLY';
  start_date: string;
  payout_expected_date: string;
  receivable_account_id: string;
  liability_account_id: string;
  status: GameyaStatus;
  note: string | null;
}

interface InstallmentRow {
  id: string;
  circle_id: string;
  turn_number: number;
  due_date: string;
  expected_minor: number;
  paid_minor: number;
  status: GameyaInstallmentStatus;
  transaction_id: string | null;
}

function mapCircle(r: CircleRow): GameyaCircleRecord {
  return {
    id: r.id,
    bookId: r.book_id,
    nameEn: r.name_en,
    nameAr: r.name_ar,
    organizerName: r.organizer_name,
    currencyCode: r.currency_code,
    installmentMinor: r.installment_minor,
    totalInstallments: r.total_installments,
    myTurnIndex: r.my_turn_index,
    frequency: r.frequency,
    startDate: r.start_date,
    payoutExpectedDate: r.payout_expected_date,
    receivableAccountId: r.receivable_account_id,
    liabilityAccountId: r.liability_account_id,
    status: r.status,
    note: r.note,
  };
}

function mapInst(r: InstallmentRow): GameyaInstallmentRecord {
  return {
    id: r.id,
    circleId: r.circle_id,
    turnNumber: r.turn_number,
    dueDate: r.due_date,
    expectedMinor: r.expected_minor,
    paidMinor: r.paid_minor,
    status: r.status,
    transactionId: r.transaction_id,
  };
}

/**
 * Egyptian Gameya (Savings Circle) Service (Master Spec §2.3 — F16 / T11).
 *
 * Non-negotiable accounting invariants:
 * - Pre-payout contributions build a Gameya Receivable right (NOT consumer expense!).
 * - Payout recovers the accumulated Receivable right to 0 and books ONLY the unpaid future
 *   turns as a Gameya Liability obligation (NOT consumer income!).
 * - Post-payout contributions reduce the Gameya Liability (NOT consumer expense!).
 * - Explicit organizer fees (if any) are booked separately as an expense.
 * - Example T11: 50,000 EGP Gameya (10 × 5,000), 3 paid before payout -> receivable = 15,000;
 *   at 50,000 payout -> receivable = 0, liability = 35,000, cash +50,000, income = 0, expense = 0!
 */
export class GameyaService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly ledger: LedgerService,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async createCircle(params: {
    readonly bookId: string;
    readonly nameEn: string;
    readonly nameAr?: string;
    readonly organizerName?: string | null;
    readonly currencyCode?: string;
    readonly installmentMinor: MinorUnits;
    readonly totalInstallments: number;
    readonly myTurnIndex: number;
    readonly frequency?: 'WEEKLY' | 'MONTHLY';
    readonly startDate: string;
    readonly note?: string | null;
  }): Promise<GameyaCircleStatus> {
    const nameEn = params.nameEn.trim();
    const nameAr = (params.nameAr ?? params.nameEn).trim();
    if (!nameEn) throw new DomainError('INVALID_INPUT', 'Gameya circle name is required');
    parseLocalDate(params.startDate);
    const installmentMinor = assertPositiveMinor(params.installmentMinor, 'installmentMinor');
    if (
      !Number.isInteger(params.totalInstallments) ||
      params.totalInstallments < 2 ||
      params.totalInstallments > 120
    ) {
      throw new DomainError('INVALID_INPUT', 'totalInstallments must be in 2..120');
    }
    if (
      !Number.isInteger(params.myTurnIndex) ||
      params.myTurnIndex < 1 ||
      params.myTurnIndex > params.totalInstallments
    ) {
      throw new DomainError('INVALID_INPUT', 'myTurnIndex must be in 1..totalInstallments');
    }

    const currencyCode = params.currencyCode ?? 'EGP';
    const frequency = params.frequency ?? 'MONTHLY';
    const payoutExpectedDate = advanceScheduleDate(
      params.startDate,
      frequency,
      1,
      params.myTurnIndex - 1,
    );

    const recAccount = await this.ledger.createAccount({
      bookId: params.bookId,
      accountClass: 'ASSET',
      subType: 'RECEIVABLE',
      liquidityClass: 'RECEIVABLE',
      currencyCode,
      nameEn: `Gameya Right: ${nameEn}`,
      nameAr: `حق جمعية: ${nameAr}`,
      includeInNetWorth: true,
    });

    const liabAccount = await this.ledger.createAccount({
      bookId: params.bookId,
      accountClass: 'LIABILITY',
      subType: 'LIABILITY',
      liquidityClass: 'LIABILITY',
      currencyCode,
      nameEn: `Gameya Obligation: ${nameEn}`,
      nameAr: `التزام جمعية: ${nameAr}`,
      includeInNetWorth: true,
    });

    const circleId = this.ids.next('gam');
    const now = this.clock.nowIso();

    await this.driver.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO savings_circles (
          id, book_id, name_en, name_ar, organizer_name, currency_code,
          installment_minor, total_installments, my_turn_index, frequency,
          start_date, payout_expected_date, receivable_account_id, liability_account_id,
          status, note, created_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
        [
          circleId,
          params.bookId,
          nameEn,
          nameAr,
          params.organizerName ?? null,
          currencyCode,
          installmentMinor,
          params.totalInstallments,
          params.myTurnIndex,
          frequency,
          params.startDate,
          payoutExpectedDate,
          recAccount.id,
          liabAccount.id,
          params.note ?? null,
          now,
        ],
      );

      for (let turn = 1; turn <= params.totalInstallments; turn += 1) {
        const dueDate = advanceScheduleDate(params.startDate, frequency, 1, turn - 1);
        await tx.run(
          `INSERT INTO circle_installments (
            id, circle_id, book_id, turn_number, due_date, expected_minor,
            paid_minor, status, created_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, 0, 'PENDING', ?)`,
          [this.ids.next('gmi'), circleId, params.bookId, turn, dueDate, installmentMinor, now],
        );
      }
    });

    return this.getCircleStatus(circleId);
  }

  async getCircleOrThrow(circleId: string): Promise<GameyaCircleRecord> {
    const row = await this.driver.get<CircleRow>('SELECT * FROM savings_circles WHERE id = ?', [
      circleId,
    ]);
    if (!row) throw new DomainError('GAMEYA_NOT_FOUND', `Gameya circle "${circleId}" not found`);
    return mapCircle(row);
  }

  async listCircles(bookId: string): Promise<readonly GameyaCircleStatus[]> {
    const rows = await this.driver.all<CircleRow>(
      'SELECT * FROM savings_circles WHERE book_id = ? ORDER BY created_at_utc ASC',
      [bookId],
    );
    const out: GameyaCircleStatus[] = [];
    for (const r of rows) {
      out.push(await this.getCircleStatus(r.id));
    }
    return out;
  }

  async getCircleStatus(circleId: string): Promise<GameyaCircleStatus> {
    const circle = await this.getCircleOrThrow(circleId);
    const instRows = await this.driver.all<InstallmentRow>(
      'SELECT * FROM circle_installments WHERE circle_id = ? ORDER BY turn_number ASC',
      [circle.id],
    );
    const installments = instRows.map(mapInst);
    const payoutRow = await this.driver.get<{ gross_payout_minor: number }>(
      'SELECT gross_payout_minor FROM circle_payouts WHERE circle_id = ?',
      [circle.id],
    );

    const receivableRightMinor = await this.ledger.getAccountNativeBalanceMinor(
      circle.bookId,
      circle.receivableAccountId,
    );
    const liabilityObligationMinor = await this.ledger.getAccountNativeBalanceMinor(
      circle.bookId,
      circle.liabilityAccountId,
    );

    const totalPoolMinor = circle.installmentMinor * circle.totalInstallments;
    const paidTotalMinor = installments.reduce((s, i) => s + i.paidMinor, 0);

    return {
      circle,
      totalPoolMinor,
      paidTotalMinor,
      remainingExpectedMinor: Math.max(0, totalPoolMinor - paidTotalMinor),
      receivableRightMinor,
      liabilityObligationMinor,
      payoutReceived: payoutRow !== undefined && payoutRow !== null,
      grossPayoutMinor: payoutRow?.gross_payout_minor ?? 0,
      installments,
    };
  }

  /**
   * Pays a Gameya turn installment (ZERO consumer expense!):
   * - Before payout -> increases Gameya Receivable Asset (`Debit` receivable, `Credit` cash/bank).
   * - After payout -> reduces Gameya Liability (`Debit` liability, `Credit` cash/bank).
   */
  async payInstallment(params: {
    readonly circleId: string;
    readonly turnNumber: number;
    readonly fundingAccountId: string;
    readonly localDate: string;
    readonly note?: string | null;
  }): Promise<GameyaCircleStatus> {
    parseLocalDate(params.localDate);
    const status = await this.getCircleStatus(params.circleId);
    const circle = status.circle;
    const inst = status.installments.find((i) => i.turnNumber === params.turnNumber);
    if (!inst) {
      throw new DomainError('INVALID_INPUT', `Gameya turn #${params.turnNumber} does not exist`);
    }
    if (inst.status === 'PAID') {
      throw new DomainError(
        'GAMEYA_INSTALLMENT_ALREADY_PAID',
        `Gameya turn #${params.turnNumber} is already paid`,
      );
    }

    const amount = inst.expectedMinor - inst.paidMinor;
    const targetAccountId = status.payoutReceived
      ? circle.liabilityAccountId
      : circle.receivableAccountId;
    const now = this.clock.nowIso();

    await this.ledger.postJournal({
      bookId: circle.bookId,
      kind: 'GAMEYA_EVENT',
      localDate: params.localDate,
      primaryCurrency: circle.currencyCode,
      totalAmountMinor: amount,
      externalKey: `gameya:${circle.id}:turn:${params.turnNumber}`,
      note: params.note ?? `Gameya ${circle.nameEn} turn #${params.turnNumber}`,
      postings: [
        {
          accountId: targetAccountId,
          currencyCode: circle.currencyCode,
          nativeAmountMinor: amount,
          bookAmountMinor: amount,
          fxRateDecimal: '1',
          memo: status.payoutReceived ? 'Gameya obligation repayment' : 'Gameya contribution right',
        },
        {
          accountId: params.fundingAccountId,
          currencyCode: circle.currencyCode,
          nativeAmountMinor: negateMinor(amount),
          bookAmountMinor: negateMinor(amount),
          fxRateDecimal: '1',
          memo: `Gameya ${circle.nameEn} turn #${params.turnNumber}`,
        },
      ],
      afterInsertInTx: async (tx, posted) => {
        await tx.run(
          `UPDATE circle_installments
           SET paid_minor = expected_minor, status = 'PAID', transaction_id = ?, paid_at_utc = ?
           WHERE id = ?`,
          [posted.transactionId, now, inst.id],
        );

        const unpaid = await tx.get<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM circle_installments WHERE circle_id = ? AND status != 'PAID'`,
          [circle.id],
        );
        if (status.payoutReceived && (unpaid?.cnt ?? 0) === 0) {
          await tx.run(`UPDATE savings_circles SET status = 'COMPLETED' WHERE id = ?`, [circle.id]);
        }
      },
    });

    return this.getCircleStatus(circle.id);
  }

  /**
   * Records receiving the Gameya payout (T11):
   * - Recovers existing pre-payout Gameya right (`receivable -> 0`)
   * - Books unpaid future turns as Gameya Liability (`liability = gross - recoveredRight`)
   * - Books optional explicit organizer fee separately as expense (never conflated with principal)
   * - ZERO consumer income!
   */
  async recordPayout(params: {
    readonly circleId: string;
    readonly depositAccountId: string;
    readonly payoutDate: string;
    readonly feeMinor?: MinorUnits;
    readonly note?: string | null;
  }): Promise<GameyaCircleStatus> {
    parseLocalDate(params.payoutDate);
    const status = await this.getCircleStatus(params.circleId);
    const circle = status.circle;
    if (status.payoutReceived) {
      throw new DomainError('GAMEYA_ALREADY_PAID_OUT', `Gameya "${circle.nameEn}" payout already recorded`);
    }

    const grossPayoutMinor = status.totalPoolMinor;
    const feeMinor = assertNonNegativeMinor(params.feeMinor ?? 0, 'gameya.feeMinor');
    if (feeMinor >= grossPayoutMinor) {
      throw new DomainError('INVALID_INPUT', 'Gameya fee cannot exceed or equal gross payout');
    }

    const recoveredRightMinor = Math.min(grossPayoutMinor, Math.max(0, status.receivableRightMinor));
    const newObligationMinor = grossPayoutMinor - recoveredRightMinor;
    const netDepositMinor = grossPayoutMinor - feeMinor;

    const postings: PostingDraft[] = [
      {
        accountId: params.depositAccountId,
        currencyCode: circle.currencyCode,
        nativeAmountMinor: netDepositMinor,
        bookAmountMinor: netDepositMinor,
        fxRateDecimal: '1',
        memo: `Gameya payout: ${circle.nameEn}`,
      },
    ];

    if (feeMinor > 0) {
      const expControl = await this.ledger.getOrCreateSystemAccountId(
        circle.bookId,
        'EXPENSE_CONTROL',
        circle.currencyCode,
      );
      postings.push({
        accountId: expControl,
        currencyCode: circle.currencyCode,
        nativeAmountMinor: feeMinor,
        bookAmountMinor: feeMinor,
        fxRateDecimal: '1',
        memo: `Gameya organizer fee: ${circle.nameEn}`,
      });
    }

    if (recoveredRightMinor > 0) {
      postings.push({
        accountId: circle.receivableAccountId,
        currencyCode: circle.currencyCode,
        nativeAmountMinor: negateMinor(recoveredRightMinor),
        bookAmountMinor: negateMinor(recoveredRightMinor),
        fxRateDecimal: '1',
        memo: 'Recover pre-payout Gameya right',
      });
    }

    if (newObligationMinor > 0) {
      postings.push({
        accountId: circle.liabilityAccountId,
        currencyCode: circle.currencyCode,
        nativeAmountMinor: negateMinor(newObligationMinor),
        bookAmountMinor: negateMinor(newObligationMinor),
        fxRateDecimal: '1',
        memo: 'Future Gameya installment obligation',
      });
    }

    const now = this.clock.nowIso();
    await this.ledger.postJournal({
      bookId: circle.bookId,
      kind: 'GAMEYA_EVENT',
      localDate: params.payoutDate,
      primaryCurrency: circle.currencyCode,
      totalAmountMinor: grossPayoutMinor,
      externalKey: `gameya:${circle.id}:payout`,
      note: params.note ?? `Gameya payout: ${circle.nameEn}`,
      postings,
      afterInsertInTx: async (tx, posted) => {
        await tx.run(
          `INSERT INTO circle_payouts (
            id, circle_id, book_id, payout_date, gross_payout_minor,
            recovered_right_minor, new_obligation_minor, fee_minor,
            deposit_account_id, transaction_id, note, created_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            this.ids.next('gmp'),
            circle.id,
            circle.bookId,
            params.payoutDate,
            grossPayoutMinor,
            recoveredRightMinor,
            newObligationMinor,
            feeMinor,
            params.depositAccountId,
            posted.transactionId,
            params.note ?? null,
            now,
          ],
        );

        const unpaid = await tx.get<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM circle_installments WHERE circle_id = ? AND status != 'PAID'`,
          [circle.id],
        );
        if ((unpaid?.cnt ?? 0) === 0) {
          await tx.run(`UPDATE savings_circles SET status = 'COMPLETED' WHERE id = ?`, [circle.id]);
        }
      },
    });

    return this.getCircleStatus(circle.id);
  }
}
