import type { Clock } from '../../core/domain/clock';
import { DomainError } from '../../core/domain/errors';
import type { IdGenerator } from '../../core/domain/ids';
import { addDaysToLocalDate, parseLocalDate } from '../../core/domain/work/shiftTime';
import type { SqlDriver } from '../../core/ports/storage';
import { assertPositiveMinor, type MinorUnits } from '../../domain/money/money';
import type { LedgerService } from '../ledgerService';
import type { PayrollService } from '../work/payrollService';
import type { GameyaService } from './gameyaService';
import type { ObligationsAndGoalsService } from './obligationsAndGoalsService';
import type { ScheduleService } from './scheduleService';

export type ForecastConfidence = 'CONFIRMED' | 'EXPECTED' | 'UNCERTAIN';
export type ForecastEventSource =
  | 'PAYROLL'
  | 'SCHEDULE'
  | 'GAMEYA_INSTALLMENT'
  | 'GAMEYA_PAYOUT'
  | 'INSTALLMENT_PLAN'
  | 'SCENARIO';

export interface ForecastScenarioRecord {
  readonly id: string;
  readonly bookId: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly includeUncertain: boolean;
  readonly horizonDays: number;
  readonly note: string | null;
}

export interface ScenarioEventRecord {
  readonly id: string;
  readonly scenarioId: string;
  readonly eventDate: string;
  readonly direction: 'INFLOW' | 'OUTFLOW';
  readonly amountMinor: number;
  readonly currencyCode: string;
  readonly label: string;
  readonly confidence: ForecastConfidence;
}

export interface ProjectedCashflowItem {
  readonly date: string;
  readonly source: ForecastEventSource;
  readonly direction: 'INFLOW' | 'OUTFLOW';
  readonly amountMinor: number;
  readonly confidence: ForecastConfidence;
  readonly label: string;
}

export interface ProjectedDayPoint {
  readonly date: string;
  readonly inflowMinor: number;
  readonly outflowMinor: number;
  readonly projectedLiquidMinor: number;
}

export interface CashflowProjectionResult {
  readonly bookCurrency: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly scenarioId: string | null;
  /** Strictly actual available liquid balance at startDate (never counts Expected/Earned salary!). */
  readonly startingLiquidMinor: number;
  readonly endingProjectedLiquidMinor: number;
  readonly minimumProjectedLiquidMinor: number;
  readonly minimumProjectedDate: string;
  readonly totalProjectedInflowMinor: number;
  readonly totalProjectedOutflowMinor: number;
  readonly expectedSalaryInflowMinor: number;
  readonly scheduledBillsOutflowMinor: number;
  readonly gameyaNetFlowMinor: number;
  readonly installmentOutflowMinor: number;
  readonly items: readonly ProjectedCashflowItem[];
  readonly dailyTimeline: readonly ProjectedDayPoint[];
}

/**
 * Salary & Cashflow Forecast + Non-Posting What-If Scenario Engine (X05 / T38).
 *
 * Non-negotiable invariants:
 * - Starting liquidity is ALWAYS strictly `availableLiquidMinor` — Expected and Earned
 *   unreceived salary are NEVER counted as existing cash!
 * - Already-received payroll cash is NEVER double-counted in future inflows (only unpaid
 *   `outstandingMinor` or `expectedRemainingMinor` is projected).
 * - Already `POSTED` / `SKIPPED` / `CANCELLED` bill occurrences are excluded from future
 *   outflows (T18).
 * - Creating, editing, projecting, or deleting scenarios produces ZERO writes to
 *   `financial_transactions`, `journal_entries`, or `journal_postings` (T38).
 */
export class ForecastService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly ledger: LedgerService,
    private readonly payroll: PayrollService,
    private readonly schedules: ScheduleService,
    private readonly gameya: GameyaService,
    private readonly obligations: ObligationsAndGoalsService,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async createScenario(params: {
    readonly bookId: string;
    readonly nameEn: string;
    readonly nameAr?: string;
    readonly includeUncertain?: boolean;
    readonly horizonDays?: number;
    readonly note?: string | null;
  }): Promise<ForecastScenarioRecord> {
    const nameEn = params.nameEn.trim();
    const nameAr = (params.nameAr ?? params.nameEn).trim();
    if (!nameEn) throw new DomainError('INVALID_INPUT', 'Scenario name is required');
    const horizonDays = params.horizonDays ?? 30;
    if (!Number.isInteger(horizonDays) || horizonDays < 1 || horizonDays > 365) {
      throw new DomainError('INVALID_INPUT', 'horizonDays must be in 1..365');
    }

    const id = this.ids.next('fsc');
    const now = this.clock.nowIso();
    await this.driver.run(
      `INSERT INTO forecast_scenarios (
        id, book_id, name_en, name_ar, include_uncertain, horizon_days, note, created_at_utc, updated_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        params.bookId,
        nameEn,
        nameAr,
        params.includeUncertain ? 1 : 0,
        horizonDays,
        params.note ?? null,
        now,
        now,
      ],
    );
    return this.getScenarioOrThrow(id);
  }

  async getScenarioOrThrow(scenarioId: string): Promise<ForecastScenarioRecord> {
    const row = await this.driver.get<{
      id: string;
      book_id: string;
      name_en: string;
      name_ar: string;
      include_uncertain: number;
      horizon_days: number;
      note: string | null;
    }>('SELECT * FROM forecast_scenarios WHERE id = ?', [scenarioId]);
    if (!row) throw new DomainError('SCENARIO_NOT_FOUND', `Scenario "${scenarioId}" not found`);
    return {
      id: row.id,
      bookId: row.book_id,
      nameEn: row.name_en,
      nameAr: row.name_ar,
      includeUncertain: row.include_uncertain === 1,
      horizonDays: row.horizon_days,
      note: row.note,
    };
  }

  async listScenarios(bookId: string): Promise<readonly ForecastScenarioRecord[]> {
    const rows = await this.driver.all<{
      id: string;
      book_id: string;
      name_en: string;
      name_ar: string;
      include_uncertain: number;
      horizon_days: number;
      note: string | null;
    }>('SELECT * FROM forecast_scenarios WHERE book_id = ? ORDER BY created_at_utc ASC', [bookId]);
    return rows.map((row) => ({
      id: row.id,
      bookId: row.book_id,
      nameEn: row.name_en,
      nameAr: row.name_ar,
      includeUncertain: row.include_uncertain === 1,
      horizonDays: row.horizon_days,
      note: row.note,
    }));
  }

  async updateScenario(params: {
    readonly scenarioId: string;
    readonly nameEn?: string;
    readonly nameAr?: string;
    readonly includeUncertain?: boolean;
    readonly horizonDays?: number;
    readonly note?: string | null;
  }): Promise<ForecastScenarioRecord> {
    const existing = await this.getScenarioOrThrow(params.scenarioId);
    const horizonDays = params.horizonDays ?? existing.horizonDays;
    if (!Number.isInteger(horizonDays) || horizonDays < 1 || horizonDays > 365) {
      throw new DomainError('INVALID_INPUT', 'horizonDays must be in 1..365');
    }
    await this.driver.run(
      `UPDATE forecast_scenarios
       SET name_en = ?, name_ar = ?, include_uncertain = ?, horizon_days = ?, note = ?, updated_at_utc = ?
       WHERE id = ?`,
      [
        params.nameEn?.trim() || existing.nameEn,
        params.nameAr?.trim() || existing.nameAr,
        (params.includeUncertain ?? existing.includeUncertain) ? 1 : 0,
        horizonDays,
        params.note !== undefined ? params.note : existing.note,
        this.clock.nowIso(),
        existing.id,
      ],
    );
    return this.getScenarioOrThrow(existing.id);
  }

  async deleteScenario(scenarioId: string): Promise<void> {
    await this.getScenarioOrThrow(scenarioId);
    await this.driver.run('DELETE FROM forecast_scenarios WHERE id = ?', [scenarioId]);
  }

  async addScenarioEvent(params: {
    readonly scenarioId: string;
    readonly eventDate: string;
    readonly direction: 'INFLOW' | 'OUTFLOW';
    readonly amountMinor: MinorUnits;
    readonly currencyCode?: string;
    readonly label: string;
    readonly confidence?: ForecastConfidence;
  }): Promise<ScenarioEventRecord> {
    await this.getScenarioOrThrow(params.scenarioId);
    parseLocalDate(params.eventDate);
    const amountMinor = assertPositiveMinor(params.amountMinor, 'scenarioEvent.amountMinor');
    const label = params.label.trim();
    if (!label) throw new DomainError('INVALID_INPUT', 'Scenario event label is required');

    const id = this.ids.next('sev');
    const currencyCode = params.currencyCode ?? 'EGP';
    const confidence = params.confidence ?? 'EXPECTED';
    await this.driver.run(
      `INSERT INTO scenario_events (
        id, scenario_id, event_date, direction, amount_minor, currency_code, label, confidence, created_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        params.scenarioId,
        params.eventDate,
        params.direction,
        amountMinor,
        currencyCode,
        label,
        confidence,
        this.clock.nowIso(),
      ],
    );
    return {
      id,
      scenarioId: params.scenarioId,
      eventDate: params.eventDate,
      direction: params.direction,
      amountMinor,
      currencyCode,
      label,
      confidence,
    };
  }

  async listScenarioEvents(scenarioId: string): Promise<readonly ScenarioEventRecord[]> {
    const rows = await this.driver.all<{
      id: string;
      scenario_id: string;
      event_date: string;
      direction: 'INFLOW' | 'OUTFLOW';
      amount_minor: number;
      currency_code: string;
      label: string;
      confidence: ForecastConfidence;
    }>('SELECT * FROM scenario_events WHERE scenario_id = ? ORDER BY event_date ASC', [scenarioId]);
    return rows.map((r) => ({
      id: r.id,
      scenarioId: r.scenario_id,
      eventDate: r.event_date,
      direction: r.direction,
      amountMinor: r.amount_minor,
      currencyCode: r.currency_code,
      label: r.label,
      confidence: r.confidence,
    }));
  }

  /**
   * Projects daily available liquid cash over `[startDate, startDate + horizonDays]`.
   * Pure read-only projection — writes ZERO rows to any ledger or subledger table (T38).
   */
  async projectCashflow(params: {
    readonly bookId: string;
    readonly startDate: string;
    readonly horizonDays?: number;
    readonly scenarioId?: string | null;
    readonly includeUncertain?: boolean;
  }): Promise<CashflowProjectionResult> {
    parseLocalDate(params.startDate);
    let scenario: ForecastScenarioRecord | null = null;
    if (params.scenarioId) {
      scenario = await this.getScenarioOrThrow(params.scenarioId);
    }

    const horizonDays = params.horizonDays ?? scenario?.horizonDays ?? 30;
    const includeUncertain = params.includeUncertain ?? scenario?.includeUncertain ?? false;
    const endDate = addDaysToLocalDate(params.startDate, horizonDays);

    const balances = await this.ledger.getBookBalancesSummary(params.bookId);
    const startingLiquidMinor = balances.availableLiquidMinor;

    const items: ProjectedCashflowItem[] = [];

    // 1. Unpaid payroll inflows (expected/earned minus ALREADY RECEIVED so zero double counting!)
    const periods = await this.payroll.listPayPeriods(params.bookId);
    for (const p of periods) {
      if (p.endDate < params.startDate || p.endDate > endDate) continue;
      const summary = await this.payroll.calculatePayPeriodSummary(p.id);
      const calc = summary.calculation;
      // If period is FINALIZED, project earned outstanding; if OPEN, project max(earned, expected) - received
      const targetNet =
        p.status === 'OPEN'
          ? Math.max(calc.payableNetMinor, calc.expected.netMinor)
          : calc.payableNetMinor;
      const remainingInflow = Math.max(0, targetNet - calc.receivedMinor);
      if (remainingInflow > 0) {
        items.push({
          date: p.endDate,
          source: 'PAYROLL',
          direction: 'INFLOW',
          amountMinor: remainingInflow,
          confidence: p.status === 'OPEN' ? 'EXPECTED' : 'CONFIRMED',
          label: `Salary (${p.startDate}..${p.endDate})`,
        });
      }
    }

    // 2. PLANNED scheduled bill/income occurrences ONLY (POSTED/SKIPPED excluded — T18!)
    const occurrences = await this.schedules.listOccurrences(params.bookId, 'PLANNED');
    const allSchedules = await this.schedules.listSchedules(params.bookId, true);
    const scheduleMap = new Map(allSchedules.map((s) => [s.id, s]));
    for (const occ of occurrences) {
      if (occ.occurrenceDate < params.startDate || occ.occurrenceDate > endDate) continue;
      const sch = scheduleMap.get(occ.scheduleId);
      if (!sch || sch.kind === 'TRANSFER') continue;
      items.push({
        date: occ.occurrenceDate,
        source: 'SCHEDULE',
        direction: sch.kind === 'INCOME' ? 'INFLOW' : 'OUTFLOW',
        amountMinor: occ.amountMinor,
        confidence: 'CONFIRMED',
        label: sch.nameEn,
      });
    }

    // 3. Pending Gameya installments (outflow) & unreceived payouts (inflow)
    const circles = await this.gameya.listCircles(params.bookId);
    for (const st of circles) {
      if (st.circle.status !== 'ACTIVE') continue;
      for (const inst of st.installments) {
        if (inst.status === 'PAID') continue;
        if (inst.dueDate < params.startDate || inst.dueDate > endDate) continue;
        const rem = Math.max(0, inst.expectedMinor - inst.paidMinor);
        if (rem > 0) {
          items.push({
            date: inst.dueDate,
            source: 'GAMEYA_INSTALLMENT',
            direction: 'OUTFLOW',
            amountMinor: rem,
            confidence: 'CONFIRMED',
            label: `Gameya ${st.circle.nameEn} #${inst.turnNumber}`,
          });
        }
      }
      if (
        !st.payoutReceived &&
        st.circle.payoutExpectedDate >= params.startDate &&
        st.circle.payoutExpectedDate <= endDate
      ) {
        items.push({
          date: st.circle.payoutExpectedDate,
          source: 'GAMEYA_PAYOUT',
          direction: 'INFLOW',
          amountMinor: st.totalPoolMinor,
          confidence: 'EXPECTED',
          label: `Gameya payout: ${st.circle.nameEn}`,
        });
      }
    }

    // 4. Pending installment plan payments
    const plans = await this.obligations.listInstallmentPlans(params.bookId);
    for (const plan of plans) {
      if (plan.status !== 'ACTIVE') continue;
      for (const pay of plan.payments) {
        if (pay.status === 'PAID') continue;
        if (pay.dueDate < params.startDate || pay.dueDate > endDate) continue;
        items.push({
          date: pay.dueDate,
          source: 'INSTALLMENT_PLAN',
          direction: 'OUTFLOW',
          amountMinor: pay.principalMinor + pay.feeMinor,
          confidence: 'CONFIRMED',
          label: `${plan.nameEn} #${pay.installmentNumber}`,
        });
      }
    }

    // 5. Optional What-If scenario events
    if (scenario) {
      const scEvents = await this.listScenarioEvents(scenario.id);
      for (const ev of scEvents) {
        if (ev.eventDate < params.startDate || ev.eventDate > endDate) continue;
        if (ev.confidence === 'UNCERTAIN' && !includeUncertain) continue;
        items.push({
          date: ev.eventDate,
          source: 'SCENARIO',
          direction: ev.direction,
          amountMinor: ev.amountMinor,
          confidence: ev.confidence,
          label: ev.label,
        });
      }
    }

    items.sort((a, b) => a.date.localeCompare(b.date));

    // Build daily balance curve
    const byDate = new Map<string, { inflow: number; outflow: number }>();
    let totalProjectedInflowMinor = 0;
    let totalProjectedOutflowMinor = 0;
    let expectedSalaryInflowMinor = 0;
    let scheduledBillsOutflowMinor = 0;
    let gameyaNetFlowMinor = 0;
    let installmentOutflowMinor = 0;

    for (const it of items) {
      const slot = byDate.get(it.date) ?? { inflow: 0, outflow: 0 };
      if (it.direction === 'INFLOW') {
        slot.inflow += it.amountMinor;
        totalProjectedInflowMinor += it.amountMinor;
        if (it.source === 'PAYROLL') expectedSalaryInflowMinor += it.amountMinor;
        if (it.source === 'GAMEYA_PAYOUT') gameyaNetFlowMinor += it.amountMinor;
      } else {
        slot.outflow += it.amountMinor;
        totalProjectedOutflowMinor += it.amountMinor;
        if (it.source === 'SCHEDULE') scheduledBillsOutflowMinor += it.amountMinor;
        if (it.source === 'GAMEYA_INSTALLMENT') gameyaNetFlowMinor -= it.amountMinor;
        if (it.source === 'INSTALLMENT_PLAN') installmentOutflowMinor += it.amountMinor;
      }
      byDate.set(it.date, slot);
    }

    const dailyTimeline: ProjectedDayPoint[] = [];
    let running = startingLiquidMinor;
    let minimumProjectedLiquidMinor = startingLiquidMinor;
    let minimumProjectedDate = params.startDate;

    for (let offset = 0; offset <= horizonDays; offset += 1) {
      const date = addDaysToLocalDate(params.startDate, offset);
      const slot = byDate.get(date) ?? { inflow: 0, outflow: 0 };
      running = running + slot.inflow - slot.outflow;
      if (running < minimumProjectedLiquidMinor) {
        minimumProjectedLiquidMinor = running;
        minimumProjectedDate = date;
      }
      dailyTimeline.push({
        date,
        inflowMinor: slot.inflow,
        outflowMinor: slot.outflow,
        projectedLiquidMinor: running,
      });
    }

    return {
      bookCurrency: balances.bookCurrency,
      startDate: params.startDate,
      endDate,
      scenarioId: scenario?.id ?? null,
      startingLiquidMinor,
      endingProjectedLiquidMinor: running,
      minimumProjectedLiquidMinor,
      minimumProjectedDate,
      totalProjectedInflowMinor,
      totalProjectedOutflowMinor,
      expectedSalaryInflowMinor,
      scheduledBillsOutflowMinor,
      gameyaNetFlowMinor,
      installmentOutflowMinor,
      items,
      dailyTimeline,
    };
  }
}
