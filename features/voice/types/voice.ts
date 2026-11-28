export type VoiceState =
  | "IDLE"
  | "LISTENING"
  | "TRANSCRIBING"
  | "THINKING"
  | "SPEAKING"
  | "INTERRUPTING"
  | "ERROR";

export type VoiceLanguageCode = "en-IN" | "hi-IN" | "en-US";

export interface VoicePersonality {
  id: string;
  name: string;
  description: string;
  rate: number;
  pitch: number;
  languages: VoiceLanguageCode[];
}

export const VOICE_PERSONALITIES: VoicePersonality[] = [
  {
    id: "natural",
    name: "Natural",
    description: "Balanced, conversational delivery",
    rate: 1.0,
    pitch: 1.0,
    languages: ["en-IN", "hi-IN", "en-US"],
  },
  {
    id: "friendly",
    name: "Friendly",
    description: "Warm and approachable",
    rate: 1.05,
    pitch: 1.08,
    languages: ["en-IN", "hi-IN", "en-US"],
  },
  {
    id: "professional",
    name: "Professional",
    description: "Clear and composed",
    rate: 0.98,
    pitch: 0.96,
    languages: ["en-IN", "en-US"],
  },
  {
    id: "calm",
    name: "Calm",
    description: "Slower, relaxed pacing",
    rate: 0.88,
    pitch: 0.94,
    languages: ["en-IN", "hi-IN", "en-US"],
  },
  {
    id: "energetic",
    name: "Energetic",
    description: "Expressive and upbeat",
    rate: 1.15,
    pitch: 1.1,
    languages: ["en-IN", "en-US"],
  },
];

export interface VoicePreferences {
  personalityId: string;
  language: VoiceLanguageCode;
  autoListen: boolean;
  ttsEnabled: boolean;
}

export const DEFAULT_VOICE_PREFERENCES: VoicePreferences = {
  personalityId: "natural",
  language: "en-IN",
  autoListen: false,
  ttsEnabled: true,
};
