"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeftIcon, FileAudioIcon, SearchIcon, UploadCloudIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface RecordingItem {
  id: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number | null;
  detectedLanguage: string | null;
  processingStatus: string;
  createdAt: string;
}

export function AudioWorkspace() {
  const [recordings, setRecordings] = useState<RecordingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [dragging, setDragging] = useState(false);

  const loadRecordings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/audio/recordings");
      if (!res.ok) throw new Error("Failed to load recordings");
      const data = (await res.json()) as { recordings: RecordingItem[] };
      setRecordings(data.recordings ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load recordings");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/audio/recordings")
      .then(async (res) => {
        if (!res.ok) throw new Error("Failed to load recordings");
        return (await res.json()) as { recordings: RecordingItem[] };
      })
      .then((data) => {
        if (active) setRecordings(data.recordings ?? []);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load recordings");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleUpload = async (file: File) => {
    setUploading(true);
    setUploadError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/audio/upload", { method: "POST", body: form });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || "Upload failed");
      }
      await loadRecordings();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const filtered = recordings.filter((r) =>
    r.originalFilename.toLowerCase().includes(search.trim().toLowerCase())
  );

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Audio Intelligence</h1>
          <p className="text-sm text-muted-foreground">
            Upload recordings for transcription, translation, summaries, and grounded Q&amp;A.
          </p>
        </div>
        <Link
          href="/"
          className="inline-flex h-8 items-center rounded-md border px-3 text-sm font-medium hover:bg-muted"
        >
          <ArrowLeftIcon className="mr-2 size-4" />
          Back to Chat
        </Link>
      </div>

      <Card
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const file = e.dataTransfer.files?.[0];
          if (file) void handleUpload(file);
        }}
        className={dragging ? "border-primary bg-primary/5" : ""}
      >
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <UploadCloudIcon className="size-5" />
            Upload Audio Recording
          </CardTitle>
          <CardDescription>
            Supported formats: MP3, WAV, M4A, AAC, OGG, FLAC, WebM (max 25 MB).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed p-6 text-center hover:bg-muted/40">
            <span className="text-sm font-medium">
              {uploading ? "Uploading audio..." : "Drag & drop an audio file here, or click to browse"}
            </span>
            <input
              type="file"
              accept=".mp3,.wav,.m4a,.aac,.ogg,.flac,.webm,audio/*"
              className="hidden"
              disabled={uploading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleUpload(file);
                e.target.value = "";
              }}
            />
          </label>
          {uploadError && <p className="text-sm text-destructive">{uploadError}</p>}
        </CardContent>
      </Card>

      <div className="space-y-4">
        <div className="relative">
          <SearchIcon className="text-muted-foreground absolute top-2.5 left-3 size-4" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search recordings..."
            className="pl-9"
            aria-label="Search recordings"
          />
        </div>

        {loading && <p className="text-sm text-muted-foreground">Loading recordings...</p>}
        {error && (
          <div className="flex items-center gap-3 text-sm text-destructive">
            <span>{error}</span>
            <Button size="sm" variant="outline" onClick={() => void loadRecordings()}>
              Retry
            </Button>
          </div>
        )}

        {!loading && !error && filtered.length === 0 && (
          <Card>
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              No audio recordings yet. Upload a file above to get started.
            </CardContent>
          </Card>
        )}

        <div className="grid gap-3">
          {filtered.map((rec) => (
            <Link
              key={rec.id}
              href={`/audio/${rec.id}`}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 transition-colors hover:bg-muted/40"
            >
              <div className="flex items-center gap-3">
                <FileAudioIcon className="text-muted-foreground size-5 shrink-0" />
                <div>
                  <p className="font-medium">{rec.originalFilename}</p>
                  <p className="text-xs text-muted-foreground">
                    {(rec.sizeBytes / 1024).toFixed(1)} KB
                    {rec.durationSeconds ? ` • ${rec.durationSeconds}s` : ""}
                    {rec.detectedLanguage ? ` • ${rec.detectedLanguage}` : ""}
                    {` • ${new Date(rec.createdAt).toLocaleDateString()}`}
                  </p>
                </div>
              </div>
              <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium">
                {rec.processingStatus}
              </span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
