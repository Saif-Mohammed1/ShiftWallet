import { strToU8, zipSync } from 'fflate';

export type XlsxStyleName =
  | 'text'
  | 'textWrap'
  | 'header'
  | 'integer'
  | 'decimal'
  | 'currency2'
  | 'currency3'
  | 'currency0'
  | 'currency2Income'
  | 'currency2Expense'
  | 'currency3Income'
  | 'currency3Expense'
  | 'currency0Income'
  | 'currency0Expense'
  | 'date'
  | 'percent'
  | 'totalLabel'
  | 'totalCurrency2';

export interface XlsxTypedCell {
  readonly kind: 'string' | 'number' | 'date';
  readonly value: string | number;
  readonly style?: XlsxStyleName;
}

export type XlsxCellInput = string | number | null | undefined | XlsxTypedCell;

export interface XlsxSheetSpec {
  readonly name: string;
  readonly rows: readonly (readonly XlsxCellInput[])[];
  readonly rtl?: boolean;
  readonly freezeHeader?: boolean;
  readonly autoFilter?: boolean;
  readonly colWidths?: readonly number[];
}

const STYLE_INDEX: Readonly<Record<XlsxStyleName, number>> = {
  text: 0,
  header: 1,
  textWrap: 2,
  integer: 3,
  decimal: 4,
  currency2: 5,
  currency3: 6,
  currency0: 7,
  currency2Income: 8,
  currency2Expense: 9,
  currency3Income: 10,
  currency3Expense: 11,
  currency0Income: 12,
  currency0Expense: 13,
  date: 14,
  percent: 15,
  totalLabel: 16,
  totalCurrency2: 17,
};

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    // Strip illegal XML 1.0 control chars except tab/lf/cr
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

/**
 * Neutralizes spreadsheet formula injection (`E15`) on user-controlled text values without
 * altering genuine numeric cells (which are encoded separately as `<v>` numbers).
 */
export function sanitizeSpreadsheetText(raw: string): string {
  if (!raw) return '';
  const first = raw.charAt(0);
  if (first === '=' || first === '+' || first === '-' || first === '@' || first === '\t' || first === '\r') {
    return `'${raw}`;
  }
  return raw;
}

/** Converts an ISO `YYYY-MM-DD` local date to an Excel 1900 serial date integer. */
export function isoDateToExcelSerial(isoDate: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const utcMs = Date.UTC(y, mo - 1, d);
  const excelEpochMs = Date.UTC(1899, 11, 30);
  return Math.round((utcMs - excelEpochMs) / 86_400_000);
}

/** Helper to construct a real numeric currency cell from integer minor units. */
export function xlsxCurrencyCell(
  minor: number,
  minorUnit: number,
  tone: 'default' | 'income' | 'expense' = 'default',
): XlsxTypedCell {
  const factor = Math.pow(10, minorUnit);
  const major = minor / factor;
  let style: XlsxStyleName;
  if (minorUnit === 3) {
    style = tone === 'income' ? 'currency3Income' : tone === 'expense' ? 'currency3Expense' : 'currency3';
  } else if (minorUnit === 0) {
    style = tone === 'income' ? 'currency0Income' : tone === 'expense' ? 'currency0Expense' : 'currency0';
  } else {
    style = tone === 'income' ? 'currency2Income' : tone === 'expense' ? 'currency2Expense' : 'currency2';
  }
  return { kind: 'number', value: major, style };
}

/** Helper to construct a real Excel serial date cell (`YYYY-MM-DD`). */
export function xlsxDateCell(isoDate: string | null | undefined): XlsxTypedCell {
  if (!isoDate) return { kind: 'string', value: '' };
  const serial = isoDateToExcelSerial(isoDate);
  if (serial === null) return { kind: 'string', value: isoDate };
  return { kind: 'date', value: serial, style: 'date' };
}

export function xlsxPercentCell(ratioDecimal: number): XlsxTypedCell {
  return { kind: 'number', value: ratioDecimal, style: 'percent' };
}

export function xlsxDecimalCell(value: number): XlsxTypedCell {
  return { kind: 'number', value, style: 'decimal' };
}

export function xlsxIntCell(value: number): XlsxTypedCell {
  return { kind: 'number', value: Math.round(value), style: 'integer' };
}

export function xlsxWrapTextCell(value: string): XlsxTypedCell {
  return { kind: 'string', value, style: 'textWrap' };
}

function colIndexToLetter(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function sanitizeSheetName(name: string, used: Set<string>): string {
  let cleaned = name.replace(/[\\/*?:[\]]/g, ' ').trim().slice(0, 31) || 'Sheet';
  if (!used.has(cleaned)) {
    used.add(cleaned);
    return cleaned;
  }
  for (let i = 2; i < 99; i += 1) {
    const suffix = `_${i}`;
    const candidate = `${cleaned.slice(0, 31 - suffix.length)}${suffix}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
  return cleaned;
}

function estimateDisplayLength(cell: XlsxCellInput): number {
  if (cell === null || cell === undefined) return 0;
  if (typeof cell === 'number') return String(cell).length + 2;
  if (typeof cell === 'string') return Math.min(44, cell.length + 2);
  if (cell.kind === 'date') return 12;
  if (cell.kind === 'number') return String(cell.value).length + 4;
  return Math.min(44, String(cell.value).length + 2);
}

function buildWorksheetXml(spec: XlsxSheetSpec): string {
  const rows = spec.rows;
  const maxCols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const freezeHeader = spec.freezeHeader !== false && rows.length > 0;
  const autoFilter = spec.autoFilter !== false && rows.length > 0 && maxCols > 0;

  // Compute column widths cleanly from header + sample of first 250 rows
  const widths = new Array<number>(maxCols).fill(11);
  const sampleLimit = Math.min(rows.length, 250);
  for (let rIdx = 0; rIdx < sampleLimit; rIdx += 1) {
    const row = rows[rIdx]!;
    for (let cIdx = 0; cIdx < row.length; cIdx += 1) {
      const len = estimateDisplayLength(row[cIdx]);
      if (len > widths[cIdx]!) widths[cIdx] = len;
    }
  }
  const colsXmlParts: string[] = [];
  for (let cIdx = 0; cIdx < maxCols; cIdx += 1) {
    const w = spec.colWidths?.[cIdx] ?? Math.max(11, Math.min(46, widths[cIdx]! + 3));
    colsXmlParts.push(`<col min="${cIdx + 1}" max="${cIdx + 1}" width="${w}" customWidth="1"/>`);
  }

  const rowXmlParts: string[] = [];
  for (let rIdx = 0; rIdx < rows.length; rIdx += 1) {
    const row = rows[rIdx]!;
    const rowNum = rIdx + 1;
    const isHeader = rIdx === 0;
    const cellParts: string[] = [];

    for (let cIdx = 0; cIdx < row.length; cIdx += 1) {
      const raw = row[cIdx];
      if (raw === null || raw === undefined) continue;
      const ref = `${colIndexToLetter(cIdx)}${rowNum}`;

      if (typeof raw === 'number') {
        if (!Number.isFinite(raw)) continue;
        const sIdx = isHeader ? STYLE_INDEX.header : Number.isInteger(raw) ? STYLE_INDEX.integer : STYLE_INDEX.decimal;
        cellParts.push(`<c r="${ref}" s="${sIdx}"><v>${raw}</v></c>`);
      } else if (typeof raw === 'string') {
        const sIdx = isHeader ? STYLE_INDEX.header : STYLE_INDEX.text;
        const safe = isHeader ? raw : sanitizeSpreadsheetText(raw);
        cellParts.push(`<c r="${ref}" t="inlineStr" s="${sIdx}"><is><t xml:space="preserve">${escapeXml(safe)}</t></is></c>`);
      } else if (raw.kind === 'number' || raw.kind === 'date') {
        const numVal = Number(raw.value);
        if (!Number.isFinite(numVal)) continue;
        const sIdx = STYLE_INDEX[raw.style ?? (raw.kind === 'date' ? 'date' : 'decimal')];
        cellParts.push(`<c r="${ref}" s="${sIdx}"><v>${numVal}</v></c>`);
      } else {
        const sIdx = isHeader ? STYLE_INDEX.header : STYLE_INDEX[raw.style ?? 'text'];
        const safe = isHeader ? String(raw.value) : sanitizeSpreadsheetText(String(raw.value));
        cellParts.push(`<c r="${ref}" t="inlineStr" s="${sIdx}"><is><t xml:space="preserve">${escapeXml(safe)}</t></is></c>`);
      }
    }

    const rowHeightAttr = isHeader ? ' ht="22" customHeight="1"' : '';
    rowXmlParts.push(`<row r="${rowNum}"${rowHeightAttr}>${cellParts.join('')}</row>`);
  }

  const rtlAttr = spec.rtl ? ' rightToLeft="1"' : '';
  const paneXml = freezeHeader
    ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
    : '';
  const sheetViewsXml = `<sheetViews><sheetView workbookViewId="0"${rtlAttr}>${paneXml}</sheetView></sheetViews>`;
  const colsXml = colsXmlParts.length > 0 ? `<cols>${colsXmlParts.join('')}</cols>` : '';
  const lastCol = maxCols > 0 ? colIndexToLetter(maxCols - 1) : 'A';
  const autoFilterXml = autoFilter ? `<autoFilter ref="A1:${lastCol}${Math.max(1, rows.length)}"/>` : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${sheetViewsXml}
  <sheetFormatPr defaultRowHeight="18"/>
  ${colsXml}
  <sheetData>${rowXmlParts.join('')}</sheetData>
  ${autoFilterXml}
</worksheet>`;
}

/**
 * Builds a standards-compliant OpenXML `styles.xml` including:
 * - Mandatory `none` + `gray125` built-in fills plus ShiftWallet teal header & subtle subtotal fills
 * - `<cellStyles><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` (zero openpyxl warnings!)
 * - Explicit `numFmts` for 2-dec (EGP/USD), 3-dec (KWD), 0-dec (JPY), Excel dates, percentages, and decimals
 */
function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="6">
    <numFmt numFmtId="164" formatCode="#,##0.00"/>
    <numFmt numFmtId="165" formatCode="#,##0.000"/>
    <numFmt numFmtId="166" formatCode="#,##0"/>
    <numFmt numFmtId="167" formatCode="yyyy-mm-dd"/>
    <numFmt numFmtId="168" formatCode="0.0%"/>
    <numFmt numFmtId="169" formatCode="0.00"/>
  </numFmts>
  <fonts count="5">
    <font><sz val="11"/><color rgb="FF111827"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF047857"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFB91C1C"/><name val="Calibri"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F766E"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="18">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
    <xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="169" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="164" fontId="3" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
    <xf numFmtId="164" fontId="4" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
    <xf numFmtId="165" fontId="3" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
    <xf numFmtId="165" fontId="4" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
    <xf numFmtId="166" fontId="3" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
    <xf numFmtId="166" fontId="4" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
    <xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="168" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;
}

/**
 * Generates a production-grade OpenXML `.xlsx` workbook (zero external deps beyond `fflate`)
 * with real numeric cells, Excel serial dates, valid default style, AutoFilter, Freeze Panes,
 * dynamic column widths, RTL sheet support, and formula-injection sanitization.
 */
export function buildStyledXlsxWorkbook(sheets: readonly XlsxSheetSpec[]): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const usedNames = new Set<string>();
  const normalizedSheets = sheets.map((s) => ({
    ...s,
    name: sanitizeSheetName(s.name, usedNames),
  }));

  const overrideEntries = normalizedSheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('');

  files['[Content_Types].xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${overrideEntries}
</Types>`);

  files['_rels/.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`);

  const sheetDefs = normalizedSheets
    .map(
      (s, i) =>
        `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
    )
    .join('');

  files['xl/workbook.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${sheetDefs}</sheets>
</workbook>`);

  const sheetRels = normalizedSheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join('');

  files['xl/_rels/workbook.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheetRels}
  <Relationship Id="rId${normalizedSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`);

  files['xl/styles.xml'] = strToU8(buildStylesXml());

  for (let i = 0; i < normalizedSheets.length; i += 1) {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(buildWorksheetXml(normalizedSheets[i]!));
  }

  return zipSync(files, { level: 6 });
}
