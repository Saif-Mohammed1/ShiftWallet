/**
 * ShiftWallet Design Tokens (Master Spec §7).
 * - Finance primary: Teal
 * - Work accent: Purple
 * - Light & Dark accessible contrast palettes
 * - 48dp minimum touch target, tabular-nums for financial figures
 */

export interface ColorPalette {
  readonly background: string;
  readonly surface: string;
  readonly surfaceElevated: string;
  readonly border: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly financePrimary: string;
  readonly financeSoft: string;
  readonly workAccent: string;
  readonly workSoft: string;
  readonly positive: string;
  readonly negative: string;
  readonly warning: string;
  readonly onAccent: string;
}

export const LIGHT_PALETTE: ColorPalette = Object.freeze({
  background: '#F6F8F8',
  surface: '#FFFFFF',
  surfaceElevated: '#EEF3F3',
  border: '#D5E0E0',
  textPrimary: '#112224',
  textSecondary: '#4B5F61',
  financePrimary: '#0F766E',
  financeSoft: '#CCFBF1',
  workAccent: '#6D28D9',
  workSoft: '#EDE9FE',
  positive: '#15803D',
  negative: '#B91C1C',
  warning: '#B45309',
  onAccent: '#FFFFFF',
});

export const DARK_PALETTE: ColorPalette = Object.freeze({
  background: '#0D1416',
  surface: '#142023',
  surfaceElevated: '#1C2C30',
  border: '#2B4045',
  textPrimary: '#F1F5F5',
  textSecondary: '#A8BCBE',
  financePrimary: '#2DD4BF',
  financeSoft: '#134E4A',
  workAccent: '#A78BFA',
  workSoft: '#3B1E75',
  positive: '#4ADE80',
  negative: '#F87171',
  warning: '#FBBF24',
  onAccent: '#0B1214',
});

export const SPACING = Object.freeze({
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
});

export const RADIUS = Object.freeze({
  sm: 8,
  md: 12,
  lg: 16,
  full: 999,
});

export const TOUCH_TARGET_MIN_DP = 48;

export const TYPOGRAPHY = Object.freeze({
  tabularNumbers: ['tabular-nums'] as const,
  titleSize: 22,
  headingSize: 17,
  bodySize: 15,
  captionSize: 13,
});
