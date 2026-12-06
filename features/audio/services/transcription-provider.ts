export interface TranscriptionSegment {
  speakerLabel: string | null;
  startTime: number;
  endTime: number;
  text: string;
}

export interface TranscriptionResult {
  language: string;
  text: string;
  segments: TranscriptionSegment[];
  durationSeconds: number | null;
  providerName: string;
}

export interface AudioTranscriptionProvider {
  readonly name: string;
  readonly supportsDiarization: boolean;
  readonly supportsLanguageDetection: boolean;
  isConfigured(): boolean;
  transcribe(params: {
    bytes: Uint8Array;
    filename: string;
    mimeType: string;
    language?: string;
  }): Promise<TranscriptionResult>;
}

export class ProviderNotConfiguredError extends Error {
  readonly code = "PROVIDER_NOT_CONFIGURED";
  constructor(message = "No audio transcription provider API key is configured.") {
    super(message);
  }
}

export class WhisperCompatibleProvider implements AudioTranscriptionProvider {
  readonly name = "openai-whisper";
  readonly supportsDiarization = false;
  readonly supportsLanguageDetection = true;

  isConfigured(): boolean {
    return Boolean(process.env.OPENAI_API_KEY?.trim());
  }

  async transcribe(params: {
    bytes: Uint8Array;
    filename: string;
    mimeType: string;
    language?: string;
  }): Promise<TranscriptionResult> {
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) {
      throw new ProviderNotConfiguredError();
    }

    const form = new FormData();
    const copy = new Uint8Array(params.bytes);
    form.append("file", new Blob([copy], { type: params.mimeType }), params.filename);
    form.append("model", "whisper-1");
    form.append("response_format", "verbose_json");
    if (params.language && params.language !== "auto") {
      form.append("language", params.language);
    }

    const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(120_000),
    });

    if (!res.ok) {
      throw new Error(`Transcription provider failed with status ${res.status}`);
    }

    const json = (await res.json()) as {
      language?: string;
      text?: string;
      duration?: number;
      segments?: Array<{ start: number; end: number; text: string }>;
    };

    return {
      language: json.language || params.language || "en",
      text: (json.text || "").trim(),
      durationSeconds: typeof json.duration === "number" ? Math.round(json.duration) : null,
      providerName: this.name,
      segments: (json.segments ?? []).map((s) => ({
        speakerLabel: null,
        startTime: s.start,
        endTime: s.end,
        text: s.text.trim(),
      })),
    };
  }
}

export class OpenRouterAudioProvider implements AudioTranscriptionProvider {
  readonly name = "openrouter-gemini-audio";
  readonly supportsDiarization = false;
  readonly supportsLanguageDetection = true;

  isConfigured(): boolean {
    return Boolean(process.env.OPENROUTER_API_KEY?.trim());
  }

  async transcribe(params: {
    bytes: Uint8Array;
    filename: string;
    mimeType: string;
    language?: string;
  }): Promise<TranscriptionResult> {
    const apiKey = process.env.OPENROUTER_API_KEY?.trim();
    if (!apiKey) {
      throw new ProviderNotConfiguredError();
    }

    const ext = params.filename.split(".").pop()?.toLowerCase() || "mp3";
    const format = ["mp3", "wav", "aac", "ogg", "flac", "m4a", "webm"].includes(ext) ? ext : "mp3";
    const base64 = Buffer.from(params.bytes).toString("base64");
    const langHint =
      params.language && params.language !== "auto"
        ? ` The spoken language is ${params.language}.`
        : " Detect the spoken language automatically.";

    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash",
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: `Transcribe this audio accurately with punctuation.${langHint} Return ONLY the verbatim transcript text.`,
              },
              {
                type: "input_audio",
                input_audio: { data: base64, format },
              },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(120_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`OpenRouter audio transcription failed (${res.status}): ${errText.slice(0, 200)}`);
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = json.choices?.[0]?.message?.content?.trim() || "";

    return {
      language: params.language && params.language !== "auto" ? params.language : "auto",
      text,
      durationSeconds: null,
      providerName: this.name,
      segments: text ? [{ speakerLabel: null, startTime: 0, endTime: 0, text }] : [],
    };
  }
}

export function getAudioTranscriptionProvider(): AudioTranscriptionProvider {
  const whisper = new WhisperCompatibleProvider();
  if (whisper.isConfigured()) return whisper;
  const openrouter = new OpenRouterAudioProvider();
  if (openrouter.isConfigured()) return openrouter;
  return whisper;
}
