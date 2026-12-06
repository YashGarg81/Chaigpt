import {
  MAX_CSV_ROWS,
  parseCsv,
  type CsvTable,
} from "./csv-parser";

export interface CsvColumnSummary {
  name: string;
  type: "number" | "string" | "empty";
  missingCount: number;
  min?: number;
  max?: number;
  mean?: number;
  sum?: number;
}

export interface CsvAnalysisResult {
  rowCount: number;
  columnCount: number;
  columns: CsvColumnSummary[];
  truncated: boolean;
}

const MAX_ANALYZED_ROWS = MAX_CSV_ROWS;

/**
 * Neutralizes spreadsheet formula-injection prefixes (`=`, `+`, `@`, and a
 * non-numeric `-`), including after leading whitespace/control characters.
 *
 * Numeric literals such as `-5` or `-.5` are left intact so legitimate negative
 * values are not corrupted.
 */
export function sanitizeCsvCell(value: string): string {
  const destuffed = value.replace(/^[\s\u0000-\u001f]+/, "").trim();
  if (!destuffed) return destuffed;

  if (/^[=+@]/.test(destuffed)) {
    return `'${destuffed}`;
  }
  if (destuffed.startsWith("-") && !/^-(\d|\.\d)/.test(destuffed)) {
    return `'${destuffed}`;
  }
  return destuffed;
}

function isNumeric(value: string): boolean {
  if (!value) return false;
  const num = Number(value);
  return Number.isFinite(num);
}

/**
 * Deterministic CSV dataset analyzer.
 * Computes row/column counts, missing values, and numeric statistics
 * without executing any code or relying on model arithmetic.
 */
export function analyzeCsvDataset(csvText: string): CsvAnalysisResult {
  const table = parseCsv(csvText, sanitizeCsvCell, MAX_ANALYZED_ROWS);

  if (table.columnCount === 0) {
    return { rowCount: 0, columnCount: 0, columns: [], truncated: false };
  }

  const columns: CsvColumnSummary[] = table.headers.map((name, colIdx) => {
    let missingCount = 0;
    const nums: number[] = [];
    let hasString = false;

    for (const row of table.rows) {
      const raw = row[colIdx] ?? "";
      if (!raw) {
        missingCount++;
        continue;
      }
      if (isNumeric(raw)) {
        nums.push(Number(raw));
      } else {
        hasString = true;
      }
    }

    if (nums.length > 0 && !hasString) {
      const sum = nums.reduce((a, b) => a + b, 0);
      return {
        name,
        type: "number",
        missingCount,
        min: Math.min(...nums),
        max: Math.max(...nums),
        mean: Number((sum / nums.length).toFixed(4)),
        sum: Number(sum.toFixed(4)),
      };
    }

    return {
      name,
      type: hasString ? "string" : "empty",
      missingCount,
    };
  });

  return {
    rowCount: table.rowCount,
    columnCount: table.columnCount,
    columns,
    truncated: table.truncated,
  };
}

/** W4: bounded, formula-neutralized table for rendering uploaded CSV data. */
export function buildCsvTable(csvText: string, maxRows = 100): CsvTable {
  return parseCsv(csvText, sanitizeCsvCell, maxRows);
}

export const MAX_CHART_POINTS = 50;

export interface CsvChartSpec {
  labelHeader: string;
  valueHeader: string;
  points: Array<{ label: string; value: number }>;
  truncated: boolean;
}

/**
 * W4: Picks a deterministic chart from CSV data — first non-empty string
 * column as the category axis and the first fully numeric column as the value
 * axis. Returns null when the dataset has no usable numeric series so the UI
 * shows the table alone instead of an empty chart.
 */
export function buildCsvChartSpec(
  table: CsvTable,
  analysis: CsvAnalysisResult = analyzeCsvDataset(
    [table.headers.join(","), ...table.rows.map((r) => r.join(","))].join("\n")
  )
): CsvChartSpec | null {
  const numericCol = analysis.columns.findIndex((c) => c.type === "number");
  if (numericCol === -1) return null;

  const labelCol = analysis.columns.findIndex(
    (c, idx) => idx !== numericCol && c.type === "string"
  );

  const points: Array<{ label: string; value: number }> = [];
  for (const row of table.rows) {
    const raw = row[numericCol] ?? "";
    if (!isNumeric(raw)) continue;
    const label =
      labelCol === -1
        ? `Row ${points.length + 1}`
        : row[labelCol] || `Row ${points.length + 1}`;
    points.push({ label, value: Number(raw) });
  }

  if (points.length === 0) return null;

  return {
    labelHeader: labelCol === -1 ? "Row" : table.headers[labelCol],
    valueHeader: table.headers[numericCol] ?? "Value",
    points: points.slice(0, MAX_CHART_POINTS),
    truncated: points.length > MAX_CHART_POINTS,
  };
}
