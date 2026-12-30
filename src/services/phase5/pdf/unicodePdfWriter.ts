import { strToU8, zlibSync } from 'fflate';

import { containsArabic, shapeLineForPdf, type ShapedGlyph, type VisualTextRun } from './arabicText';
import {
  NOTO_ARABIC_BOLD,
  NOTO_ARABIC_REGULAR,
  NOTO_LATIN_BOLD,
  NOTO_LATIN_REGULAR,
  type EmbeddedPdfFontSpec,
} from './notoFonts';

export type PdfRgb = readonly [number, number, number];

export interface PdfTextOptions {
  readonly size: number;
  readonly bold?: boolean;
  readonly color?: PdfRgb;
  readonly align?: 'left' | 'right' | 'center';
  readonly baseDir?: 'rtl' | 'ltr' | 'auto';
  readonly maxWidth?: number;
}

interface PreparedFont {
  readonly spec: EmbeddedPdfFontSpec;
  readonly cmap: Map<number, number>;
  readonly widths: Map<number, number>;
  readonly usedToUnicode: Map<number, readonly number[]>;
  readonly ttfZlibBytes: Uint8Array;
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function prepareFont(spec: EmbeddedPdfFontSpec): PreparedFont {
  const cmap = new Map<number, number>();
  for (const [cp, gid] of spec.cmapEntries) {
    cmap.set(cp, gid);
  }
  const widths = new Map<number, number>();
  for (const [gid, w] of spec.widthEntries) {
    widths.set(gid, w);
  }
  return {
    spec,
    cmap,
    widths,
    usedToUnicode: new Map<number, readonly number[]>(),
    ttfZlibBytes: decodeBase64ToBytes(spec.ttfZlibBase64),
  };
}

function toHex4(n: number): string {
  return n.toString(16).toUpperCase().padStart(4, '0');
}

function encodeLogicalUtf16Hex(cps: readonly number[]): string {
  let out = '';
  for (const cp of cps) {
    if (cp <= 0xffff) {
      out += toHex4(cp);
    } else {
      const v = cp - 0x10000;
      const hi = 0xd800 + (v >> 10);
      const lo = 0xdc00 + (v & 0x3ff);
      out += toHex4(hi) + toHex4(lo);
    }
  }
  return out || '0020';
}

function buildToUnicodeCMap(usedToUnicode: Map<number, readonly number[]>): Uint8Array {
  const entries = Array.from(usedToUnicode.entries()).sort((a, b) => a[0] - b[0]);
  const lines: string[] = [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<0000> <FFFF>',
    'endcodespacerange',
  ];

  // PDF spec limits each beginbfchar block to 100 entries
  for (let i = 0; i < entries.length; i += 100) {
    const chunk = entries.slice(i, i + 100);
    lines.push(`${chunk.length} beginbfchar`);
    for (const [gid, logicalCps] of chunk) {
      lines.push(`<${toHex4(gid)}> <${encodeLogicalUtf16Hex(logicalCps)}>`);
    }
    lines.push('endbfchar');
  }

  lines.push('endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end');
  return strToU8(lines.join('\n'));
}

function buildWidthsArray(font: PreparedFont): string {
  const parts: string[] = [];
  for (const [gid, w] of font.spec.widthEntries) {
    parts.push(`${gid} [${w}]`);
  }
  return `[${parts.join(' ')}]`;
}

function fmtNum(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '');
}

function concatUint8Arrays(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/**
 * Spec-compliant `%PDF-1.4` Unicode writer with embedded Google Noto Sans + Noto Sans Arabic
 * CIDFontType2 fonts, `/ToUnicode` searchable text extraction, full Arabic shaping & BiDi,
 * exact metric-based word wrapping, and A4 vector graphics.
 */
export class UnicodePdfDocument {
  static readonly A4_WIDTH = 595.28;
  static readonly A4_HEIGHT = 841.89;

  readonly pageWidth: number;
  readonly pageHeight: number;

  private readonly fonts: {
    readonly F1: PreparedFont; // Latin Regular
    readonly F2: PreparedFont; // Latin Bold
    readonly F3: PreparedFont; // Arabic Regular
    readonly F4: PreparedFont; // Arabic Bold
  };

  private readonly pages: string[][] = [];
  private currentPageIndex = -1;

  constructor(
    width = UnicodePdfDocument.A4_WIDTH,
    height = UnicodePdfDocument.A4_HEIGHT,
  ) {
    this.pageWidth = width;
    this.pageHeight = height;
    this.fonts = {
      F1: prepareFont(NOTO_LATIN_REGULAR),
      F2: prepareFont(NOTO_LATIN_BOLD),
      F3: prepareFont(NOTO_ARABIC_REGULAR),
      F4: prepareFont(NOTO_ARABIC_BOLD),
    };
    this.addPage();
  }

  get pageCount(): number {
    return this.pages.length;
  }

  addPage(): number {
    this.pages.push([]);
    this.currentPageIndex = this.pages.length - 1;
    return this.currentPageIndex;
  }

  setPage(index: number): void {
    if (index >= 0 && index < this.pages.length) {
      this.currentPageIndex = index;
    }
  }

  private pushCmd(cmd: string): void {
    this.pages[this.currentPageIndex]!.push(cmd);
  }

  /** Converts top-down y (0 at top of A4) to PDF bottom-up y coordinate. */
  private pdfY(topY: number): number {
    return this.pageHeight - topY;
  }

  private resolveFontKey(family: 'latin' | 'arabic', bold: boolean): 'F1' | 'F2' | 'F3' | 'F4' {
    if (family === 'arabic') return bold ? 'F4' : 'F3';
    return bold ? 'F2' : 'F1';
  }

  private lookupGlyph(
    glyph: ShapedGlyph,
    bold: boolean,
  ): { readonly fontKey: 'F1' | 'F2' | 'F3' | 'F4'; readonly gid: number; readonly width1000: number } {
    let fontKey = this.resolveFontKey(glyph.font, bold);
    let font = this.fonts[fontKey];
    let gid = font.cmap.get(glyph.shapedCp);

    // Cross-font fallback if a punctuation or symbol is only present in Latin
    if (gid === undefined && glyph.font === 'arabic') {
      fontKey = bold ? 'F2' : 'F1';
      font = this.fonts[fontKey];
      gid = font.cmap.get(glyph.shapedCp);
    }
    if (gid === undefined) {
      // Fallback to base logical codepoint or space
      gid = font.cmap.get(glyph.logicalCps[0] ?? 0x20) ?? font.cmap.get(0x20) ?? 0;
    }
    const width1000 = font.widths.get(gid) ?? font.spec.defaultWidth;
    return { fontKey, gid, width1000 };
  }

  measureText(text: string, size: number, bold = false, baseDir: 'rtl' | 'ltr' | 'auto' = 'auto'): number {
    const dir: 'rtl' | 'ltr' = baseDir === 'auto' ? (containsArabic(text) ? 'rtl' : 'ltr') : baseDir;
    const runs = shapeLineForPdf(text, dir);
    return this.measureRuns(runs, size, bold);
  }

  private measureRuns(runs: readonly VisualTextRun[], size: number, bold: boolean): number {
    let total1000 = 0;
    for (const run of runs) {
      for (const g of run.glyphs) {
        total1000 += this.lookupGlyph(g, bold).width1000;
      }
    }
    return (total1000 * size) / 1000;
  }

  /**
   * Word-wraps text accurately against embedded font advance widths. Never truncates silently
   * unless a single unbreakable token exceeds `maxWidth`, in which case it splits by character.
   */
  wrapText(
    text: string,
    maxWidth: number,
    size: number,
    bold = false,
    baseDir: 'rtl' | 'ltr' | 'auto' = 'auto',
  ): string[] {
    const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const paragraphs = normalized.split('\n');
    const lines: string[] = [];

    for (const para of paragraphs) {
      const trimmed = para.trim();
      if (!trimmed) {
        lines.push('');
        continue;
      }
      if (this.measureText(trimmed, size, bold, baseDir) <= maxWidth) {
        lines.push(trimmed);
        continue;
      }
      const words = trimmed.split(/\s+/);
      let current = '';
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (this.measureText(candidate, size, bold, baseDir) <= maxWidth) {
          current = candidate;
        } else {
          if (current) {
            lines.push(current);
            current = '';
          }
          if (this.measureText(word, size, bold, baseDir) <= maxWidth) {
            current = word;
          } else {
            // Hard-wrap long token (e.g., long ID/URL/note without spaces)
            let chunk = '';
            for (const ch of Array.from(word)) {
              if (this.measureText(chunk + ch, size, bold, baseDir) > maxWidth && chunk) {
                lines.push(chunk);
                chunk = ch;
              } else {
                chunk += ch;
              }
            }
            current = chunk;
          }
        }
      }
      if (current) lines.push(current);
    }

    return lines.length > 0 ? lines : [''];
  }

  drawRect(
    x: number,
    topY: number,
    w: number,
    h: number,
    opts?: { readonly fill?: PdfRgb; readonly stroke?: PdfRgb; readonly lineWidth?: number },
  ): void {
    const yBottom = this.pdfY(topY + h);
    this.pushCmd('q');
    if (opts?.fill) {
      this.pushCmd(`${fmtNum(opts.fill[0])} ${fmtNum(opts.fill[1])} ${fmtNum(opts.fill[2])} rg`);
    }
    if (opts?.stroke) {
      this.pushCmd(`${fmtNum(opts.stroke[0])} ${fmtNum(opts.stroke[1])} ${fmtNum(opts.stroke[2])} RG`);
      this.pushCmd(`${fmtNum(opts.lineWidth ?? 0.75)} w`);
    }
    this.pushCmd(`${fmtNum(x)} ${fmtNum(yBottom)} ${fmtNum(w)} ${fmtNum(h)} re`);
    if (opts?.fill && opts?.stroke) this.pushCmd('B');
    else if (opts?.fill) this.pushCmd('f');
    else if (opts?.stroke) this.pushCmd('S');
    this.pushCmd('Q');
  }

  drawLine(
    x1: number,
    topY1: number,
    x2: number,
    topY2: number,
    color: PdfRgb = [0.85, 0.87, 0.9],
    lineWidth = 0.6,
  ): void {
    this.pushCmd('q');
    this.pushCmd(`${fmtNum(color[0])} ${fmtNum(color[1])} ${fmtNum(color[2])} RG`);
    this.pushCmd(`${fmtNum(lineWidth)} w`);
    this.pushCmd(`${fmtNum(x1)} ${fmtNum(this.pdfY(topY1))} m ${fmtNum(x2)} ${fmtNum(this.pdfY(topY2))} l S`);
    this.pushCmd('Q');
  }

  /**
   * Renders a single line of mixed Arabic/Latin Unicode text at `(x, topY)` where `topY` is
   * the top baseline offset from top of page.
   */
  drawText(text: string, x: number, topY: number, opts: PdfTextOptions): number {
    if (!text) return 0;
    const bold = opts.bold ?? false;
    const color = opts.color ?? [0.07, 0.09, 0.15];
    const dir: 'rtl' | 'ltr' =
      opts.baseDir === undefined || opts.baseDir === 'auto'
        ? containsArabic(text)
          ? 'rtl'
          : 'ltr'
        : opts.baseDir;

    const runs = shapeLineForPdf(text, dir);
    const totalWidth = this.measureRuns(runs, opts.size, bold);
    let drawX = x;
    if (opts.align === 'right') {
      drawX = x - totalWidth;
    } else if (opts.align === 'center') {
      drawX = x - totalWidth / 2;
    }

    const baselinePdfY = this.pdfY(topY + opts.size * 0.82);

    this.pushCmd('q');
    this.pushCmd(`${fmtNum(color[0])} ${fmtNum(color[1])} ${fmtNum(color[2])} rg`);
    this.pushCmd('BT');
    this.pushCmd(`1 0 0 1 ${fmtNum(drawX)} ${fmtNum(baselinePdfY)} Tm`);

    // Group adjacent resolved fontKeys cleanly to minimize font switches
    let activeKey: 'F1' | 'F2' | 'F3' | 'F4' | null = null;
    let hexBuf = '';

    const flush = () => {
      if (activeKey && hexBuf.length > 0) {
        this.pushCmd(`/${activeKey} ${fmtNum(opts.size)} Tf <${hexBuf}> Tj`);
        hexBuf = '';
      }
    };

    for (const run of runs) {
      for (const g of run.glyphs) {
        const resolved = this.lookupGlyph(g, bold);
        // Record logical Unicode mapping for `/ToUnicode` CMap extraction
        const targetFont = this.fonts[resolved.fontKey];
        if (!targetFont.usedToUnicode.has(resolved.gid)) {
          targetFont.usedToUnicode.set(resolved.gid, g.logicalCps);
        }
        if (activeKey !== resolved.fontKey) {
          flush();
          activeKey = resolved.fontKey;
        }
        hexBuf += toHex4(resolved.gid);
      }
    }
    flush();

    this.pushCmd('ET');
    this.pushCmd('Q');
    return totalWidth;
  }

  drawWrappedText(
    text: string,
    x: number,
    topY: number,
    maxWidth: number,
    opts: PdfTextOptions & { readonly lineHeight?: number },
  ): { readonly height: number; readonly lines: readonly string[] } {
    const lineHeight = opts.lineHeight ?? opts.size * 1.42;
    const lines = this.wrapText(text, maxWidth, opts.size, opts.bold ?? false, opts.baseDir ?? 'auto');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      if (line.length > 0) {
        this.drawText(line, x, topY + i * lineHeight, opts);
      }
    }
    return { height: lines.length * lineHeight, lines };
  }

  /** Serializes the entire PDF with binary FlateDecode streams and exact byte-offset xref table. */
  build(metadata?: { readonly title?: string; readonly author?: string; readonly subject?: string }): Uint8Array {
    // Allocate object IDs:
    // 1: Catalog
    // 2: Pages
    // 3: Info
    // Fonts F1..F4: each uses 5 objects [Type0, CIDFontType2, FontDescriptor, FontFile2, ToUnicode]
    //   F1: 4..8, F2: 9..13, F3: 14..18, F4: 19..23
    // Pages start at 24: each page uses 2 objects [Page, ContentStream]
    const objects = new Map<number, Uint8Array>();

    const fontOrder: readonly ('F1' | 'F2' | 'F3' | 'F4')[] = ['F1', 'F2', 'F3', 'F4'];
    const fontType0Ids: Record<'F1' | 'F2' | 'F3' | 'F4', number> = {
      F1: 4,
      F2: 9,
      F3: 14,
      F4: 19,
    };

    const pageStartId = 24;
    const pageObjIds: number[] = [];
    for (let p = 0; p < this.pages.length; p += 1) {
      pageObjIds.push(pageStartId + p * 2);
    }

    objects.set(1, strToU8(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`));
    objects.set(
      2,
      strToU8(
        `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${this.pages.length} >>\nendobj\n`,
      ),
    );

    const safeInfo = (s: string) => s.replace(/[^\x20-\x7E]/g, ' ').replace(/[()\\]/g, '');
    const titleStr = safeInfo(metadata?.title ?? 'ShiftWallet Report');
    const authorStr = safeInfo(metadata?.author ?? 'ShiftWallet Offline');
    const subjectStr = safeInfo(metadata?.subject ?? 'Financial & Work Statement');
    objects.set(
      3,
      strToU8(
        `3 0 obj\n<< /Title (${titleStr}) /Author (${authorStr}) /Subject (${subjectStr}) /Creator (ShiftWallet v0.5.1) /Producer (ShiftWallet Unicode PDF Engine) >>\nendobj\n`,
      ),
    );

    for (const key of fontOrder) {
      const baseId = fontType0Ids[key];
      const cidId = baseId + 1;
      const descId = baseId + 2;
      const streamId = baseId + 3;
      const toUniId = baseId + 4;
      const font = this.fonts[key];
      const s = font.spec;

      // Ensure at least space (gid for 0x20) is in ToUnicode so CMap is always valid
      if (font.usedToUnicode.size === 0) {
        const sp = font.cmap.get(0x20) ?? 0;
        font.usedToUnicode.set(sp, [0x20]);
      }

      const toUnicodeRaw = buildToUnicodeCMap(font.usedToUnicode);
      const toUnicodeZlib = zlibSync(toUnicodeRaw, { level: 6 });

      objects.set(
        baseId,
        strToU8(
          `${baseId} 0 obj\n<< /Type /Font /Subtype /Type0 /BaseFont /${s.postScriptName} /Encoding /Identity-H /DescendantFonts [${cidId} 0 R] /ToUnicode ${toUniId} 0 R >>\nendobj\n`,
        ),
      );
      objects.set(
        cidId,
        strToU8(
          `${cidId} 0 obj\n<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${s.postScriptName} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descId} 0 R /DW ${s.defaultWidth} /W ${buildWidthsArray(font)} /CIDToGIDMap /Identity >>\nendobj\n`,
        ),
      );
      objects.set(
        descId,
        strToU8(
          `${descId} 0 obj\n<< /Type /FontDescriptor /FontName /${s.postScriptName} /Flags 32 /FontBBox [${s.bbox.join(' ')}] /ItalicAngle 0 /Ascent ${s.ascent} /Descent ${s.descent} /CapHeight ${s.capHeight} /StemV 80 /FontFile2 ${streamId} 0 R >>\nendobj\n`,
        ),
      );
      objects.set(
        streamId,
        concatUint8Arrays([
          strToU8(
            `${streamId} 0 obj\n<< /Length ${font.ttfZlibBytes.byteLength} /Length1 ${s.rawLength} /Filter /FlateDecode >>\nstream\n`,
          ),
          font.ttfZlibBytes,
          strToU8('\nendstream\nendobj\n'),
        ]),
      );
      objects.set(
        toUniId,
        concatUint8Arrays([
          strToU8(
            `${toUniId} 0 obj\n<< /Length ${toUnicodeZlib.byteLength} /Filter /FlateDecode >>\nstream\n`,
          ),
          toUnicodeZlib,
          strToU8('\nendstream\nendobj\n'),
        ]),
      );
    }

    const fontRes = `/Font << /F1 ${fontType0Ids.F1} 0 R /F2 ${fontType0Ids.F2} 0 R /F3 ${fontType0Ids.F3} 0 R /F4 ${fontType0Ids.F4} 0 R >>`;

    for (let p = 0; p < this.pages.length; p += 1) {
      const pageId = pageStartId + p * 2;
      const contentId = pageId + 1;
      const rawContent = strToU8(this.pages[p]!.join('\n'));
      const zlibContent = zlibSync(rawContent, { level: 6 });

      objects.set(
        pageId,
        strToU8(
          `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmtNum(this.pageWidth)} ${fmtNum(this.pageHeight)}] /Resources << ${fontRes} >> /Contents ${contentId} 0 R >>\nendobj\n`,
        ),
      );
      objects.set(
        contentId,
        concatUint8Arrays([
          strToU8(`${contentId} 0 obj\n<< /Length ${zlibContent.byteLength} /Filter /FlateDecode >>\nstream\n`),
          zlibContent,
          strToU8('\nendstream\nendobj\n'),
        ]),
      );
    }

    const maxId = pageStartId + this.pages.length * 2 - 1;
    const chunks: Uint8Array[] = [];
    // Binary comment line per PDF-1.4 spec (4 bytes >= 0x80)
    const header = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
    chunks.push(header);
    let offset = header.byteLength;
    const offsets = new Array<number>(maxId + 1).fill(0);

    for (let id = 1; id <= maxId; id += 1) {
      const objBytes = objects.get(id)!;
      offsets[id] = offset;
      chunks.push(objBytes);
      offset += objBytes.byteLength;
    }

    const xrefOffset = offset;
    let xref = `xref\n0 ${maxId + 1}\n0000000000 65535 f \n`;
    for (let id = 1; id <= maxId; id += 1) {
      xref += `${String(offsets[id]!).padStart(10, '0')} 00000 n \n`;
    }
    xref += `trailer\n<< /Size ${maxId + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    chunks.push(strToU8(xref));

    return concatUint8Arrays(chunks);
  }
}
