import { formatMinorToMajorString, type MinorUnits } from '../domain/money/money';
import type { AppLocale } from './formatDate';

/**
 * Formats integer minor units with thousands separators, Western digits,
 * explicit minus sign (never reversed ambiguously), and BiDi-safe currency pairing (UX-02).
 *
 * Isolates the entire `<signed> <currencyCode>` token inside `\u2066...\u2069` in Arabic
 * so currency and number NEVER flip between `EGP 0.00` and `0.00 EGP` inside RTL sentences.
 */
export function formatMoneyDisplay(
  minor: MinorUnits,
  minorUnit: number,
  currencyCode: string,
  locale: AppLocale = 'ar',
): string {
  const canonical = formatMinorToMajorString(minor, minorUnit);
  const isNegative = canonical.startsWith('-');
  const unsigned = isNegative ? canonical.slice(1) : canonical;
  const [intPart = '0', fracPart] = unsigned.split('.');
  const groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const numeric = fracPart !== undefined ? `${groupedInt}.${fracPart}` : groupedInt;
  const signed = isNegative ? `-${numeric}` : numeric;
  const token = `${signed} ${currencyCode}`;
  return locale === 'ar' ? `\u2066${token}\u2069` : token;
}
