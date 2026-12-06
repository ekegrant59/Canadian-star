export type CsvCellValue = string | number | boolean | Date | null | undefined;

const FORMULA_TRIGGER_RE = /^[\t\r ]*[=+\-@]|^[\t\r]/;

/**
 * Escapes a single CSV cell according to RFC 4180 and neutralizes spreadsheet
 * formula injection (=, +, -, @, tab, CR) on untrusted string values.
 */
export function escapeCsvCell(value: CsvCellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';

  const raw = String(value);
  const safe = FORMULA_TRIGGER_RE.test(raw) ? `'${raw}` : raw;
  const needsQuotes = /[",\r\n]/.test(safe) || safe !== raw;

  if (!needsQuotes) return safe;
  return `"${safe.replaceAll('"', '""')}"`;
}

/**
 * Builds a UTF-8 CSV document with BOM (for Excel compatibility with accented
 * characters) and RFC 4180 CRLF line endings.
 */
export function buildCsv(
  headers: readonly string[],
  rows: readonly (readonly CsvCellValue[])[],
): string {
  const lines = [
    headers.map((header) => escapeCsvCell(header)).join(','),
    ...rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
