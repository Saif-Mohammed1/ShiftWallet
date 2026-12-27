/**
 * Deterministic Arabic & English date/time formatting (Engineering Lesson 6 / B-203).
 *
 * - Never prints raw ISO/UTC timestamps to the user.
 * - Uses Western digits (0-9) so numbers and dates never scramble in RTL text.
 * - NEVER wraps an entire Arabic date phrase in an LTR isolate (`\u2066...\u2069`).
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

export type AppLocale = 'ar' | 'en';

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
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
