/**
 * Deterministic Arabic & English date/time & local calendar helpers (Lesson 6 / B-203 / UX-01 / U06).
 *
 * - Never prints raw ISO/UTC timestamps to the user.
 * - Uses Western digits (0-9) so numbers and dates never scramble in RTL text.
 * - NEVER wraps an entire Arabic date phrase in an LTR isolate (`\u2066...\u2069`).
 * - Always resolves "today" in the device's LOCAL timezone (never raw UTC).
 */

const ARABIC_MONTHS: readonly string[] = Object.freeze([
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
]);

const ENGLISH_MONTHS: readonly string[] = Object.freeze([
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]);

const ENGLISH_MONTHS_FULL: readonly string[] = Object.freeze([
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]);

const ARABIC_WEEKDAYS_FULL: readonly string[] = Object.freeze([
  'الأحد',
  'الإثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
  'السبت',
]);

const ARABIC_WEEKDAYS_SHORT: readonly string[] = Object.freeze([
  'أحد',
  'إثن',
  'ثلا',
  'أرب',
  'خمي',
  'جمع',
  'سبت',
]);

const ENGLISH_WEEKDAYS_FULL: readonly string[] = Object.freeze([
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
]);

const ENGLISH_WEEKDAYS_SHORT: readonly string[] = Object.freeze([
  'Sun',
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
]);

export type AppLocale = 'ar' | 'en';
/** 6 = Saturday (Egypt default), 0 = Sunday, 1 = Monday. */
export type WeekStartDay = 6 | 0 | 1;

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/**
 * Returns today's calendar date (`YYYY-MM-DD`) in the device's LOCAL timezone (never UTC).
 */
export function getTodayLocalDate(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Returns `0=Sun .. 6=Sat` for a `YYYY-MM-DD` local date. */
export function getDayOfWeek(year: number, month: number, day: number): number {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function monthBounds(year: number, month: number): {
  readonly startDate: string;
  readonly endDate: string;
  readonly daysCount: number;
} {
  const daysCount = getDaysInMonth(year, month);
  const ym = `${year}-${pad2(month)}`;
  return {
    startDate: `${ym}-01`,
    endDate: `${ym}-${pad2(daysCount)}`,
    daysCount,
  };
}

export function shiftYearMonth(
  year: number,
  month: number,
  deltaMonths: number,
): { readonly year: number; readonly month: number } {
  const zeroBased = year * 12 + (month - 1) + deltaMonths;
  const nextYear = Math.floor(zeroBased / 12);
  const nextMonth = (((zeroBased % 12) + 12) % 12) + 1;
  return { year: nextYear, month: nextMonth };
}

export function formatMonthYearLabel(
  year: number,
  month: number,
  locale: AppLocale = 'ar',
): string {
  const idx = Math.max(0, Math.min(11, month - 1));
  if (locale === 'ar') {
    return `${ARABIC_MONTHS[idx]} ${year}`;
  }
  return `${ENGLISH_MONTHS_FULL[idx]} ${year}`;
}

/**
 * Returns the 7 ordered weekday column headers & day indices starting from `weekStartsOn`.
 */
export function getOrderedWeekdays(
  weekStartsOn: WeekStartDay,
  locale: AppLocale = 'ar',
): readonly { readonly dayIndex: number; readonly shortLabel: string; readonly fullLabel: string }[] {
  const shortArr = locale === 'ar' ? ARABIC_WEEKDAYS_SHORT : ENGLISH_WEEKDAYS_SHORT;
  const fullArr = locale === 'ar' ? ARABIC_WEEKDAYS_FULL : ENGLISH_WEEKDAYS_FULL;
  const result: { readonly dayIndex: number; readonly shortLabel: string; readonly fullLabel: string }[] = [];
  for (let i = 0; i < 7; i += 1) {
    const dayIndex = (weekStartsOn + i) % 7;
    result.push({
      dayIndex,
      shortLabel: shortArr[dayIndex] ?? '',
      fullLabel: fullArr[dayIndex] ?? '',
    });
  }
  return result;
}

/**
 * Computes the exact number of leading empty calendar cells (0..6) before day 1 of `(year, month)`
 * for a given `weekStartsOn` (e.g. Dec 1, 2026 = Tuesday (2): offset = 3 when Sat start, 2 when Sun, 1 when Mon).
 */
export function leadingBlankCellsForMonth(
  year: number,
  month: number,
  weekStartsOn: WeekStartDay,
): number {
  const firstDow = getDayOfWeek(year, month, 1);
  return (firstDow - weekStartsOn + 7) % 7;
}

/**
 * Formats a `YYYY-MM-DD` local date with weekday name for daily transaction group headers.
 */
export function formatDayGroupHeader(
  localDate: string,
  locale: AppLocale = 'ar',
): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDate.trim());
  if (!match) return localDate;
  const year = Number.parseInt(match[1] ?? '', 10);
  const month = Number.parseInt(match[2] ?? '', 10);
  const day = Number.parseInt(match[3] ?? '', 10);
  const dow = getDayOfWeek(year, month, day);
  if (locale === 'ar') {
    return `${ARABIC_WEEKDAYS_FULL[dow]}، ${day} ${ARABIC_MONTHS[month - 1]} ${year}`;
  }
  return `${ENGLISH_WEEKDAYS_FULL[dow]}, ${day} ${ENGLISH_MONTHS[month - 1]} ${year}`;
}

/**
 * Formats an ISO timestamp into a localized human-readable date & 24h time
 * in the device's local timezone (or returns null for invalid inputs).
 */
export function formatDisplayDateTime(
  iso: string | null | undefined,
  locale: AppLocale = 'ar',
): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;

  const day = date.getDate();
  const year = date.getFullYear();
  const hh = pad2(date.getHours());
  const mm = pad2(date.getMinutes());

  if (locale === 'ar') {
    const month = ARABIC_MONTHS[date.getMonth()] ?? '';
    return `${day} ${month} ${year}، ${hh}:${mm}`;
  }
  const month = ENGLISH_MONTHS[date.getMonth()] ?? '';
  return `${day} ${month} ${year}, ${hh}:${mm}`;
}

/**
 * Formats a `YYYY-MM-DD` local calendar date without timezone drift.
 */
export function formatLocalDate(
  localDate: string | null | undefined,
  locale: AppLocale = 'ar',
): string | null {
  if (!localDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDate.trim());
  if (!match) return null;
  const year = Number.parseInt(match[1] ?? '', 10);
  const monthIdx = Number.parseInt(match[2] ?? '', 10) - 1;
  const day = Number.parseInt(match[3] ?? '', 10);
  if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return null;

  if (locale === 'ar') {
    return `${day} ${ARABIC_MONTHS[monthIdx] ?? ''} ${year}`;
  }
  return `${day} ${ENGLISH_MONTHS[monthIdx] ?? ''} ${year}`;
}
