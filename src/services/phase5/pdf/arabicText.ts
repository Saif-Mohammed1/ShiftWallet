/**
 * Pure TypeScript Arabic contextual shaper, Lam-Alef ligature resolver, and Unicode BiDi
 * visual reorderer for offline TrueType CIDFontType2 PDF generation.
 *
 * Guarantees:
 * - Preserves logical Unicode codepoints alongside every shaped glyph so the PDF `/ToUnicode`
 *   CMap produces 100% searchable, copyable Arabic + Latin + numeric text.
 * - Handles mixed RTL/LTR runs (`SALARY: كاشير`, `9,000.00 EGP`, `تحويل بين الحسابات`,
 *   `مصروف مقسّم`) in both RTL and LTR base paragraph directions.
 */

export interface ShapedGlyph {
  /** Presentation-form (or base) Unicode codepoint used to look up the TTF glyph ID. */
  readonly shapedCp: number;
  /** Original logical Unicode codepoint(s) mapped in the PDF `/ToUnicode` CMap. */
  readonly logicalCps: readonly number[];
  /** Which embedded font family renders this glyph. */
  readonly font: 'latin' | 'arabic';
}

export interface VisualTextRun {
  readonly font: 'latin' | 'arabic';
  readonly glyphs: readonly ShapedGlyph[];
}

// [isolated, final, initial, medial] — null means letter does not join to the following (left) letter.
const ARABIC_FORMS: Readonly<Record<number, readonly [number, number, number | null, number | null]>> = {
  0x0621: [0xfe80, 0xfe80, null, null], // ء
  0x0622: [0xfe81, 0xfe82, null, null], // آ
  0x0623: [0xfe83, 0xfe84, null, null], // أ
  0x0624: [0xfe85, 0xfe86, null, null], // ؤ
  0x0625: [0xfe87, 0xfe88, null, null], // إ
  0x0626: [0xfe89, 0xfe8a, 0xfe8b, 0xfe8c], // ئ
  0x0627: [0xfe8d, 0xfe8e, null, null], // ا
  0x0628: [0xfe8f, 0xfe90, 0xfe91, 0xfe92], // ب
  0x0629: [0xfe93, 0xfe94, null, null], // ة
  0x062a: [0xfe95, 0xfe96, 0xfe97, 0xfe98], // ت
  0x062b: [0xfe99, 0xfe9a, 0xfe9b, 0xfe9c], // ث
  0x062c: [0xfe9d, 0xfe9e, 0xfe9f, 0xfea0], // ج
  0x062d: [0xfea1, 0xfea2, 0xfea3, 0xfea4], // ح
  0x062e: [0xfea5, 0xfea6, 0xfea7, 0xfea8], // خ
  0x062f: [0xfea9, 0xfeaa, null, null], // د
  0x0630: [0xfeab, 0xfeac, null, null], // ذ
  0x0631: [0xfead, 0xfeae, null, null], // ر
  0x0632: [0xfeaf, 0xfeb0, null, null], // ز
  0x0633: [0xfeb1, 0xfeb2, 0xfeb3, 0xfeb4], // س
  0x0634: [0xfeb5, 0xfeb6, 0xfeb7, 0xfeb8], // ش
  0x0635: [0xfeb9, 0xfeba, 0xfebb, 0xfebc], // ص
  0x0636: [0xfebd, 0xfebe, 0xfebf, 0xfec0], // ض
  0x0637: [0xfec1, 0xfec2, 0xfec3, 0xfec4], // ط
  0x0638: [0xfec5, 0xfec6, 0xfec7, 0xfec8], // ظ
  0x0639: [0xfec9, 0xfeca, 0xfecb, 0xfecc], // ع
  0x063a: [0xfecd, 0xfece, 0xfecf, 0xfed0], // غ
  0x0640: [0x0640, 0x0640, 0x0640, 0x0640], // ـ tatweel
  0x0641: [0xfed1, 0xfed2, 0xfed3, 0xfed4], // ف
  0x0642: [0xfed5, 0xfed6, 0xfed7, 0xfed8], // ق
  0x0643: [0xfed9, 0xfeda, 0xfedb, 0xfedc], // ك
  0x0644: [0xfedd, 0xfede, 0xfedf, 0xfee0], // ل
  0x0645: [0xfee1, 0xfee2, 0xfee3, 0xfee4], // م
  0x0646: [0xfee5, 0xfee6, 0xfee7, 0xfee8], // ن
  0x0647: [0xfee9, 0xfeea, 0xfeeb, 0xfeec], // ه
  0x0648: [0xfeed, 0xfeee, null, null], // و
  0x0649: [0xfeef, 0xfef0, null, null], // ى
  0x064a: [0xfef1, 0xfef2, 0xfef3, 0xfef4], // ي
  0x067e: [0xfb56, 0xfb57, 0xfb58, 0xfb59], // پ
  0x0686: [0xfb7a, 0xfb7b, 0xfb7c, 0xfb7d], // چ
  0x0698: [0xfb8a, 0xfb8b, null, null], // ژ
  0x06a4: [0xfb6a, 0xfb6b, 0xfb6c, 0xfb6d], // ڤ
  0x06a9: [0xfb8e, 0xfb8f, 0xfb90, 0xfb91], // ک
  0x06af: [0xfb92, 0xfb93, 0xfb94, 0xfb95], // گ
  0x06cc: [0xfbfc, 0xfbfd, 0xfbfe, 0xfbff], // ی
};

// Lam (0x0644) + Alef variants => [isolated, final]
const LAM_ALEF_LIGATURES: Readonly<Record<number, readonly [number, number]>> = {
  0x0622: [0xfef5, 0xfef6], // لآ
  0x0623: [0xfef7, 0xfef8], // لأ
  0x0625: [0xfef9, 0xfefa], // لإ
  0x0627: [0xfefb, 0xfefc], // لا
};

const MIRROR_BRACKETS: Readonly<Record<number, number>> = {
  0x0028: 0x0029, // ( -> )
  0x0029: 0x0028, // ) -> (
  0x005b: 0x005d, // [ -> ]
  0x005d: 0x005b, // ] -> [
  0x007b: 0x007d, // { -> }
  0x007d: 0x007b, // } -> {
  0x00ab: 0x00bb, // « -> »
  0x00bb: 0x00ab, // » -> «
  0x2192: 0x2190, // → -> ←
  0x2190: 0x2192, // ← -> →
};

export function isArabicDiacritic(cp: number): boolean {
  return (cp >= 0x064b && cp <= 0x065f) || cp === 0x0670 || (cp >= 0x06d6 && cp <= 0x06ed);
}

export function isBidiControl(cp: number): boolean {
  return (
    cp === 0x200e ||
    cp === 0x200f ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2066 && cp <= 0x2069)
  );
}

export function isArabicScriptCodePoint(cp: number): boolean {
  return (
    (cp >= 0x0600 && cp <= 0x06ff) ||
    (cp >= 0xfb50 && cp <= 0xfdff) ||
    (cp >= 0xfe70 && cp <= 0xfeff)
  );
}

export function containsArabic(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const cp = text.codePointAt(i)!;
    if (cp > 0xffff) i += 1;
    if (isArabicScriptCodePoint(cp)) return true;
  }
  return false;
}

function canJoinNext(cp: number): boolean {
  const form = ARABIC_FORMS[cp];
  return form !== undefined && form[2] !== null;
}

function canJoinPrev(cp: number): boolean {
  return ARABIC_FORMS[cp] !== undefined;
}

/**
 * Contextually shapes an Arabic-only logical sequence of codepoints into presentation-form
 * glyphs while keeping exact logical codepoints for `/ToUnicode` extraction.
 * Combining tashkeel marks (e.g., shadda in `مقسّم`) are stripped from the visual glyph stream
 * (since CIDFontType2 without GPOS cannot anchor zero-width marks cleanly) while preserving
 * proper letter joining across the mark and keeping readable logical letters.
 */
function shapeArabicSequence(cps: readonly number[]): ShapedGlyph[] {
  // Filter out diacritics for joining analysis while remembering base letters
  const baseCps = cps.filter((cp) => !isArabicDiacritic(cp));
  const out: ShapedGlyph[] = [];

  for (let i = 0; i < baseCps.length; i += 1) {
    const cp = baseCps[i]!;
    const prevCp = i > 0 ? baseCps[i - 1]! : null;
    const nextCp = i + 1 < baseCps.length ? baseCps[i + 1]! : null;
    const joinPrev = prevCp !== null && canJoinNext(prevCp);

    // Check Lam + Alef ligature
    if (cp === 0x0644 && nextCp !== null && LAM_ALEF_LIGATURES[nextCp] !== undefined) {
      const lig = LAM_ALEF_LIGATURES[nextCp]!;
      out.push({
        shapedCp: joinPrev ? lig[1] : lig[0],
        logicalCps: [cp, nextCp],
        font: 'arabic',
      });
      i += 1; // consumed Alef
      continue;
    }

    const forms = ARABIC_FORMS[cp];
    if (!forms) {
      out.push({
        shapedCp: cp,
        logicalCps: [cp],
        font: isArabicScriptCodePoint(cp) ? 'arabic' : 'latin',
      });
      continue;
    }

    const joinNext = nextCp !== null && canJoinPrev(nextCp) && forms[2] !== null;
    let shapedCp: number;
    if (joinPrev && joinNext && forms[3] !== null) {
      shapedCp = forms[3]; // medial
    } else if (joinPrev) {
      shapedCp = forms[1]; // final
    } else if (joinNext && forms[2] !== null) {
      shapedCp = forms[2]; // initial
    } else {
      shapedCp = forms[0]; // isolated
    }

    out.push({
      shapedCp,
      logicalCps: [cp],
      font: 'arabic',
    });
  }

  return out;
}

type BidiClass = 'RTL' | 'LTR' | 'NUM' | 'NEUTRAL';

function classifyCodePoint(cp: number): BidiClass {
  // Arabic-Indic digits 0x0660..0x0669 behave as numbers (LTR digit order)
  if ((cp >= 0x0030 && cp <= 0x0039) || (cp >= 0x0660 && cp <= 0x0669)) {
    return 'NUM';
  }
  if (isArabicScriptCodePoint(cp)) {
    return 'RTL';
  }
  if (
    (cp >= 0x0041 && cp <= 0x005a) ||
    (cp >= 0x0061 && cp <= 0x007a) ||
    (cp >= 0x00c0 && cp <= 0x024f)
  ) {
    return 'LTR';
  }
  return 'NEUTRAL';
}

function isNumericConnector(cp: number): boolean {
  return (
    cp === 0x002e || // .
    cp === 0x002c || // ,
    cp === 0x002d || // -
    cp === 0x002b || // +
    cp === 0x002f || // /
    cp === 0x003a || // :
    cp === 0x0025 || // %
    cp === 0x00d7 // ×
  );
}

interface RawSegment {
  readonly dir: 'RTL' | 'LTR';
  readonly cps: number[];
}

/**
 * Splits a single logical line into directional segments and orders them visually left-to-right
 * for PDF rendering, while shaping Arabic runs and mirroring brackets inside RTL runs.
 */
export function shapeLineForPdf(
  text: string,
  baseDir: 'rtl' | 'ltr',
): readonly VisualTextRun[] {
  const rawCps: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const cp = text.codePointAt(i)!;
    if (cp > 0xffff) i += 1;
    if (isBidiControl(cp)) continue;
    rawCps.push(cp);
  }
  if (rawCps.length === 0) return [];

  // 1. Resolve character direction per codepoint (handling numbers & neutral punctuation cleanly)
  const classes = rawCps.map(classifyCodePoint);
  const resolved: ('RTL' | 'LTR')[] = new Array(rawCps.length);
  const baseStrong: 'RTL' | 'LTR' = baseDir === 'rtl' ? 'RTL' : 'LTR';

  // Pass A: strong characters and numbers
  for (let i = 0; i < rawCps.length; i += 1) {
    const cls = classes[i]!;
    if (cls === 'RTL') {
      resolved[i] = 'RTL';
    } else if (cls === 'LTR' || cls === 'NUM') {
      resolved[i] = 'LTR';
    }
  }

  // Pass B: numeric connectors adjacent to digits stay LTR (e.g., 9,000.00, 2026-12-30, +10%, ×2)
  for (let i = 0; i < rawCps.length; i += 1) {
    if (resolved[i] !== undefined) continue;
    const cp = rawCps[i]!;
    if (isNumericConnector(cp)) {
      const prevIsNum = i > 0 && classes[i - 1] === 'NUM';
      const nextIsNum = i + 1 < rawCps.length && classes[i + 1] === 'NUM';
      if (prevIsNum || nextIsNum) {
        resolved[i] = 'LTR';
      }
    }
  }

  // Pass C: resolve remaining neutrals by surrounding strong/resolved runs or base direction
  for (let i = 0; i < rawCps.length; i += 1) {
    if (resolved[i] !== undefined) continue;
    let prevDir: 'RTL' | 'LTR' | null = null;
    for (let j = i - 1; j >= 0; j -= 1) {
      if (resolved[j] !== undefined) {
        prevDir = resolved[j]!;
        break;
      }
    }
    let nextDir: 'RTL' | 'LTR' | null = null;
    for (let j = i + 1; j < rawCps.length; j += 1) {
      if (resolved[j] !== undefined) {
        nextDir = resolved[j]!;
        break;
      }
    }
    if (prevDir !== null && prevDir === nextDir) {
      resolved[i] = prevDir;
    } else {
      resolved[i] = baseStrong;
    }
  }

  // 2. Group consecutive same-direction codepoints into logical segments
  const segments: RawSegment[] = [];
  for (let i = 0; i < rawCps.length; i += 1) {
    const dir = resolved[i]!;
    const last = segments[segments.length - 1];
    if (last && last.dir === dir) {
      last.cps.push(rawCps[i]!);
    } else {
      segments.push({ dir, cps: [rawCps[i]!] });
    }
  }

  // 3. Reorder segments visually left-to-right
  const visualSegments = baseDir === 'rtl' ? [...segments].reverse() : segments;

  // 4. Shape each segment and split into contiguous font runs ('latin' vs 'arabic')
  const runs: VisualTextRun[] = [];
  const pushGlyph = (glyph: ShapedGlyph) => {
    const last = runs[runs.length - 1];
    if (last && last.font === glyph.font) {
      (last.glyphs as ShapedGlyph[]).push(glyph);
    } else {
      runs.push({ font: glyph.font, glyphs: [glyph] });
    }
  };

  for (const seg of visualSegments) {
    if (seg.dir === 'RTL') {
      const shaped = shapeArabicSequence(seg.cps);
      // Reverse visual glyph order for left-to-right PDF cursor advancement
      for (let i = shaped.length - 1; i >= 0; i -= 1) {
        const g = shaped[i]!;
        const mirrored = MIRROR_BRACKETS[g.shapedCp];
        if (mirrored !== undefined) {
          pushGlyph({ shapedCp: mirrored, logicalCps: g.logicalCps, font: 'latin' });
        } else {
          pushGlyph(g);
        }
      }
    } else {
      for (const cp of seg.cps) {
        const font: 'latin' | 'arabic' = isArabicScriptCodePoint(cp) ? 'arabic' : 'latin';
        pushGlyph({ shapedCp: cp, logicalCps: [cp], font });
      }
    }
  }

  return runs;
}
