import { I18nManager } from 'react-native';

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

export const ARABIC_ALIGN: TextAlign = arabicAlign(I18nManager.isRTL);
export const LATIN_ALIGN: TextAlign = latinAlign(I18nManager.isRTL);
