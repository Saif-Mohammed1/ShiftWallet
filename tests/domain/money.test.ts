import { DomainError } from '../../src/core/domain/errors';
import {
  addMinor,
  allocateSplitByWeights,
  assertSafeMinor,
  convertMinorByFx,
  formatMinorToMajorString,
  MAX_SAFE_MINOR,
  parseMajorToMinor,
  subtractMinor,
} from '../../src/domain/money/money';
import { normalizeSearchText } from '../../src/domain/search/normalizeText';

describe('Exact integer minor-unit money & FX domain (T12, T13, T45)', () => {
  it('T13: 2603.81 vs 2605 paid produces exact 1.19 (119 piasters) with zero float drift', () => {
    const purchase = parseMajorToMinor('2603.81', 2);
    const paid = parseMajorToMinor('2605', 2);
    const diff = subtractMinor(paid, purchase);
    expect(purchase).toBe(260381);
    expect(paid).toBe(260500);
    expect(diff).toBe(119);
    expect(formatMinorToMajorString(diff, 2)).toBe('1.19');
  });

  it('T12: converts foreign minor units with exact decimal FX rate and ROUND_HALF_UP', () => {
    // 100.00 USD at 48.755 EGP/USD -> 4875.50 EGP (487550 minor units)
    expect(convertMinorByFx(10000, 2, 2, '48.755')).toBe(487550);
    // 1.005 KWD (3 decimals) at 160.00 EGP/KWD -> 160.80 EGP (16080 minor)
    expect(convertMinorByFx(1005, 3, 2, '160')).toBe(16080);
    // 1000 JPY (0 decimals) at 0.315 EGP/JPY -> 315.00 EGP (31500 minor)
    expect(convertMinorByFx(1000, 0, 2, '0.315')).toBe(31500);
  });

  it('T45: rejects floats, NaN, Infinity, excess fractional digits, overflow, and invalid FX', () => {
    expect(() => assertSafeMinor(12.34)).toThrow(DomainError);
    expect(() => assertSafeMinor(Number.NaN)).toThrow(DomainError);
    expect(() => assertSafeMinor(Number.POSITIVE_INFINITY)).toThrow(DomainError);
    expect(() => assertSafeMinor(MAX_SAFE_MINOR + 1)).toThrow(DomainError);
    expect(() => addMinor(MAX_SAFE_MINOR, 1)).toThrow(DomainError);
    expect(() => parseMajorToMinor('10.123', 2)).toThrow(DomainError);
    expect(() => parseMajorToMinor('abc', 2)).toThrow(DomainError);
    expect(() => convertMinorByFx(100, 2, 2, '0')).toThrow(DomainError);
    expect(() => convertMinorByFx(100, 2, 2, '-48.5')).toThrow(DomainError);
  });

  it('distributes split remainders deterministically so sum always equals total', () => {
    // 100 piasters split equally 3 ways -> [34, 33, 33]
    const split = allocateSplitByWeights(100, [1, 1, 1]);
    expect(split).toEqual([34, 33, 33]);
    expect(split.reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('normalizes Arabic and English search text without losing token meaning', () => {
    expect(normalizeSearchText('أَكْلِ المَدْرَسَة وإِيجَار عَلَى')).toBe('اكل المدرسه وايجار علي');
    expect(normalizeSearchText('  Food   &  Drinks ')).toBe('food & drinks');
  });
});
