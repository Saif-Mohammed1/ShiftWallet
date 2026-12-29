import Decimal from 'decimal.js';

import { DomainError } from '../../core/domain/errors';

/**
 * Exact integer minor-unit arithmetic and rational/decimal FX conversion (ADR-002).
 *
 * All monetary amounts in ShiftWallet are stored and summed as safe integers in minor
 * units (e.g., EGP 1.00 = 100 piasters). Floating-point `number` arithmetic is never
 * used for currency math.
 */

export const MAX_SAFE_MINOR = Number.MAX_SAFE_INTEGER; // 9,007,199,254,740,991
export const MIN_SAFE_MINOR = -MAX_SAFE_MINOR;

export type MinorUnits = number;

export interface CurrencyDefinition {
  readonly code: string;
  readonly minorUnit: number;
  readonly symbol: string;
  readonly nameEn: string;
  readonly nameAr: string;
}

export const DEFAULT_CURRENCIES: readonly CurrencyDefinition[] = Object.freeze([
  // Egypt & MENA / Arab World
  { code: 'EGP', minorUnit: 2, symbol: 'EGP', nameEn: 'Egyptian Pound', nameAr: 'جنيه مصري' },
  { code: 'SAR', minorUnit: 2, symbol: 'SAR', nameEn: 'Saudi Riyal', nameAr: 'ريال سعودي' },
  { code: 'AED', minorUnit: 2, symbol: 'AED', nameEn: 'UAE Dirham', nameAr: 'درهم إماراتي' },
  { code: 'KWD', minorUnit: 3, symbol: 'KWD', nameEn: 'Kuwaiti Dinar', nameAr: 'دينار كويتي' },
  { code: 'QAR', minorUnit: 2, symbol: 'QAR', nameEn: 'Qatari Riyal', nameAr: 'ريال قطري' },
  { code: 'BHD', minorUnit: 3, symbol: 'BHD', nameEn: 'Bahraini Dinar', nameAr: 'دينار بحريني' },
  { code: 'OMR', minorUnit: 3, symbol: 'OMR', nameEn: 'Omani Rial', nameAr: 'ريال عماني' },
  { code: 'JOD', minorUnit: 3, symbol: 'JOD', nameEn: 'Jordanian Dinar', nameAr: 'دينار أردني' },
  { code: 'MAD', minorUnit: 2, symbol: 'MAD', nameEn: 'Moroccan Dirham', nameAr: 'درهم مغربي' },
  { code: 'TND', minorUnit: 3, symbol: 'TND', nameEn: 'Tunisian Dinar', nameAr: 'دينار تونسي' },
  { code: 'DZD', minorUnit: 2, symbol: 'DZD', nameEn: 'Algerian Dinar', nameAr: 'دينار جزائري' },
  { code: 'LYD', minorUnit: 3, symbol: 'LYD', nameEn: 'Libyan Dinar', nameAr: 'دينار ليبي' },
  { code: 'IQD', minorUnit: 0, symbol: 'IQD', nameEn: 'Iraqi Dinar', nameAr: 'دينار عراقي' },
  { code: 'LBP', minorUnit: 0, symbol: 'LBP', nameEn: 'Lebanese Pound', nameAr: 'ليرة لبنانية' },
  { code: 'SDG', minorUnit: 2, symbol: 'SDG', nameEn: 'Sudanese Pound', nameAr: 'جنيه سوداني' },
  { code: 'YER', minorUnit: 2, symbol: 'YER', nameEn: 'Yemeni Rial', nameAr: 'ريال يمني' },
  // Global Major & Reserve Currencies
  { code: 'USD', minorUnit: 2, symbol: '$', nameEn: 'US Dollar', nameAr: 'دولار أمريكي' },
  { code: 'EUR', minorUnit: 2, symbol: '€', nameEn: 'Euro', nameAr: 'يورو' },
  { code: 'GBP', minorUnit: 2, symbol: '£', nameEn: 'British Pound', nameAr: 'جنيه إسترليني' },
  { code: 'CHF', minorUnit: 2, symbol: 'CHF', nameEn: 'Swiss Franc', nameAr: 'فرنك سويسري' },
  { code: 'CAD', minorUnit: 2, symbol: 'CA$', nameEn: 'Canadian Dollar', nameAr: 'دولار كندي' },
  { code: 'AUD', minorUnit: 2, symbol: 'A$', nameEn: 'Australian Dollar', nameAr: 'دولار أسترالي' },
  { code: 'NZD', minorUnit: 2, symbol: 'NZ$', nameEn: 'New Zealand Dollar', nameAr: 'دولار نيوزيلندي' },
  { code: 'JPY', minorUnit: 0, symbol: '¥', nameEn: 'Japanese Yen', nameAr: 'ين ياباني' },
  { code: 'CNY', minorUnit: 2, symbol: '¥', nameEn: 'Chinese Yuan', nameAr: 'يوان صيني' },
  { code: 'KRW', minorUnit: 0, symbol: '₩', nameEn: 'South Korean Won', nameAr: 'وون كوري جنوبي' },
  { code: 'SGD', minorUnit: 2, symbol: 'S$', nameEn: 'Singapore Dollar', nameAr: 'دولار سنغافوري' },
  { code: 'HKD', minorUnit: 2, symbol: 'HK$', nameEn: 'Hong Kong Dollar', nameAr: 'دولار هونغ كونغ' },
  { code: 'INR', minorUnit: 2, symbol: '₹', nameEn: 'Indian Rupee', nameAr: 'روبية هندية' },
  { code: 'PKR', minorUnit: 2, symbol: 'PKR', nameEn: 'Pakistani Rupee', nameAr: 'روبية باكستانية' },
  { code: 'MYR', minorUnit: 2, symbol: 'RM', nameEn: 'Malaysian Ringgit', nameAr: 'رينغيت ماليزي' },
  { code: 'IDR', minorUnit: 2, symbol: 'Rp', nameEn: 'Indonesian Rupiah', nameAr: 'روبية إندونيسية' },
  { code: 'TRY', minorUnit: 2, symbol: '₺', nameEn: 'Turkish Lira', nameAr: 'ليرة تركية' },
  { code: 'SEK', minorUnit: 2, symbol: 'kr', nameEn: 'Swedish Krona', nameAr: 'كرونة سويدية' },
  { code: 'NOK', minorUnit: 2, symbol: 'kr', nameEn: 'Norwegian Krone', nameAr: 'كرونة نرويجية' },
  { code: 'DKK', minorUnit: 2, symbol: 'kr', nameEn: 'Danish Krone', nameAr: 'كرونة دنماركية' },
  { code: 'PLN', minorUnit: 2, symbol: 'zł', nameEn: 'Polish Zloty', nameAr: 'زلوتي بولندي' },
  { code: 'BRL', minorUnit: 2, symbol: 'R$', nameEn: 'Brazilian Real', nameAr: 'ريال برازيلي' },
  { code: 'MXN', minorUnit: 2, symbol: 'MX$', nameEn: 'Mexican Peso', nameAr: 'بيزو مكسيكي' },
  { code: 'ZAR', minorUnit: 2, symbol: 'R', nameEn: 'South African Rand', nameAr: 'راند جنوب أفريقي' },
]);

const DEFAULT_CURRENCY_MAP: ReadonlyMap<string, CurrencyDefinition> = new Map(
  DEFAULT_CURRENCIES.map((c) => [c.code, c]),
);

export function getDefaultCurrencyMinorUnit(code: string): number {
  return DEFAULT_CURRENCY_MAP.get(code.toUpperCase())?.minorUnit ?? 2;
}


export function assertSafeMinor(value: number, label = 'amount'): MinorUnits {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new DomainError('INVALID_MONEY_AMOUNT', `${label} must be a finite integer`);
  }
  if (!Number.isInteger(value)) {
    throw new DomainError('INVALID_MONEY_AMOUNT', `${label} must be an integer minor-unit amount`);
  }
  if (!Number.isSafeInteger(value) || value > MAX_SAFE_MINOR || value < MIN_SAFE_MINOR) {
    throw new DomainError('MONEY_OVERFLOW', `${label} exceeds safe integer bounds`);
  }
  return value === 0 ? 0 : value;
}

export function assertPositiveMinor(value: number, label = 'amount'): MinorUnits {
  const checked = assertSafeMinor(value, label);
  if (checked <= 0) {
    throw new DomainError('INVALID_MONEY_AMOUNT', `${label} must be strictly positive`);
  }
  return checked;
}

export function assertNonNegativeMinor(value: number, label = 'amount'): MinorUnits {
  const checked = assertSafeMinor(value, label);
  if (checked < 0) {
    throw new DomainError('INVALID_MONEY_AMOUNT', `${label} cannot be negative`);
  }
  return checked;
}

export function addMinor(a: number, b: number): MinorUnits {
  const left = assertSafeMinor(a, 'left operand');
  const right = assertSafeMinor(b, 'right operand');
  const sum = BigInt(left) + BigInt(right);
  if (sum > BigInt(MAX_SAFE_MINOR) || sum < BigInt(MIN_SAFE_MINOR)) {
    throw new DomainError('MONEY_OVERFLOW', 'Addition overflows safe minor-unit bounds');
  }
  return Number(sum);
}

export function subtractMinor(a: number, b: number): MinorUnits {
  const left = assertSafeMinor(a, 'left operand');
  const right = assertSafeMinor(b, 'right operand');
  const diff = BigInt(left) - BigInt(right);
  if (diff > BigInt(MAX_SAFE_MINOR) || diff < BigInt(MIN_SAFE_MINOR)) {
    throw new DomainError('MONEY_OVERFLOW', 'Subtraction overflows safe minor-unit bounds');
  }
  return Number(diff);
}

export function negateMinor(value: number): MinorUnits {
  const checked = assertSafeMinor(value, 'amount');
  return checked === 0 ? 0 : -checked;
}

export function sumMinor(values: readonly number[]): MinorUnits {
  let total = 0n;
  for (const raw of values) {
    const checked = assertSafeMinor(raw, 'sum element');
    total += BigInt(checked);
    if (total > BigInt(MAX_SAFE_MINOR) || total < BigInt(MIN_SAFE_MINOR)) {
      throw new DomainError('MONEY_OVERFLOW', 'Sum overflows safe minor-unit bounds');
    }
  }
  return Number(total);
}

/**
 * Parses a decimal string (e.g., "2603.81") into exact integer minor units (260381).
 * Rejects extra fractional digits beyond `minorUnit`, NaN, non-numeric input, and overflow.
 */
export function parseMajorToMinor(rawInput: string, minorUnit: number): MinorUnits {
  if (!Number.isInteger(minorUnit) || minorUnit < 0 || minorUnit > 4) {
    throw new DomainError('INVALID_CURRENCY', `Unsupported minorUnit precision: ${minorUnit}`);
  }
  const trimmed = rawInput.trim().replace(/,/g, '');
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new DomainError('INVALID_MONEY_AMOUNT', `Invalid decimal money string: "${rawInput}"`);
  }

  const parts = trimmed.split('.');
  const fracPart = parts[1] ?? '';
  if (fracPart.length > minorUnit) {
    throw new DomainError(
      'INVALID_MONEY_AMOUNT',
      `Amount "${rawInput}" has ${fracPart.length} fractional digits, exceeding currency precision ${minorUnit}`,
    );
  }

  const decimal = new Decimal(trimmed);
  const factor = new Decimal(10).pow(minorUnit);
  const scaled = decimal.mul(factor);
  if (!scaled.isInteger()) {
    throw new DomainError('INVALID_MONEY_AMOUNT', `Scaled amount is not an integer: "${rawInput}"`);
  }

  const asBigInt = BigInt(scaled.toFixed(0));
  if (asBigInt > BigInt(MAX_SAFE_MINOR) || asBigInt < BigInt(MIN_SAFE_MINOR)) {
    throw new DomainError('MONEY_OVERFLOW', `Amount "${rawInput}" overflows safe minor-unit bounds`);
  }
  return Number(asBigInt);
}

/**
 * Formats integer minor units to an exact canonical major-unit string without float division.
 */
export function formatMinorToMajorString(minor: number, minorUnit: number): string {
  const checked = assertSafeMinor(minor, 'amount');
  if (!Number.isInteger(minorUnit) || minorUnit < 0 || minorUnit > 4) {
    throw new DomainError('INVALID_CURRENCY', `Unsupported minorUnit precision: ${minorUnit}`);
  }
  const sign = checked < 0 ? '-' : '';
  const absStr = String(Math.abs(checked));
  if (minorUnit === 0) {
    return `${sign}${absStr}`;
  }
  const padded = absStr.padStart(minorUnit + 1, '0');
  const intPart = padded.slice(0, padded.length - minorUnit);
  const fracPart = padded.slice(padded.length - minorUnit);
  return `${sign}${intPart}.${fracPart}`;
}

/**
 * Validates a positive decimal FX rate string (quote units per 1 base unit).
 */
export function assertValidFxRate(rateDecimal: string): Decimal {
  const trimmed = rateDecimal.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new DomainError('INVALID_FX_RATE', `Invalid FX rate: "${rateDecimal}"`);
  }
  const rate = new Decimal(trimmed);
  if (!rate.isFinite() || rate.lte(0)) {
    throw new DomainError('INVALID_FX_RATE', `FX rate must be positive: "${rateDecimal}"`);
  }
  return rate;
}

/**
 * Converts integer minor units from source currency to target currency using an
 * exact captured decimal FX rate with unified rounding policy: `ROUND_HALF_UP`.
 */
export function convertMinorByFx(
  sourceMinor: number,
  sourceMinorUnit: number,
  targetMinorUnit: number,
  rateDecimal: string,
): MinorUnits {
  const checked = assertSafeMinor(sourceMinor, 'sourceMinor');
  const rate = assertValidFxRate(rateDecimal);
  if (
    !Number.isInteger(sourceMinorUnit) ||
    sourceMinorUnit < 0 ||
    sourceMinorUnit > 4 ||
    !Number.isInteger(targetMinorUnit) ||
    targetMinorUnit < 0 ||
    targetMinorUnit > 4
  ) {
    throw new DomainError('INVALID_CURRENCY', 'Currency minorUnit must be in 0..4');
  }

  const sourceMajor = new Decimal(checked).div(new Decimal(10).pow(sourceMinorUnit));
  const targetMajor = sourceMajor.mul(rate);
  const targetMinorDecimal = targetMajor
    .mul(new Decimal(10).pow(targetMinorUnit))
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP);

  const asBigInt = BigInt(targetMinorDecimal.toFixed(0));
  if (asBigInt > BigInt(MAX_SAFE_MINOR) || asBigInt < BigInt(MIN_SAFE_MINOR)) {
    throw new DomainError('MONEY_OVERFLOW', 'FX conversion overflows safe minor-unit bounds');
  }
  return Number(asBigInt);
}

/**
 * Deterministic Largest Remainder split allocator.
 * Guarantees `sumMinor(result) === totalMinor` with zero lost or invented piasters.
 */
export function allocateSplitByWeights(
  totalMinor: number,
  weights: readonly number[],
): readonly MinorUnits[] {
  const total = assertNonNegativeMinor(totalMinor, 'totalMinor');
  if (weights.length === 0) {
    throw new DomainError('INVALID_INPUT', 'Split weights cannot be empty');
  }
  const decimalWeights = weights.map((w, idx) => {
    if (typeof w !== 'number' || !Number.isFinite(w) || w <= 0) {
      throw new DomainError('INVALID_INPUT', `Weight at index ${idx} must be > 0`);
    }
    return new Decimal(w);
  });
  const totalWeight = decimalWeights.reduce((acc, w) => acc.plus(w), new Decimal(0));
  const totalDec = new Decimal(total);

  const quotas = decimalWeights.map((w, index) => {
    const exact = totalDec.mul(w).div(totalWeight);
    const floored = exact.floor();
    return {
      index,
      floored: Number(floored.toFixed(0)),
      remainder: exact.minus(floored),
    };
  });

  const allocatedFloor = sumMinor(quotas.map((q) => q.floored));
  let remaining = subtractMinor(total, allocatedFloor);

  // Deterministic tie-break: higher remainder first, then lower index.
  const ranked = [...quotas].sort((a, b) => {
    const cmp = b.remainder.comparedTo(a.remainder);
    return cmp !== 0 ? cmp : a.index - b.index;
  });

  const result = quotas.map((q) => q.floored);
  for (let i = 0; i < remaining; i += 1) {
    const target = ranked[i];
    if (target) {
      result[target.index] = addMinor(result[target.index] ?? 0, 1);
    }
  }
  return Object.freeze(result);
}
