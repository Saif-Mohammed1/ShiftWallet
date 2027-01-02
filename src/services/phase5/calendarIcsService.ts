import type { Clock } from '../../core/domain/clock';
import { DomainError } from '../../core/domain/errors';
import type { IdGenerator } from '../../core/domain/ids';
import {
  addDaysToLocalDate,
  formatMinuteOfDay,
  getWallPartsInZone,
  parseTimeToMinuteOfDay,
} from '../../core/domain/work/shiftTime';
import type { SqlDriver } from '../../core/ports/storage';
import type { AppLocale } from '../../i18n/formatDate';
import type { WorkCoreService } from '../work/workCoreService';

export interface IcsExportResult {
  readonly icsText: string;
  readonly eventCount: number;
  readonly fileName: string;
  readonly exportedAtUtc: string;
}

export interface IcsImportResult {
  readonly importedCount: number;
  readonly skippedDuplicateCount: number;
  /** Events skipped because they overlap an existing shift (B-034: no silent overlap). */
  readonly skippedOverlapCount: number;
  readonly invalidCount: number;
  readonly createdShiftIds: readonly string[];
}

export interface PrivacySafeShareSchedule {
  readonly plainText: string;
  readonly htmlCard: string;
  readonly dayCount: number;
  readonly shiftCount: number;
  readonly leaveCount: number;
}

function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function unescapeIcsText(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

function formatUtcStamp(isoUtc: string): string {
  const m = isoUtc.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/);
  if (!m) return '20260101T000000Z';
  return `${m[1]}${m[2]}${m[3]}T${m[4]}${m[5]}${m[6]}Z`;
}

function formatLocalIcsDateTime(localDate: string, minutesFromMidnight: number): string {
  const hhmm = formatMinuteOfDay(((minutesFromMidnight % 1440) + 1440) % 1440);
  const [hh, mm] = hhmm.split(':');
  return `${localDate.replace(/-/g, '')}T${hh}${mm}00`;
}

function extractLocalStartMinute(plannedStartUtc: string, timezone: string): number {
  const ms = Date.parse(plannedStartUtc);
  if (Number.isFinite(ms)) {
    try {
      const parts = getWallPartsInZone(ms, timezone);
      return parts.hour * 60 + parts.minute;
    } catch {
      // Fallback to UTC clock part
    }
  }
  const hhmm = plannedStartUtc.slice(11, 16);
  return /^\d{2}:\d{2}$/.test(hhmm) ? parseTimeToMinuteOfDay(hhmm) : 420;
}

function parseIcsDateTime(rawValue: string): { readonly localDate: string; readonly hhmm: string } | null {
  const cleaned = rawValue.trim();
  const m = cleaned.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!m) return null;
  return {
    localDate: `${m[1]}-${m[2]}-${m[3]}`,
    hhmm: `${m[4]}:${m[5]}`,
  };
}

function unfoldIcsLines(icsText: string): string[] {
  const rawLines = icsText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const unfolded: string[] = [];
  for (const line of rawLines) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += line.slice(1);
    } else {
      unfolded.push(line);
    }
  }
  return unfolded;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Phase 5 Calendar Interoperability (`.ics`, T41) & Privacy-Filtered Schedule Sharing (T43).
 *
 * Security & privacy invariants:
 * - T41: Re-importing the same `.ics` file deduplicates deterministically via `ics_sync_links.ics_uid`.
 * - T43: NEITHER `.ics` exports NOR shareable schedule cards EVER include wage rates, salaries,
 *   overtime payouts, allowances, deductions, or personal account balances.
 */
export class CalendarIcsService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly workCore: WorkCoreService,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async exportShiftsToIcs(params: {
    readonly bookId: string;
    readonly jobId?: string;
    readonly startDate: string;
    readonly endDate: string;
  }): Promise<IcsExportResult> {
    const shifts = await this.workCore.listShiftsInRange({
      bookId: params.bookId,
      startDate: params.startDate,
      endDate: params.endDate,
      jobId: params.jobId,
    });
    const jobs = await this.workCore.listJobs(params.bookId, true);
    const jobMap = new Map(jobs.map((j) => [j.id, j]));

    const now = this.clock.nowIso();
    const dtStamp = formatUtcStamp(now);
    const lines: string[] = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//ShiftWallet//Shift Schedule 0.5//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
    ];

    let eventCount = 0;
    for (const sh of shifts) {
      if (sh.status === 'CANCELLED') continue;
      const job = jobMap.get(sh.jobId);
      const tz = sh.timezone || job?.timezone || 'Africa/Cairo';

      const link = await this.driver.get<{ ics_uid: string }>(
        'SELECT ics_uid FROM ics_sync_links WHERE book_id = ? AND shift_id = ?',
        [params.bookId, sh.id],
      );
      const uid = link?.ics_uid ?? `sw-shift-${sh.id}@shiftwallet.local`;
      if (!link) {
        await this.driver.run(
          `INSERT OR IGNORE INTO ics_sync_links (id, book_id, shift_id, ics_uid, last_etag, updated_at_utc)
           VALUES (?, ?, ?, ?, NULL, ?)`,
          [this.ids.next('ics'), params.bookId, sh.id, uid, now],
        );
      }

      const startMin = extractLocalStartMinute(sh.plannedStartUtc, tz);
      const totalEndMin = startMin + sh.plannedDurationMin;
      const endDate =
        totalEndMin >= 1440
          ? addDaysToLocalDate(sh.localDate, Math.floor(totalEndMin / 1440))
          : sh.localDate;

      const summary = job ? `${job.titleEn} Shift` : 'Work Shift';
      const breakTotal = sh.plannedUnpaidBreakMin + sh.plannedPaidBreakMin;
      // STRICT T43: ZERO wage/salary/currency fields in DESCRIPTION
      const descParts = [
        `Status: ${sh.status}`,
        `Duration: ${(sh.plannedDurationMin / 60).toFixed(1)}h`,
        breakTotal > 0 ? `Break: ${breakTotal}m` : null,
      ].filter((x): x is string => x !== null);

      lines.push('BEGIN:VEVENT');
      lines.push(`UID:${uid}`);
      lines.push(`DTSTAMP:${dtStamp}`);
      lines.push(`DTSTART;TZID=${tz}:${formatLocalIcsDateTime(sh.localDate, startMin)}`);
      lines.push(`DTEND;TZID=${tz}:${formatLocalIcsDateTime(endDate, totalEndMin % 1440)}`);
      lines.push(`SUMMARY:${escapeIcsText(summary)}`);
      lines.push(`DESCRIPTION:${escapeIcsText(descParts.join(' | '))}`);
      lines.push('END:VEVENT');
      eventCount += 1;
    }

    lines.push('END:VCALENDAR');
    return {
      icsText: `${lines.join('\r\n')}\r\n`,
      eventCount,
      fileName: `shiftwallet_shifts_${params.startDate}_${params.endDate}.ics`,
      exportedAtUtc: now,
    };
  }

  /**
   * Idempotent `.ics` shift importer (T41):
   * - Creates a shift for every new `VEVENT` `UID`.
   * - Skips any `UID` already recorded in `ics_sync_links` (zero duplicates on re-import!).
   */
  async importShiftsFromIcs(params: {
    readonly bookId: string;
    readonly jobId: string;
    readonly icsText: string;
  }): Promise<IcsImportResult> {
    if (!params.icsText.includes('BEGIN:VCALENDAR')) {
      throw new DomainError('ICS_INVALID_FORMAT', 'Input is not a valid VCALENDAR (.ics) file');
    }

    const lines = unfoldIcsLines(params.icsText);
    const events: {
      uid?: string;
      dtStart?: string;
      dtEnd?: string;
      summary?: string;
    }[] = [];

    let current: { uid?: string; dtStart?: string; dtEnd?: string; summary?: string } | null = null;
    for (const line of lines) {
      if (line === 'BEGIN:VEVENT') {
        current = {};
      } else if (line === 'END:VEVENT') {
        if (current) events.push(current);
        current = null;
      } else if (current) {
        const colon = line.indexOf(':');
        if (colon === -1) continue;
        const propPart = line.slice(0, colon).toUpperCase();
        const propName = propPart.split(';')[0]!;
        const value = line.slice(colon + 1).trim();
        if (propName === 'UID') current.uid = value;
        else if (propName === 'DTSTART') current.dtStart = value;
        else if (propName === 'DTEND') current.dtEnd = value;
        else if (propName === 'SUMMARY') current.summary = unescapeIcsText(value);
      }
    }

    let importedCount = 0;
    let skippedDuplicateCount = 0;
    let skippedOverlapCount = 0;
    let invalidCount = 0;
    const createdShiftIds: string[] = [];
    const now = this.clock.nowIso();

    for (const ev of events) {
      if (!ev.uid || !ev.dtStart || !ev.dtEnd) {
        invalidCount += 1;
        continue;
      }
      const existingLink = await this.driver.get<{ id: string }>(
        'SELECT id FROM ics_sync_links WHERE book_id = ? AND ics_uid = ?',
        [params.bookId, ev.uid],
      );
      if (existingLink) {
        skippedDuplicateCount += 1;
        continue;
      }

      const start = parseIcsDateTime(ev.dtStart);
      const end = parseIcsDateTime(ev.dtEnd);
      if (!start || !end) {
        invalidCount += 1;
        continue;
      }

      try {
        const created = await this.workCore.createShift({
          bookId: params.bookId,
          jobId: params.jobId,
          localDate: start.localDate,
          startLocalMin: parseTimeToMinuteOfDay(start.hhmm),
          endLocalMin: parseTimeToMinuteOfDay(end.hhmm),
          plannedUnpaidBreakMin: 0,
          plannedPaidBreakMin: 0,
          // B-034: imported events must not silently overlap existing shifts.
          allowOverlap: false,
          note: ev.summary ? `[ICS] ${ev.summary}` : '[ICS] Imported shift',
        });
        await this.driver.run(
          `INSERT INTO ics_sync_links (id, book_id, shift_id, ics_uid, last_etag, updated_at_utc)
           VALUES (?, ?, ?, ?, NULL, ?)`,
          [this.ids.next('ics'), params.bookId, created.id, ev.uid, now],
        );
        createdShiftIds.push(created.id);
        importedCount += 1;
      } catch (err) {
        if (err instanceof DomainError && err.code === 'SHIFT_OVERLAP_UNACKNOWLEDGED') {
          skippedOverlapCount += 1;
        } else {
          invalidCount += 1;
        }
      }
    }

    return {
      importedCount,
      skippedDuplicateCount,
      skippedOverlapCount,
      invalidCount,
      createdShiftIds,
    };
  }

  /**
   * Privacy-Filtered Shareable Schedule Card (T43):
   * Emits ONLY dates, job display name, shift start/end times, and leave/off status.
   * Strips 100% of wage rates, salaries, overtime payouts, deductions, and financial balances.
   */
  async buildPrivacySafeShareSchedule(params: {
    readonly bookId: string;
    readonly jobId: string;
    readonly year: number;
    readonly month: number;
    readonly locale?: AppLocale;
  }): Promise<PrivacySafeShareSchedule> {
    const locale = params.locale ?? 'ar';
    const job = await this.workCore.getJobOrThrow(params.jobId);
    const cells = await this.workCore.getMonthlyCalendar({
      bookId: params.bookId,
      year: params.year,
      month: params.month,
      jobId: params.jobId,
    });
    const leaveTypes = await this.workCore.listLeaveTypes(params.jobId);
    const leaveTypeMap = new Map(leaveTypes.map((lt) => [lt.id, lt]));

    const monthLabel = `${params.year}-${String(params.month).padStart(2, '0')}`;
    const jobName = locale === 'ar' ? job.titleAr : job.titleEn;
    const header =
      locale === 'ar'
        ? `جدول ورديات ${jobName} — ${monthLabel}`
        : `${jobName} Shift Schedule — ${monthLabel}`;

    const textLines: string[] = [header, '--------------------------------'];
    const htmlRows: string[] = [];
    let shiftCount = 0;
    let leaveCount = 0;

    for (const cell of cells) {
      const activeShifts = cell.shifts.filter((s) => s.status !== 'CANCELLED');
      const activeLeaves = cell.leaves.filter((l) => l.status !== 'CANCELLED');
      if (activeShifts.length === 0 && activeLeaves.length === 0) continue;

      const entries: string[] = [];
      for (const sh of activeShifts) {
        const startMin = extractLocalStartMinute(sh.plannedStartUtc, sh.timezone || job.timezone);
        const startHHMM = formatMinuteOfDay(startMin);
        const endHHMM = formatMinuteOfDay((startMin + sh.plannedDurationMin) % 1440);
        const overnight = startMin + sh.plannedDurationMin >= 1440;
        const label =
          locale === 'ar'
            ? `وردية ${startHHMM} - ${endHHMM}${overnight ? ' (+1)' : ''}`
            : `Shift ${startHHMM} - ${endHHMM}${overnight ? ' (+1)' : ''}`;
        entries.push(label);
        shiftCount += 1;
      }
      for (const lv of activeLeaves) {
        const lt = leaveTypeMap.get(lv.leaveTypeId);
        // Privacy-safe: omit paid/unpaid deduction language if user only shares schedule availability
        const label =
          locale === 'ar'
            ? lt?.code === 'SICK'
              ? 'إجازة مرضية'
              : lt?.isPaid === false
                ? 'غياب'
                : 'إجازة / راحة'
            : lt?.code === 'SICK'
              ? 'Sick Leave'
              : lt?.isPaid === false
                ? 'Absence'
                : 'Day Off / Leave';
        entries.push(label);
        leaveCount += 1;
      }

      const lineBody = entries.join(' • ');
      textLines.push(`${cell.localDate}: ${lineBody}`);
      htmlRows.push(
        `<tr><td dir="ltr">${escapeHtml(cell.localDate)}</td><td>${escapeHtml(lineBody)}</td></tr>`,
      );
    }

    if (shiftCount === 0 && leaveCount === 0) {
      textLines.push(
        locale === 'ar' ? 'لا توجد ورديات أو إجازات مجدولة في هذا الشهر.' : 'No shifts or leaves scheduled this month.',
      );
    }

    const dir = locale === 'ar' ? 'rtl' : 'ltr';
    const htmlCard = `<!DOCTYPE html>
<html lang="${locale}" dir="${dir}">
<head><meta charset="utf-8" /><title>${escapeHtml(header)}</title>
<style>
  body { font-family: system-ui, sans-serif; padding: 20px; max-width: 640px; margin: auto; color: #111827; }
  h1 { color: #6D28D9; font-size: 18px; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; }
  th, td { border: 1px solid #E5E7EB; padding: 8px; text-align: start; font-size: 13px; }
  th { background: #F5F3FF; }
  .footer { margin-top: 14px; font-size: 11px; color: #6B7280; }
</style></head>
<body>
  <h1>${escapeHtml(header)}</h1>
  <table><thead><tr><th>${locale === 'ar' ? 'التاريخ' : 'Date'}</th><th>${locale === 'ar' ? 'الجدول' : 'Schedule'}</th></tr></thead><tbody>${htmlRows.join('')}</tbody></table>
  <div class="footer">${locale === 'ar' ? 'جدول مشاركة آمن للخصوصية (بدون أي بيانات أجر أو راتب).' : 'Privacy-filtered schedule (no wage or financial data included).'}</div>
</body></html>`;

    return {
      plainText: textLines.join('\n'),
      htmlCard,
      dayCount: cells.length,
      shiftCount,
      leaveCount,
    };
  }
}
