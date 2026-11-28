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
  const safe = Math.max(0, seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}${sep}${pad(ms, 3)}`;
}

export function exportTranscriptTxt(segments: ExportableSegment[]): string {
  return segments
    .map((s) => (s.speakerLabel ? `${s.speakerLabel}: ${s.text}` : s.text))
    .join("\n");
}

export function exportTranscriptSrt(segments: ExportableSegment[]): string {
  return segments
    .map((s, i) => {
      const line = s.speakerLabel ? `[${s.speakerLabel}] ${s.text}` : s.text;
      return `${i + 1}\n${formatTimestamp(s.startTime, ",")} --> ${formatTimestamp(s.endTime, ",")}\n${line}`;
    })
    .join("\n\n");
}

export function exportTranscriptVtt(segments: ExportableSegment[]): string {
  const body = segments
    .map((s) => {
      const line = s.speakerLabel ? `<v ${s.speakerLabel}>${s.text}</v>` : s.text;
      return `${formatTimestamp(s.startTime, ".")} --> ${formatTimestamp(s.endTime, ".")}\n${line}`;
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
