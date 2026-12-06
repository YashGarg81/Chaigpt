"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDownIcon, ChevronUpIcon, MicIcon, MicOffIcon, SquareIcon, Volume2Icon, VolumeXIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { createSttSession, isSttSupported, probeMicrophoneAccess } from "../adapters/stt-adapter";
import { SpeechQueue } from "../adapters/tts-adapter";
import {
  DEFAULT_VOICE_PREFERENCES,
  VOICE_PERSONALITIES,
  type VoiceLanguageCode,
  type VoiceState,
} from "../types/voice";

interface VoiceConversationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSendTranscript: (text: string) => void;
  isStreaming: boolean;
  lastAssistantText?: string;
  onStopGeneration: () => void;
}

export function VoiceConversationDialog({
  open,
  onOpenChange,
  onSendTranscript,
  isStreaming,
  lastAssistantText,
  onStopGeneration,
}: VoiceConversationDialogProps) {
  const [voiceState, setVoiceState] = useState<VoiceState>("IDLE");
  const [language, setLanguage] = useState<VoiceLanguageCode>(DEFAULT_VOICE_PREFERENCES.language);
  const [personalityId, setPersonalityId] = useState<string>(DEFAULT_VOICE_PREFERENCES.personalityId);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [muted, setMuted] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [minimized, setMinimized] = useState(false);

  const sttRef = useRef<ReturnType<typeof createSttSession>>(null);
  const ttsQueueRef = useRef(new SpeechQueue());
  const prevStreamingRef = useRef(false);
  const sessionIdRef = useRef(0);
  const submittedSessionRef = useRef<number | null>(null);

  const personality =
    VOICE_PERSONALITIES.find((p) => p.id === personalityId) ?? VOICE_PERSONALITIES[0];

  const stopAll = useCallback(() => {
    sessionIdRef.current += 1;
    sttRef.current?.abort();
    sttRef.current = null;
    ttsQueueRef.current.interrupt();
    if (isStreaming) onStopGeneration();
    setVoiceState("IDLE");
  }, [isStreaming, onStopGeneration]);

  useEffect(() => {
    if (!open) {
      sessionIdRef.current += 1;
      sttRef.current?.abort();
      sttRef.current = null;
      ttsQueueRef.current.interrupt();
    }
  }, [open]);

  useEffect(() => {
    const ttsQueue = ttsQueueRef.current;
    return () => {
      sessionIdRef.current += 1;
      sttRef.current?.abort();
      sttRef.current = null;
      ttsQueue.interrupt();
    };
  }, []);

  useEffect(() => {
    if (prevStreamingRef.current && !isStreaming && open && ttsEnabled && lastAssistantText) {
      ttsQueueRef.current.speak({
        text: lastAssistantText,
        language,
        personality,
        onStart: () => setVoiceState("SPEAKING"),
        onDone: () => setVoiceState("IDLE"),
      });
    }
    prevStreamingRef.current = isStreaming;
  }, [isStreaming, open, ttsEnabled, lastAssistantText, language, personality]);

  const startListening = async () => {
    setError(null);
    if (!isSttSupported()) {
      setVoiceState("ERROR");
      setError("Speech recognition is not supported in this browser. Please use text chat.");
      return;
    }
    if (muted) return;
    const currentSessionId = ++sessionIdRef.current;
    sttRef.current?.abort();
    sttRef.current = null;
    ttsQueueRef.current.interrupt();
    setTranscript("");

    const probe = await probeMicrophoneAccess();
    if (sessionIdRef.current !== currentSessionId) return;
    if (!probe.ok) {
      setVoiceState("ERROR");
      setError(probe.reason);
      return;
    }

    sttRef.current = createSttSession(language, {
      onStart: () => {
        if (sessionIdRef.current !== currentSessionId) return;
        setVoiceState("LISTENING");
      },
      onInterim: (text) => {
        if (sessionIdRef.current !== currentSessionId) return;
        setVoiceState("TRANSCRIBING");
        setTranscript(text);
      },
      onFinal: (text) => {
        if (sessionIdRef.current !== currentSessionId) return;
        if (submittedSessionRef.current === currentSessionId) return;
        submittedSessionRef.current = currentSessionId;
        setTranscript(text);
        setVoiceState("THINKING");
        onSendTranscript(text);
      },
      onError: (msg) => {
        if (sessionIdRef.current !== currentSessionId) return;
        setVoiceState("ERROR");
        setError(msg);
      },
      onEnd: () => {
        if (sessionIdRef.current !== currentSessionId) return;
        setVoiceState((prev) => (prev === "LISTENING" || prev === "TRANSCRIBING" ? "IDLE" : prev));
      },
    });
    try {
      sttRef.current?.start();
    } catch (err) {
      // start() can throw synchronously (already started, permission revoked).
      sttRef.current?.abort();
      sttRef.current = null;
      setVoiceState("ERROR");
      setError(
        err instanceof Error
          ? err.message
          : "Could not start speech recognition. Please try again."
      );
    }
  };

  const handleInterrupt = () => {
    setVoiceState("INTERRUPTING");
    ttsQueueRef.current.interrupt();
    if (isStreaming) onStopGeneration();
    setVoiceState("IDLE");
  };

  if (!open) return null;

  return (
    <aside
      aria-label="Voice Conversation"
      className="fixed right-4 bottom-4 z-50 w-[min(24rem,calc(100vw-2rem))] rounded-xl border bg-background/95 p-4 shadow-xl backdrop-blur"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">Voice Conversation</h2>
          <p className="text-xs text-muted-foreground">
            State: <span className="font-medium">{isStreaming ? "THINKING" : voiceState === "THINKING" ? "IDLE" : voiceState}</span>
          </p>
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => setMinimized((m) => !m)}
            aria-label={minimized ? "Restore voice panel" : "Minimize voice panel"}
          >
            {minimized ? <ChevronUpIcon className="size-4" /> : <ChevronDownIcon className="size-4" />}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => {
              stopAll();
              onOpenChange(false);
            }}
            aria-label="End voice conversation"
          >
            <XIcon className="size-4" />
          </Button>
        </div>
      </div>

      {!minimized && (
        <div className="mt-3 space-y-3">
          <p className="text-[11px] text-muted-foreground">
            Browser speech recognition may send audio to your browser vendor&apos;s speech service. ChaiGPT does not store audio recordings.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Select value={language} onValueChange={(v) => setLanguage(v as VoiceLanguageCode)}>
              <SelectTrigger aria-label="Voice language">
                <SelectValue placeholder="Language" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="en-IN">English / Hinglish (IN)</SelectItem>
                <SelectItem value="hi-IN">Hindi (हिन्दी)</SelectItem>
                <SelectItem value="en-US">English (US)</SelectItem>
              </SelectContent>
            </Select>

            <Select value={personalityId} onValueChange={(v) => { if (v) setPersonalityId(v); }}>
              <SelectTrigger aria-label="Voice personality">
                <SelectValue placeholder="Personality" />
              </SelectTrigger>
              <SelectContent>
                {VOICE_PERSONALITIES.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="min-h-16 rounded-lg border bg-muted/40 p-3 text-sm">
            {error ? (
              <p className="text-destructive">{error}</p>
            ) : transcript ? (
              <p>{transcript}</p>
            ) : (
              <p className="text-muted-foreground">
                {voiceState === "LISTENING"
                  ? "Listening..."
                  : voiceState === "THINKING"
                  ? "Thinking..."
                  : voiceState === "SPEAKING"
                  ? "Speaking response..."
                  : "Press the microphone button to speak."}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3">
            <Button
              type="button"
              size="lg"
              variant={voiceState === "LISTENING" ? "destructive" : "default"}
              onClick={voiceState === "LISTENING" ? () => sttRef.current?.stop() : startListening}
              disabled={muted}
              aria-label="Toggle microphone"
            >
              {voiceState === "LISTENING" ? <SquareIcon className="mr-2 size-4" /> : <MicIcon className="mr-2 size-4" />}
              {voiceState === "LISTENING"
                ? "Stop Listening"
                : voiceState === "ERROR"
                ? "Retry"
                : "Speak"}
            </Button>

            {(voiceState === "SPEAKING" || isStreaming) && (
              <Button type="button" variant="outline" onClick={handleInterrupt}>
                Interrupt AI
              </Button>
            )}

            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? "Unmute microphone" : "Mute microphone"}
            >
              {muted ? <MicOffIcon className="size-4" /> : <MicIcon className="size-4" />}
            </Button>

            <Button
              type="button"
              variant={ttsEnabled ? "secondary" : "outline"}
              size="sm"
              onClick={() => {
                if (ttsEnabled) ttsQueueRef.current.interrupt();
                setTtsEnabled((t) => !t);
              }}
              aria-label={ttsEnabled ? "Response mode: Speak" : "Response mode: Text Only"}
            >
              {ttsEnabled ? <Volume2Icon className="mr-1.5 size-4" /> : <VolumeXIcon className="mr-1.5 size-4" />}
              {ttsEnabled ? "Speak" : "Text Only"}
            </Button>
          </div>
        </div>
      )}
    </aside>
  );
}
