import dns from "node:dns/promises";
import net from "node:net";

const privateV4 = /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/;
function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) return privateV4.test(ip) || ip === "0.0.0.0";
  if (net.isIPv6(ip)) {
    const value = ip.toLowerCase();
    return value === "::1" || value === "::" || value.startsWith("fc") || value.startsWith("fd") || value.startsWith("fe8") || value.startsWith("fe9") || value.startsWith("fea") || value.startsWith("feb");
  }
  return true;
}

export function normalizeResearchUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    if (url.port && !((url.protocol === "http:" && url.port === "80") || (url.protocol === "https:" && url.port === "443"))) return null;
    for (const key of [...url.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref)$/i.test(key)) url.searchParams.delete(key);
    url.hostname = url.hostname.toLowerCase();
    url.hash = "";
    return url.toString();
  } catch { return null; }
}

export async function assertPublicResearchUrl(raw: string): Promise<URL> {
  const normalized = normalizeResearchUrl(raw);
  if (!normalized) throw new Error("URL is not an allowed HTTP(S) URL");
  const url = new URL(normalized);
  if (isPrivateIp(url.hostname)) throw new Error("Private network URLs are not allowed");
  const records = await dns.lookup(url.hostname, { all: true, verbatim: true });
  if (!records.length || records.some((entry) => isPrivateIp(entry.address))) throw new Error("URL resolves to a private network");
  return url;
}
