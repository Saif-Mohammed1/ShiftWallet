import { DomainError } from '../errors';

/**
 * Pure Calendar / Shift Time Domain (Master Spec 4.1 — W04, W07, W08, T23, T24, T25).
 *
 * Guarantees:
 * - Zero dependency on UI, React Native, or SQLite.
 * - Uses IANA time zones (default `Africa/Cairo`) via `Intl.DateTimeFormat`.
 * - Computes exact durations from UTC instants (never naive `endHour - startHour`).
 * - Detects both DST fall-back ambiguity (repeated local hour) and spring-forward gaps
 *   (non-existent local hour) and throws typed `DST_AMBIGUOUS_LOCAL_TIME` /
 *   `DST_NONEXISTENT_LOCAL_TIME` unless caller passes explicit disambiguation (`EARLIER`/`LATER`).
 * - Rejects breaks outside shift bounds or overlapping breaks (T24).
 */

export type DstDisambiguation = 'REJECT' | 'EARLIER' | 'LATER';

export interface LocalWallParts {
  readonly year: number;
  readonly month: number; // 1..12
  readonly day: number; // 1..31
  readonly hour: number; // 0..23
  readonly minute: number; // 0..59
}

export interface ShiftBreakInterval {
  readonly startUtc: string;
  readonly endUtc: string;
  readonly isPaid: boolean;
}

export interface TimeIntervalUtc {
  readonly id?: string;
  readonly jobId?: string;
  readonly startUtc: string;
  readonly endUtc: string;
}

const LOCAL_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseLocalDate(localDate: string): { year: number; month: number; day: number } {
  const match = LOCAL_DATE_RE.exec(localDate);
  if (!match) {
    throw new DomainError('INVALID_INPUT', `Invalid local date "${localDate}", expected YYYY-MM-DD`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    throw new DomainError('INVALID_INPUT', `Calendar date "${localDate}" does not exist`);
  }
  return { year, month, day };
}

export function formatLocalDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function addDaysToLocalDate(localDate: string, deltaDays: number): string {
  if (!Number.isInteger(deltaDays)) {
    throw new DomainError('INVALID_INPUT', `deltaDays must be an integer, got ${deltaDays}`);
  }
  const { year, month, day } = parseLocalDate(localDate);
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatLocalDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function diffDaysLocalDate(startDate: string, endDate: string): number {
  const a = parseLocalDate(startDate);
  const b = parseLocalDate(endDate);
  const msA = Date.UTC(a.year, a.month - 1, a.day);
  const msB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((msB - msA) / 86_400_000);
}

/** Returns 0 = Sunday .. 6 = Saturday for a YYYY-MM-DD local date. */
export function dayOfWeekLocalDate(localDate: string): number {
  const { year, month, day } = parseLocalDate(localDate);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getZoneFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    try {
      fmt = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      });
    } catch {
      throw new DomainError('INVALID_INPUT', `Unsupported IANA timezone: "${timeZone}"`);
    }
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

export function getWallPartsInZone(epochMs: number, timeZone: string): LocalWallParts {
  const fmt = getZoneFormatter(timeZone);
  const parts = fmt.formatToParts(new Date(epochMs));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  for (const p of parts) {
    if (p.type === 'year') year = Number(p.value);
    else if (p.type === 'month') month = Number(p.value);
    else if (p.type === 'day') day = Number(p.value);
    else if (p.type === 'hour') hour = Number(p.value) % 24;
    else if (p.type === 'minute') minute = Number(p.value);
  }
  return { year, month, day, hour, minute };
}

function sameWallParts(a: LocalWallParts, b: LocalWallParts): boolean {
  return (
    a.year === b.year &&
    a.month === b.month &&
    a.day === b.day &&
    a.hour === b.hour &&
    a.minute === b.minute
  );
}

/**
 * Finds ALL UTC instants (0, 1, or 2) whose local wall clock in `timeZone` equals
 * `(localDate, localMinute)`.
 * - 1 match: normal unambiguous local time
 * - 2 matches: DST fall-back repeated hour (e.g. Africa/Cairo or America/New_York fall-back)
 * - 0 matches: DST spring-forward non-existent gap hour
 */
export function findInstantsForLocalTime(
  localDate: string,
  localMinute: number,
  timeZone: string,
): readonly number[] {
  if (!Number.isInteger(localMinute) || localMinute < 0 || localMinute > 1439) {
    throw new DomainError(
      'INVALID_INPUT',
      `localMinute must be integer in 0..1439, got ${localMinute}`,
    );
  }
  const { year, month, day } = parseLocalDate(localDate);
  const hour = Math.floor(localMinute / 60);
  const minute = localMinute % 60;
  const target: LocalWallParts = { year, month, day, hour, minute };

  // Naive UTC timestamp as reference center; IANA offsets fall within [-12h, +14h]
  const naiveUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const matches: number[] = [];

  // Scan candidate offsets in 15-minute increments across [-14h, +14h] (handles half-hour/45m zones too).
  for (let offsetMin = -14 * 60; offsetMin <= 14 * 60; offsetMin += 15) {
    const candidateMs = naiveUtcMs - offsetMin * 60_000;
    if (sameWallParts(getWallPartsInZone(candidateMs, timeZone), target)) {
      matches.push(candidateMs);
    }
  }

  // Sort chronologically (earlier instant first) and deduplicate.
  matches.sort((a, b) => a - b);
  return matches;
}

/**
 * Resolves a local wall time in an IANA time zone into a UTC ISO string.
 * By default (`disambiguation = 'REJECT'`), DST fall-back ambiguity throws
 * `DST_AMBIGUOUS_LOCAL_TIME` and DST spring-forward gap throws `DST_NONEXISTENT_LOCAL_TIME`
 * so the caller/UI explicitly chooses the intended offset (Master Spec 4.1 / T25).
 */
export function resolveLocalDateTimeInZone(
  localDate: string,
  localMinute: number,
  timeZone: string,
  disambiguation: DstDisambiguation = 'REJECT',
): string {
  const instants = findInstantsForLocalTime(localDate, localMinute, timeZone);

  if (instants.length === 1) {
    return new Date(instants[0]!).toISOString();
  }

  if (instants.length > 1) {
    if (disambiguation === 'EARLIER') {
      return new Date(instants[0]!).toISOString();
    }
    if (disambiguation === 'LATER') {
      return new Date(instants[instants.length - 1]!).toISOString();
    }
    throw new DomainError(
      'DST_AMBIGUOUS_LOCAL_TIME',
      `Local time ${localDate} ${formatMinuteOfDay(localMinute)} occurs twice in ${timeZone} due to DST fall-back; explicit offset choice required`,
    );
  }

  // Gap (0 matches): spring-forward skipped local time
  if (disambiguation === 'REJECT') {
    throw new DomainError(
      'DST_NONEXISTENT_LOCAL_TIME',
      `Local time ${localDate} ${formatMinuteOfDay(localMinute)} does not exist in ${timeZone} due to DST spring-forward`,
    );
  }

  // When caller explicitly accepts resolution on a gap, step forward by 15m until first valid instant.
  const { year, month, day } = parseLocalDate(localDate);
  const hour = Math.floor(localMinute / 60);
  const minute = localMinute % 60;
  const naiveUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  // Find offset just before gap (2h earlier) and apply it to get the shifted instant.
  const beforeWall = getWallPartsInZone(naiveUtcMs - 2 * 3_600_000, timeZone);
  const beforeUtcMs = Date.UTC(
    beforeWall.year,
    beforeWall.month - 1,
    beforeWall.day,
    beforeWall.hour,
    beforeWall.minute,
  );
  const offsetBeforeMs = beforeUtcMs - (naiveUtcMs - 2 * 3_600_000);
  return new Date(naiveUtcMs - offsetBeforeMs).toISOString();
}

export function formatMinuteOfDay(minuteOfDay: number): string {
  const normalized = ((minuteOfDay % 1440) + 1440) % 1440;
  const hh = Math.floor(normalized / 60);
  const mm = normalized % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function parseTimeToMinuteOfDay(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) {
    throw new DomainError('INVALID_INPUT', `Invalid time "${hhmm}", expected HH:MM`);
  }
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    throw new DomainError('INVALID_INPUT', `Out-of-range time "${hhmm}"`);
  }
  return hh * 60 + mm;
}

/**
 * Builds UTC start/end instants from a local start date + local start/end minutes.
 * Automatically crosses midnight to `localDate + 1` when `endLocalMinute <= startLocalMinute`
 * (e.g. 15:00 -> 07:00 next day).
 */
export function resolveShiftInstants(params: {
  readonly localDate: string;
  readonly startLocalMin: number;
  readonly endLocalMin: number;
  readonly timeZone: string;
  readonly startDisambiguation?: DstDisambiguation;
  readonly endDisambiguation?: DstDisambiguation;
}): {
  readonly startUtc: string;
  readonly endUtc: string;
  readonly endLocalDate: string;
  readonly durationMin: number;
  readonly crossesMidnight: boolean;
} {
  const crossesMidnight = params.endLocalMin <= params.startLocalMin;
  const endLocalDate = crossesMidnight
    ? addDaysToLocalDate(params.localDate, 1)
    : params.localDate;

  const startUtc = resolveLocalDateTimeInZone(
    params.localDate,
    params.startLocalMin,
    params.timeZone,
    params.startDisambiguation ?? 'REJECT',
  );
  const endUtc = resolveLocalDateTimeInZone(
    endLocalDate,
    params.endLocalMin,
    params.timeZone,
    params.endDisambiguation ?? 'REJECT',
  );
  const durationMin = computeShiftDurationMinutes(startUtc, endUtc);
  return { startUtc, endUtc, endLocalDate, durationMin, crossesMidnight };
}

/**
 * Exact integer duration in minutes computed from UTC instants (T23, T25).
 * Throws `SHIFT_INVALID_TIME_RANGE` if `end <= start` or non-finite.
 */
export function computeShiftDurationMinutes(startUtc: string, endUtc: string): number {
  const startMs = Date.parse(startUtc);
  const endMs = Date.parse(endUtc);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw new DomainError(
      'SHIFT_INVALID_TIME_RANGE',
      `Shift end (${endUtc}) must be strictly after start (${startUtc})`,
    );
  }
  const diffMin = Math.round((endMs - startMs) / 60_000);
  if (diffMin <= 0) {
    throw new DomainError('SHIFT_INVALID_TIME_RANGE', 'Shift duration must be at least 1 minute');
  }
  return diffMin;
}

/**
 * Validates that every break lies strictly within `[shiftStartUtc, shiftEndUtc]`, has positive
 * duration, and does NOT overlap any other break (Master Spec 4.1 / T24).
 */
export function validateShiftBreaks(
  shiftStartUtc: string,
  shiftEndUtc: string,
  breaks: readonly ShiftBreakInterval[],
): {
  readonly unpaidBreakMin: number;
  readonly paidBreakMin: number;
  readonly totalBreakMin: number;
} {
  const shiftStartMs = Date.parse(shiftStartUtc);
  const shiftEndMs = Date.parse(shiftEndUtc);
  if (!Number.isFinite(shiftStartMs) || !Number.isFinite(shiftEndMs) || shiftEndMs <= shiftStartMs) {
    throw new DomainError('SHIFT_INVALID_TIME_RANGE', 'Invalid shift bounds for break validation');
  }

  const parsed = breaks.map((b) => {
    const startMs = Date.parse(b.startUtc);
    const endMs = Date.parse(b.endUtc);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      throw new DomainError('SHIFT_BREAK_OUT_OF_RANGE', 'Break end must be after break start');
    }
    if (startMs < shiftStartMs || endMs > shiftEndMs) {
      throw new DomainError(
        'SHIFT_BREAK_OUT_OF_RANGE',
        'Break must fall completely inside shift start/end bounds',
      );
    }
    return {
      startMs,
      endMs,
      durationMin: Math.round((endMs - startMs) / 60_000),
      isPaid: b.isPaid,
    };
  });

  parsed.sort((a, b) => a.startMs - b.startMs);
  let unpaidBreakMin = 0;
  let paidBreakMin = 0;

  for (let i = 0; i < parsed.length; i += 1) {
    const cur = parsed[i]!;
    if (i > 0 && cur.startMs < parsed[i - 1]!.endMs) {
      throw new DomainError('SHIFT_BREAK_OVERLAP', 'Overlapping shift breaks are not allowed');
    }
    if (cur.isPaid) paidBreakMin += cur.durationMin;
    else unpaidBreakMin += cur.durationMin;
  }

  const shiftDurationMin = Math.round((shiftEndMs - shiftStartMs) / 60_000);
  if (unpaidBreakMin + paidBreakMin > shiftDurationMin) {
    throw new DomainError(
      'SHIFT_BREAK_OUT_OF_RANGE',
      'Total break minutes cannot exceed shift duration',
    );
  }

  return {
    unpaidBreakMin,
    paidBreakMin,
    totalBreakMin: unpaidBreakMin + paidBreakMin,
  };
}

/**
 * Computes paid minutes for a shift (`elapsedMin - unpaidBreakMin`).
 * Paid breaks remain included in paid minutes; unpaid breaks are deducted (T23).
 */
export function computePaidMinutes(elapsedMin: number, unpaidBreakMin: number): number {
  if (!Number.isInteger(elapsedMin) || elapsedMin <= 0) {
    throw new DomainError('SHIFT_INVALID_TIME_RANGE', 'Elapsed minutes must be positive integer');
  }
  if (!Number.isInteger(unpaidBreakMin) || unpaidBreakMin < 0 || unpaidBreakMin >= elapsedMin) {
    throw new DomainError(
      'SHIFT_BREAK_OUT_OF_RANGE',
      `Unpaid break (${unpaidBreakMin}m) must be >= 0 and < shift duration (${elapsedMin}m)`,
    );
  }
  return elapsedMin - unpaidBreakMin;
}

/**
 * Finds all existing shifts whose UTC interval strictly overlaps `candidate`.
 */
export function detectShiftOverlaps<T extends TimeIntervalUtc>(
  candidate: TimeIntervalUtc,
  existing: readonly T[],
): readonly T[] {
  const cStart = Date.parse(candidate.startUtc);
  const cEnd = Date.parse(candidate.endUtc);
  return existing.filter((other) => {
    if (candidate.id && other.id && candidate.id === other.id) return false;
    const oStart = Date.parse(other.startUtc);
    const oEnd = Date.parse(other.endUtc);
    return cStart < oEnd && oStart < cEnd;
  });
}

/**
 * Computes deduplicated unique clock minutes across possibly overlapping intervals
 * (Master Spec 4.1: overlapping shifts across 2 jobs must NOT double-count unique wall time).
 */
export function computeUniqueWorkedMinutes(intervals: readonly TimeIntervalUtc[]): number {
  if (intervals.length === 0) return 0;
  const sorted = intervals
    .map((iv) => ({ start: Date.parse(iv.startUtc), end: Date.parse(iv.endUtc) }))
    .filter((iv) => Number.isFinite(iv.start) && Number.isFinite(iv.end) && iv.end > iv.start)
    .sort((a, b) => a.start - b.start);

  if (sorted.length === 0) return 0;
  let totalMs = 0;
  let curStart = sorted[0]!.start;
  let curEnd = sorted[0]!.end;

  for (let i = 1; i < sorted.length; i += 1) {
    const next = sorted[i]!;
    if (next.start <= curEnd) {
      if (next.end > curEnd) curEnd = next.end;
    } else {
      totalMs += curEnd - curStart;
      curStart = next.start;
      curEnd = next.end;
    }
  }
  totalMs += curEnd - curStart;
  return Math.round(totalMs / 60_000);
}

/**
 * Computes how many minutes of `[startUtc, endUtc]` fall inside a local night window
 * (e.g. `22:00` to `06:00`, i.e., `nightStartMin = 1320`, `nightEndMin = 360`) in `timeZone`.
 * Iterates minute-exact in 1-minute steps (bounded <= 1440m) so DST shifts are exact.
 */
export function computeNightOverlapMinutes(
  startUtc: string,
  endUtc: string,
  timeZone: string,
  nightStartMin: number,
  nightEndMin: number,
): number {
  const startMs = Date.parse(startUtc);
  const endMs = Date.parse(endUtc);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 0;
  if (nightStartMin === nightEndMin) return 0;

  const totalMin = Math.round((endMs - startMs) / 60_000);
  let nightMin = 0;
  for (let i = 0; i < totalMin; i += 1) {
    const wall = getWallPartsInZone(startMs + i * 60_000, timeZone);
    const m = wall.hour * 60 + wall.minute;
    const inNight =
      nightStartMin > nightEndMin
        ? m >= nightStartMin || m < nightEndMin
        : m >= nightStartMin && m < nightEndMin;
    if (inNight) nightMin += 1;
  }
  return nightMin;
}

export interface ShiftBreakSummary {
  readonly totalDurationMin: number;
  readonly breakMin: number;
  readonly breakIsPaid: boolean;
  readonly unpaidBreakMin: number;
  readonly paidBreakMin: number;
  /** Actual working minutes = total shift duration minus ALL breaks (paid + unpaid). */
  readonly actualWorkMin: number;
  /** Paid minutes = total shift duration minus UNPAID breaks only (paid break stays paid). */
  readonly paidMin: number;
  readonly crossesMidnight: boolean;
  readonly endLocalDate: string | null;
  readonly isBreakValid: boolean;
}

/**
 * Pure 4-metric shift & break calculator (v0.4.3):
 * - Break is ALWAYS included inside total shift duration (never added on top).
 * - Rejects breaks that equal or exceed total shift duration (`isBreakValid = false`).
 * - Example: 07:00 -> 19:00 (12h total), 60m break:
 *   - Paid break:   total=12h, break=1h, actualWork=11h, paid=12h
 *   - Unpaid break: total=12h, break=1h, actualWork=11h, paid=11h
 */
export function computeShiftBreakSummary(params: {
  readonly startLocalMin: number;
  readonly endLocalMin: number;
  readonly breakMin: number;
  readonly breakIsPaid: boolean;
  readonly localDate?: string | null;
}): ShiftBreakSummary {
  const crossesMidnight = params.endLocalMin <= params.startLocalMin;
  const totalDurationMin = crossesMidnight
    ? 1440 - params.startLocalMin + params.endLocalMin
    : params.endLocalMin - params.startLocalMin;
  const safeBreak = Number.isFinite(params.breakMin) ? Math.floor(params.breakMin) : 0;
  const isBreakValid = safeBreak >= 0 && safeBreak < totalDurationMin;
  const clampedBreak = Math.max(0, Math.min(safeBreak, totalDurationMin));
  const unpaidBreakMin = params.breakIsPaid ? 0 : clampedBreak;
  const paidBreakMin = params.breakIsPaid ? clampedBreak : 0;
  const actualWorkMin = Math.max(0, totalDurationMin - clampedBreak);
  const paidMin = Math.max(0, totalDurationMin - unpaidBreakMin);
  const endLocalDate =
    params.localDate && LOCAL_DATE_RE.test(params.localDate)
      ? crossesMidnight
        ? addDaysToLocalDate(params.localDate, 1)
        : params.localDate
      : null;

  return {
    totalDurationMin,
    breakMin: clampedBreak,
    breakIsPaid: params.breakIsPaid,
    unpaidBreakMin,
    paidBreakMin,
    actualWorkMin,
    paidMin,
    crossesMidnight,
    endLocalDate,
    isBreakValid,
  };
}

