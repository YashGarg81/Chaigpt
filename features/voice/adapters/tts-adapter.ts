import type { VoiceLanguageCode, VoicePersonality } from "../types/voice";
import { splitIntoSpeechSentences } from "../utils/speech-text";

export function isTtsSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function getAvailableVoices(language?: VoiceLanguageCode): SpeechSynthesisVoice[] {
  if (!isTtsSupported()) return [];
  const voices = window.speechSynthesis.getVoices();
  if (!language) return voices;
  const prefix = language.split("-")[0]?.toLowerCase() ?? "";
  const matching = voices.filter((v) => v.lang.toLowerCase().startsWith(prefix));
  return matching.length > 0 ? matching : voices;
}

export class SpeechQueue {
  private generationId = 0;

  interrupt(): void {
    this.generationId += 1;
    if (isTtsSupported()) {
      window.speechSynthesis.cancel();
    }
  }

  speak(params: {
    text: string;
    language: VoiceLanguageCode;
    personality: VoicePersonality;
    onStart?: () => void;
    onDone?: () => void;
  }): number {
    this.interrupt();
    const currentGen = this.generationId;
    const sentences = splitIntoSpeechSentences(params.text);

    if (!isTtsSupported() || sentences.length === 0) {
      params.onDone?.();
      return currentGen;
    }

    params.onStart?.();
    let completed = 0;

    for (const sentence of sentences) {
      const utterance = new SpeechSynthesisUtterance(sentence);
      utterance.lang = params.language;
      utterance.rate = params.personality.rate;
      utterance.pitch = params.personality.pitch;
      utterance.onend = () => {
        if (this.generationId !== currentGen) return;
        completed += 1;
        if (completed >= sentences.length) {
          params.onDone?.();
        }
      };
      utterance.onerror = () => {
        if (this.generationId !== currentGen) return;
        completed += 1;
        if (completed >= sentences.length) {
          params.onDone?.();
        }
      };
      window.speechSynthesis.speak(utterance);
    }

    return currentGen;
  }
}
