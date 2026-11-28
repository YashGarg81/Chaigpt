"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface UsageStatus {
  used: number;
  limit: number;
  remaining: number;
  percentage: number;
  periodStart: string;
  resetAt: string;
  hasEstimated: boolean;
}

export function TokenUsageCard() {
  const [usage, setUsage] = useState<UsageStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/usage")
      .then(async (res) => {
        if (!res.ok) throw new Error("Failed to load token usage");
        return res.json() as Promise<UsageStatus>;
      })
      .then((data) => {
        if (active) setUsage(data);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Unavailable");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Token Usage & Quota</CardTitle>
        <CardDescription>
          30-day rolling token usage{usage?.hasEstimated ? " (includes estimated fallback)" : ""}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {loading && <p className="text-sm text-muted-foreground">Loading token usage...</p>}
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!loading && !error && usage && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-sm">
              <span>
                {usage.used.toLocaleString()} / {usage.limit.toLocaleString()} tokens
              </span>
              <span className="font-medium">{usage.percentage}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full bg-primary transition-all"
                style={{ width: `${Math.min(100, usage.percentage)}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>Remaining: {usage.remaining.toLocaleString()} tokens</span>
              <span>Resets: {new Date(usage.resetAt).toLocaleDateString()}</span>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
