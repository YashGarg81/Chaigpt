"use client";

import * as React from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  analyzeCsvDataset,
  buildCsvChartSpec,
  buildCsvTable,
  type CsvAnalysisResult,
} from "@/features/analysis/utils/csv-analyzer";
import { Spinner } from "@/components/ui/spinner";

const MAX_TABLE_ROWS = 20;

const chartConfig = {
  value: { label: "Value", color: "var(--chart-1)" },
} satisfies ChartConfig;

interface PreviewPayload {
  text: string | null;
  textTruncated?: boolean;
  extractionError?: string | null;
}

/**
 * W4: Deterministic table + chart rendering for an uploaded CSV attachment.
 *
 * The CSV text is parsed and neutralized in the client (no HTML injection, no
 * formula evaluation) and rendered with the shared chart primitives.
 */
export function CsvAttachmentCard({
  attachmentId,
  name,
}: {
  attachmentId: string;
  name: string;
}) {
  const [state, setState] = React.useState<
    | { status: "loading" }
    | { status: "error"; error: string }
    | {
        status: "ready";
        table: ReturnType<typeof buildCsvTable>;
        analysis: CsvAnalysisResult;
        chart: ReturnType<typeof buildCsvChartSpec>;
        truncatedSource: boolean;
      }
  >({ status: "loading" });

  React.useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const res = await fetch(`/api/attachments/${attachmentId}?preview=1`);
        if (!res.ok) throw new Error("Could not load CSV data");
        const data = (await res.json()) as PreviewPayload;
        if (cancelled) return;
        if (!data.text?.trim()) {
          setState({
            status: "error",
            error:
              data.extractionError ||
              "No readable text was extracted from this CSV file.",
          });
          return;
        }
        const table = buildCsvTable(data.text, MAX_TABLE_ROWS);
        const analysis = analyzeCsvDataset(data.text);
        setState({
          status: "ready",
          table,
          analysis,
          chart: buildCsvChartSpec(table, analysis),
          truncatedSource: Boolean(data.textTruncated),
        });
      } catch (error) {
        if (cancelled) return;
        setState({
          status: "error",
          error:
            error instanceof Error ? error.message : "Could not load CSV data",
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [attachmentId]);

  return (
    <div className="mt-2 overflow-hidden rounded-xl border border-border/70 bg-background/60">
      <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
        <p className="truncate text-xs font-medium">CSV analysis — {name}</p>
        <a
          href={`/api/attachments/${attachmentId}`}
          className="shrink-0 text-xs text-primary underline-offset-2 hover:underline"
        >
          Download
        </a>
      </div>

      {state.status === "loading" ? (
        <div className="flex items-center gap-2 px-3 py-4 text-xs text-muted-foreground">
          <Spinner className="size-3.5" /> Analyzing data…
        </div>
      ) : state.status === "error" ? (
        <p role="alert" className="px-3 py-4 text-xs text-destructive">
          {state.error}
        </p>
      ) : (
        <div className="space-y-3 px-3 py-3">
          <p className="text-xs text-muted-foreground">
            {state.analysis.rowCount} rows · {state.analysis.columnCount} columns
            {state.analysis.truncated || state.truncatedSource
              ? " · showing the first rows only"
              : ""}
          </p>

          {state.analysis.columns.length > 0 ? (
            <ul className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
              {state.analysis.columns.slice(0, 6).map((col) => (
                <li key={col.name} className="truncate">
                  <span className="font-medium text-foreground">{col.name}</span>{" "}
                  · {col.type}
                  {col.type === "number"
                    ? ` · min ${col.min}, max ${col.max}, mean ${col.mean}`
                    : col.missingCount > 0
                      ? ` · ${col.missingCount} missing`
                      : ""}
                </li>
              ))}
            </ul>
          ) : null}

          {state.chart ? (
            <div>
              <p className="mb-1 text-xs font-medium">
                {state.chart.valueHeader} by {state.chart.labelHeader}
                {state.chart.truncated ? " (first 50 rows)" : ""}
              </p>
              <ChartContainer config={chartConfig} className="h-[180px] w-full">
                <BarChart data={state.chart.points} accessibilityLayer>
                  <CartesianGrid vertical={false} />
                  <XAxis
                    dataKey="label"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={6}
                    interval="preserveStartEnd"
                  />
                  <YAxis tickLine={false} axisLine={false} width={40} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Bar
                    dataKey="value"
                    fill="var(--color-value)"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ChartContainer>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              No numeric column was found, so only the table is shown.
            </p>
          )}

          {state.table.headers.length > 0 ? (
            <div className="max-h-64 overflow-auto rounded-lg border border-border/60">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-muted/40">
                  <tr>
                    {state.table.headers.map((header, i) => (
                      <th
                        key={`${header}-${i}`}
                        scope="col"
                        className="whitespace-nowrap px-2 py-1.5 font-medium"
                      >
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {state.table.rows.map((row, r) => (
                    <tr key={r} className="border-t border-border/40">
                      {row.map((cell, c) => (
                        <td
                          key={c}
                          className="whitespace-nowrap px-2 py-1.5 text-muted-foreground"
                        >
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

