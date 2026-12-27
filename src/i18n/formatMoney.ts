import { formatMinorToMajorString, type MinorUnits } from '../domain/money/money';
import type { AppLocale } from './formatDate';

/**
 * Formats integer minor units with thousands separators, Western digits,
 * explicit minus sign (never reversed ambiguously), and currency code.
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
  // Isolate only the signed numeric token so minus sign never jumps to the right in RTL.
  const isolatedNumeric = locale === 'ar' ? `\u2066${signed}\u2069` : signed;
  return `${isolatedNumeric} ${currencyCode}`;
}
