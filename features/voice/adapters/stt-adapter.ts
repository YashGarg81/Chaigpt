import type { VoiceLanguageCode } from "../types/voice";

export interface SttCallbacks {
  onStart?: () => void;
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (message: string) => void;
  onEnd: () => void;
}

export async function probeMicrophoneAccess(): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    return { ok: true };
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    return { ok: true };
  } catch (err: unknown) {
    const name = (err as { name?: string } | null)?.name ?? "";
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return { ok: false, reason: "No microphone device found. Connect a microphone and click Retry." };
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
      return { ok: false, reason: "Microphone is already in use by another application." };
    }
    if (name === "OverconstrainedError") {
      return { ok: false, reason: "Requested microphone constraints are unavailable." };
    }
    if (name === "SecurityError") {
      return { ok: false, reason: "Microphone access blocked by browser security policy." };
    }
    return {
      ok: false,
      reason:
        "Microphone permission denied (Chrome site settings or Windows Privacy → Microphone). Allow access and click Retry.",
    };
  }
}

type SpeechRecognitionCtor = new () => {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onstart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

export function isSttSupported(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export function createSttSession(language: VoiceLanguageCode, callbacks: SttCallbacks) {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) {
    callbacks.onError("Speech recognition is not supported in this browser.");
    return null;
  }

  const recognition = new Ctor();
  recognition.lang = language;
  recognition.interimResults = true;
  recognition.continuous = false;

  let lastFinal = "";
  let active = true;

  const detach = () => {
    active = false;
    recognition.onstart = null;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
  };

  recognition.onstart = () => {
    if (!active) return;
    callbacks.onStart?.();
  };

  recognition.onresult = (event) => {
    if (!active) return;
    let interim = "";
    let finalText = "";
    for (let i = 0; i < event.results.length; i++) {
      const res = event.results[i];
      const transcript = res[0]?.transcript ?? "";
      if (res.isFinal) {
        finalText += transcript;
      } else {
        interim += transcript;
      }
    }
    const clean = (s: string) => s.replace(/<\/?s>/gi, "").replace(/\s+/g, " ").trim();
    const cleanedInterim = clean(interim);
    if (cleanedInterim) callbacks.onInterim(cleanedInterim);
    const trimmedFinal = clean(finalText);
    if (trimmedFinal && trimmedFinal !== lastFinal) {
      lastFinal = trimmedFinal;
      callbacks.onFinal(trimmedFinal);
    }
  };

  recognition.onerror = (event) => {
    if (!active) return;
    if (event.error === "not-allowed") {
      callbacks.onError(
        "Microphone permission denied. Click the site-info icon in Chrome's address bar → Microphone → Allow, then click Retry."
      );
    } else if (event.error === "service-not-allowed") {
      callbacks.onError(
        "Browser speech recognition service is unavailable or blocked. You can continue using text chat."
      );
    } else if (event.error === "audio-capture") {
      callbacks.onError("No microphone detected or microphone is in use by another app.");
    } else if (event.error === "network") {
      callbacks.onError("Speech recognition service/network error. Please try again.");
    } else if (event.error === "language-not-supported") {
      callbacks.onError(`Selected language (${language}) is not supported by this browser's speech engine.`);
    } else if (event.error !== "aborted" && event.error !== "no-speech") {
      callbacks.onError(`Speech recognition error: ${event.error}`);
    }
  };

  recognition.onend = () => {
    if (!active) return;
    callbacks.onEnd();
  };

  return {
    start: () => recognition.start(),
    stop: () => recognition.stop(),
    abort: () => {
      detach();
      try {
        recognition.abort();
      } catch {
        // ignore
      }
    },
  };
}
