import { assertPublicResearchUrl } from "./url-safety";

const MAX_BYTES = 1_500_000;
const USER_AGENT = "ChaiGPT-Research/1.0 (+https://chait-gpt.example/research)";

function stripHtml(html: string): string {
  return html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim();
}

export async function fetchResearchSource(rawUrl: string, signal?: AbortSignal) {
  let url = await assertPublicResearchUrl(rawUrl);
  for (let redirect = 0; redirect < 4; redirect++) {
    const response = await fetch(url, { signal, redirect: "manual", headers: { "user-agent": USER_AGENT, accept: "text/html,application/pdf;q=0.9,text/plain;q=0.8" } });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new Error("Redirect without a location");
      url = await assertPublicResearchUrl(new URL(location, url).toString());
      continue;
    }
    if (!response.ok) throw new Error(`Source unavailable (${response.status})`);
    const length = Number(response.headers.get("content-length") ?? 0);
    if (length > MAX_BYTES) throw new Error("Source exceeds size limit");
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Source body unavailable");
    const chunks: Uint8Array[] = []; let total = 0;
    while (true) { const part = await reader.read(); if (part.done) break; total += part.value.byteLength; if (total > MAX_BYTES) throw new Error("Source exceeds size limit"); chunks.push(part.value); }
    const text = new TextDecoder().decode(Buffer.concat(chunks));
    const contentType = response.headers.get("content-type") ?? "";
    const extractedText = contentType.includes("html") ? stripHtml(text) : text.replace(/\s+/g, " ").trim();
    return { url: url.toString(), title: extractedText.slice(0, 160) || url.hostname, extractedText: extractedText.slice(0, 100_000), status: "fetched" as const };
  }
  throw new Error("Too many redirects");
}
