export interface ExportableSegment {
  speakerLabel?: string | null;
  startTime: number;
  endTime: number;
  text: string;
}

function pad(n: number, width = 2): string {
  return String(Math.floor(n)).padStart(width, "0");
}

function formatTimestamp(seconds: number, sep: "," | "."): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  // L1: work in integer ms to avoid `ms === 1000` overflow.
  const totalMs = Math.round(safe * 1000);
  const hrs = Math.floor(totalMs / 3_600_000);
  const mins = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}${sep}${pad(ms, 3)}`;
}

/** L1: escape VTT/SRT text; strip newlines from speaker labels. */
function escapeCueText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r\n?/g, " ")
    .replace(/\n/g, " ");
}

function sanitizeSpeaker(label: string): string {
  return label.replace(/[\r\n<>&]/g, " ").trim().slice(0, 100);
}

export function exportTranscriptTxt(segments: ExportableSegment[]): string {
  return segments
    .map((s) => (s.speakerLabel ? `${s.speakerLabel}: ${s.text}` : s.text))
    .join("\n");
}

export function exportTranscriptSrt(segments: ExportableSegment[]): string {
  return segments
    .map((s, i) => {
      const text = escapeCueText(s.text);
      const line = s.speakerLabel ? `[${sanitizeSpeaker(s.speakerLabel)}] ${text}` : text;
      const end = Math.max(s.startTime, s.endTime);
      return `${i + 1}\n${formatTimestamp(s.startTime, ",")} --> ${formatTimestamp(end, ",")}\n${line}`;
    })
    .join("\n\n");
}

export function exportTranscriptVtt(segments: ExportableSegment[]): string {
  const body = segments
    .map((s) => {
      const text = escapeCueText(s.text);
      // NOTE: WebVTT `<v Speaker>` tags are markup, so the label must be
      // sanitized separately and the cue text escaped.
      const line = s.speakerLabel ? `<v ${sanitizeSpeaker(s.speakerLabel)}>${text}</v>` : text;
      const end = Math.max(s.startTime, s.endTime);
      return `${formatTimestamp(s.startTime, ".")} --> ${formatTimestamp(end, ".")}\n${line}`;
    })
    .join("\n\n");
  return `WEBVTT\n\n${body}`;
}

export function exportTranscriptJson(params: {
  recordingId: string;
  language: string;
  segments: ExportableSegment[];
}): string {
  return JSON.stringify(params, null, 2);
}
