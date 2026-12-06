export type VoiceIntent = "nearby" | "directions" | "research" | "chat";

/**
 * 7.9: Routes spoken transcripts to existing ChaiGPT capabilities and flags
 * consequential actions for spoken confirmation.
 */
export function routeVoiceCommand(transcript: string): {
  intent: VoiceIntent;
  needsSpokenConfirmation: boolean;
} {
  const clean = transcript.trim().toLowerCase();
  const needsSpokenConfirmation = /\b(delete|remove|revoke|send|publish)\b/.test(clean);
  if (/\b(near me|nearby|coffee|restaurant)\b/.test(clean)) {
    return { intent: "nearby", needsSpokenConfirmation };
  }
  if (/\b(directions|route|navigate|trip)\b/.test(clean)) {
    return { intent: "directions", needsSpokenConfirmation };
  }
  if (/\b(research|latest|news|stock|cricket)\b/.test(clean)) {
    return { intent: "research", needsSpokenConfirmation };
  }
  return { intent: "chat", needsSpokenConfirmation };
}
