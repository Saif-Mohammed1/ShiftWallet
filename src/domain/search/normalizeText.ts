/**
 * Arabic + English search normalization without mutating original stored text (Master Spec §3 & F10).
 *
 * Normalizes:
 * - Arabic diacritics (tashkeel) and tatweel removed
 * - Alef variants (أ، إ، آ، ٱ) -> ا
 * - Taa marbuta (ة) -> ه
 * - Alef maqsura (ى) -> ي
 * - Lowercases Latin letters and collapses whitespace
 */
const ARABIC_DIACRITICS = /[\u064B-\u065F\u0670\u0640]/g;

export function normalizeSearchText(input: string): string {
  return input
    .normalize('NFKC')
    .replace(ARABIC_DIACRITICS, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}
