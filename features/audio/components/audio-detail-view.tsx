"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeftIcon, DownloadIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

interface RecordingDetail {
  id: string;
  originalFilename: string;
  detectedLanguage: string | null;
  processingStatus: string;
  transcripts: Array<{ id: string; language: string; transcriptText: string; isOriginal: boolean }>;
  translations: Array<{ id: string; targetLanguage: string; translatedText: string }>;
  analyses: Array<{ id: string; analysisType: string; content: string }>;
  jobs: Array<{ id: string; status: string; progress: number; errorCode: string | null }>;
}

export function AudioDetailView({ recordingId }: { recordingId: string }) {
  const router = useRouter();
  const [recording, setRecording] = useState<RecordingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [targetLang, setTargetLang] = useState("Hindi");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadDetail = useCallback(async () => {
    try {
      const res = await fetch(`/api/audio/recordings/${recordingId}`);
      if (!res.ok) throw new Error("Failed to load recording");
      const data = (await res.json()) as RecordingDetail;
      setRecording(data);
      const orig = data.transcripts.find((t) => t.isOriginal) ?? data.transcripts[0];
      if (orig) setEditText(orig.transcriptText);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load recording");
    } finally {
      setLoading(false);
    }
  }, [recordingId]);

  useEffect(() => {
    let active = true;
    fetch(`/api/audio/recordings/${recordingId}`)
      .then(async (res) => {
        if (!res.ok) throw new Error("Failed to load recording");
        return (await res.json()) as RecordingDetail;
      })
      .then((data) => {
        if (!active) return;
        setRecording(data);
        const orig = data.transcripts.find((t) => t.isOriginal) ?? data.transcripts[0];
        if (orig) setEditText(orig.transcriptText);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load recording");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [recordingId]);

  const activeJob = recording?.jobs[0];
  useEffect(() => {
    if (!activeJob || (activeJob.status !== "QUEUED" && activeJob.status !== "PROCESSING")) return;
    const timer = setInterval(async () => {
      const res = await fetch(`/api/audio/jobs/${activeJob.id}`);
      if (res.ok) {
        const j = (await res.json()) as { status: string };
        if (j.status === "COMPLETED" || j.status === "FAILED") {
          void loadDetail();
        }
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [activeJob, loadDetail]);

  const origTranscript = recording?.transcripts.find((t) => t.isOriginal) ?? recording?.transcripts[0];

  if (loading) return <div className="p-8 text-sm text-muted-foreground">Loading recording...</div>;
  if (!recording) {
    return <div className="p-8 text-sm text-destructive">{error || "Recording not found"}</div>;
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            href="/audio"
            className="inline-flex h-8 items-center rounded-md border px-3 text-sm font-medium hover:bg-muted"
          >
            <ArrowLeftIcon className="mr-2 size-4" />
            All Recordings
          </Link>
          <div>
            <h1 className="text-xl font-semibold">{recording.originalFilename}</h1>
            <p className="text-xs text-muted-foreground">
              Status: {recording.processingStatus}
              {recording.detectedLanguage ? ` • Language: ${recording.detectedLanguage}` : ""}
            </p>
          </div>
        </div>
        <Button
          variant="destructive"
          size="sm"
          onClick={async () => {
            await fetch(`/api/audio/recordings/${recording.id}`, { method: "DELETE" });
            router.push("/audio");
          }}
        >
          <Trash2Icon className="mr-2 size-4" />
          Delete
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Transcription</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {error && <p className="text-sm text-destructive">{error}</p>}
          {!origTranscript ? (
            <div className="space-y-2">
              <Button
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  const res = await fetch("/api/audio/transcribe", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ recordingId: recording.id }),
                  });
                  if (!res.ok) {
                    const d = (await res.json()) as { error?: string };
                    setError(d.error || "Transcription failed");
                  }
                  await loadDetail();
                  setBusy(false);
                }}
              >
                Start Transcription
              </Button>
              {activeJob && (
                <p className="text-xs text-muted-foreground">
                  Job: {activeJob.status} ({activeJob.progress}%) {activeJob.errorCode ? `• ${activeJob.errorCode}` : ""}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <Textarea value={editText} onChange={(e) => setEditText(e.target.value)} rows={6} />
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  onClick={async () => {
                    await fetch(`/api/audio/recordings/${recording.id}/transcript`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ transcriptId: origTranscript.id, transcriptText: editText }),
                    });
                    await loadDetail();
                  }}
                >
                  Save Transcript
                </Button>
                {(["txt", "srt", "vtt", "json"] as const).map((fmt) => (
                  <a
                    key={fmt}
                    href={`/api/audio/recordings/${recording.id}/export?format=${fmt}`}
                    className="inline-flex h-8 items-center rounded-md border px-3 text-xs font-medium hover:bg-muted"
                  >
                    <DownloadIcon className="mr-1.5 size-3.5" />
                    {fmt.toUpperCase()}
                  </a>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {origTranscript && (
        <div className="grid gap-6 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Translate</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex gap-2">
                <Input value={targetLang} onChange={(e) => setTargetLang(e.target.value)} placeholder="Target language" />
                <Button
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    await fetch("/api/audio/translate", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ recordingId: recording.id, targetLanguage: targetLang }),
                    });
                    await loadDetail();
                    setBusy(false);
                  }}
                >
                  Translate
                </Button>
              </div>
              {recording.translations.map((tr) => (
                <div key={tr.id} className="rounded-md border p-3 text-sm">
                  <p className="mb-1 text-xs font-medium text-muted-foreground">{tr.targetLanguage}</p>
                  <p className="whitespace-pre-wrap">{tr.translatedText}</p>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">AI Summary &amp; Q&amp;A</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    await fetch(`/api/audio/recordings/${recording.id}/summarize`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ analysisType: "short_summary" }),
                    });
                    await loadDetail();
                    setBusy(false);
                  }}
                >
                  Summarize
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    await fetch(`/api/audio/recordings/${recording.id}/summarize`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ analysisType: "action_items" }),
                    });
                    await loadDetail();
                    setBusy(false);
                  }}
                >
                  Action Items
                </Button>
              </div>
              <div className="flex gap-2">
                <Input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask about this recording..." />
                <Button
                  disabled={busy || !question.trim()}
                  onClick={async () => {
                    setBusy(true);
                    const res = await fetch(`/api/audio/recordings/${recording.id}/ask`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ question }),
                    });
                    if (res.ok) {
                      const d = (await res.json()) as { answer: string };
                      setAnswer(d.answer);
                    }
                    setBusy(false);
                  }}
                >
                  Ask
                </Button>
              </div>
              {answer && <p className="rounded-md border p-3 text-sm">{answer}</p>}
              {recording.analyses.map((a) => (
                <div key={a.id} className="rounded-md border p-3 text-sm">
                  <p className="mb-1 text-xs font-medium text-muted-foreground">{a.analysisType}</p>
                  <p className="whitespace-pre-wrap">{a.content}</p>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
