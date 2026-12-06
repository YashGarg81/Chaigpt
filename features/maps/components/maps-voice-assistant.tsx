"use client";

import { useEffect, useRef, useState } from "react";

interface MapsVoiceAssistantProps {
  onSearchQuery: (query: string) => void;
  onNearbySearch: () => void;
}

export function MapsVoiceAssistant({ onSearchQuery, onNearbySearch }: MapsVoiceAssistantProps) {
  const [listening, setListening] = useState(false);
  const [muted, setMuted] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const recognitionRef = useRef<{ stop?: () => void } | null>(null);
  const sessionIdRef = useRef(0);

  useEffect(() => {
    return () => {
      sessionIdRef.current += 1;
      recognitionRef.current?.stop?.();
      recognitionRef.current = null;
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  function speakResponse(text: string) {
    if (muted || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  }

  function handleCommand(raw: string) {
    const clean = raw.trim();
    if (!clean) return;
    setTranscript(clean);
    setError(null);
    if (/\bnearby\b/i.test(clean)) {
      setStatus("Running nearby search...");
      speakResponse("Searching nearby places.");
      onNearbySearch();
      return;
    }
    const query = clean.replace(/^(search|find|navigate to|directions to)\s+/i, "").trim();
    setStatus(`Searching for "${query}"...`);
    speakResponse(`Searching for ${query}.`);
    onSearchQuery(query);
  }

  function startListening() {
    setError(null);
    if (typeof window === "undefined") return;
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ??
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      setError("Browser speech recognition is unavailable. Use the text fallback below.");
      return;
    }

    const currentSessionId = ++sessionIdRef.current;
    recognitionRef.current?.stop?.();
    recognitionRef.current = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }

    try {
      const rec = new SpeechRec() as {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: (e: { error: string }) => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
      rec.lang = "en-US";
      rec.interimResults = false;
      rec.onresult = (e) => {
        if (sessionIdRef.current !== currentSessionId) return;
        const text = e.results[0]?.[0]?.transcript ?? "";
        handleCommand(text);
      };
      rec.onerror = (e) => {
        if (sessionIdRef.current !== currentSessionId) return;
        setError(`Microphone error: ${e.error}`);
        setListening(false);
      };
      rec.onend = () => {
        if (sessionIdRef.current !== currentSessionId) return;
        setListening(false);
      };
      recognitionRef.current = rec;
      setListening(true);
      setStatus("Listening...");
      rec.start();
    } catch {
      setError("Microphone permission denied or unavailable.");
      setListening(false);
    }
  }

  function stopListening() {
    recognitionRef.current?.stop?.();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setListening(false);
    setStatus("Stopped.");
  }

  return (
    <div className="rounded-lg border border-border bg-card p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground">Maps Voice Assistant</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={listening ? stopListening : startListening}
            className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"
          >
            {listening ? "Stop Voice" : "Voice Search"}
          </button>
          <button
            type="button"
            onClick={() => {
              setMuted((m) => {
                const next = !m;
                if (next && typeof window !== "undefined" && "speechSynthesis" in window) {
                  window.speechSynthesis.cancel();
                }
                return next;
              });
            }}
            aria-pressed={muted}
            className="rounded-md border border-border px-2 py-1 text-xs text-foreground"
          >
            {muted ? "Unmute" : "Mute"}
          </button>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleCommand(transcript);
        }}
        className="flex gap-1.5"
      >
        <input
          type="text"
          value={transcript}
          onChange={(e) => setTranscript(e.target.value)}
          placeholder="Voice command or text fallback (e.g. search India Gate)..."
          className="flex-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs text-foreground"
        />
        <button
          type="submit"
          className="rounded-md border border-border px-2.5 py-1 text-xs font-medium text-foreground"
        >
          Run
        </button>
      </form>

      {status && <p className="text-xs text-muted-foreground">{status}</p>}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
