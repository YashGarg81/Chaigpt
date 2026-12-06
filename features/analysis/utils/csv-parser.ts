/**
 * W4: Bounded CSV/TSV reader.
 *
 * Handles RFC 4180 quoting (embedded commas, escaped `""`, embedded newlines)
 * without executing anything or depending on a new parser package. All limits
 * are hard caps so a pathological file cannot exhaust memory or CPU.
 */

export const MAX_CSV_ROWS = 5_000;
export const MAX_CSV_COLUMNS = 64;
export const MAX_CSV_CELL_CHARS = 1_000;
export const MAX_CSV_INPUT_CHARS = 2_000_000;

export interface CsvTable {
  headers: string[];
  rows: string[][];
  rowCount: number;
  columnCount: number;
  truncated: boolean;
}

function splitRecords(text: string): string[][] {
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
      continue;
    }
    if (ch === ",") {
      row.push(field);
      field = "";
      continue;
    }
    if (ch === "\r") {
      if (text[i + 1] === "\n") i++;
      row.push(field);
      records.push(row);
      row = [];
      field = "";
      continue;
    }
    if (ch === "\n") {
      row.push(field);
      records.push(row);
      row = [];
      field = "";
      continue;
    }
    field += ch;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    records.push(row);
  }

  return records.filter((r) => r.some((cell) => cell.trim().length > 0));
}

/**
 * Parses CSV text into a bounded table.
 *
 * `sanitizeCell` is applied to every header and cell so downstream rendering
 * and exports can never treat spreadsheet formula prefixes as formulas.
 */
export function parseCsv(
  text: string,
  sanitizeCell: (value: string) => string = (v) => v,
  maxRows: number = MAX_CSV_ROWS
): CsvTable {
  const input = text.slice(0, MAX_CSV_INPUT_CHARS);
  const records = splitRecords(input);

  if (records.length === 0) {
    return {
      headers: [],
      rows: [],
      rowCount: 0,
      columnCount: 0,
      truncated: false,
    };
  }

  const headerRow = records[0].slice(0, MAX_CSV_COLUMNS);
  const headers = headerRow.map((h) =>
    sanitizeCell(h).slice(0, MAX_CSV_CELL_CHARS)
  );

  const bodyRecords = records.slice(1);
  const truncated = bodyRecords.length > maxRows;
  const rows = bodyRecords.slice(0, maxRows).map((record) => {
    const out: string[] = [];
    for (let c = 0; c < headers.length; c++) {
      out.push(sanitizeCell(record[c] ?? "").slice(0, MAX_CSV_CELL_CHARS));
    }
    return out;
  });

  return {
    headers,
    rows,
    rowCount: rows.length,
    columnCount: headers.length,
    truncated,
  };
}
