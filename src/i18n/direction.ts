import { I18nManager } from 'react-native';

import type { AppLocale } from './formatDate';

export type TextAlign = 'left' | 'right' | 'center' | 'start' | 'end';

/**
 * Reused from Language Notebook (B-201 / Engineering Lesson 5).
 * React Native's Android renderer swaps physical "left" and "right" under RTL.
 * Using logical 'start'/'end' under RTL and explicit 'right'/'left' under LTR
 * ensures Arabic and Latin text land on the intended physical side in both modes.
 */
export function arabicAlign(isRTL: boolean): TextAlign {
  return isRTL ? 'start' : 'right';
}

export function latinAlign(isRTL: boolean): TextAlign {
  return isRTL ? 'end' : 'left';
}

/**
 * Resolves the correct text alignment for the active app locale regardless of whether
 * Android's OS locale is currently LTR or RTL (fixes UX-01 where Arabic aligned left on
 * English-OS Android phones).
 */
export function textAlignForLocale(locale: AppLocale, nativeIsRTL = I18nManager.isRTL): TextAlign {
  return locale === 'ar' ? arabicAlign(nativeIsRTL) : latinAlign(nativeIsRTL);
}

/**
 * Resolves visual row flexDirection so Arabic reads right-to-left and English reads
 * left-to-right regardless of OS RTL state, switching live without app restart (UX-01).
 */
export function rowDirectionForLocale(
  locale: AppLocale,
  nativeIsRTL = I18nManager.isRTL,
): 'row' | 'row-reverse' {
  if (locale === 'ar') {
    return nativeIsRTL ? 'row' : 'row-reverse';
  }
  return nativeIsRTL ? 'row-reverse' : 'row';
}

export function writingDirectionForLocale(locale: AppLocale): 'rtl' | 'ltr' {
  return locale === 'ar' ? 'rtl' : 'ltr';
}

export const ARABIC_ALIGN: TextAlign = arabicAlign(I18nManager.isRTL);
export const LATIN_ALIGN: TextAlign = latinAlign(I18nManager.isRTL);
