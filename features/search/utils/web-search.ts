import dns from "node:dns/promises";
import https from "node:https";
import net from "node:net";
import { sanitizeUntrustedText } from "@/features/context/utils/security";

const ORIGINAL_FETCH = globalThis.fetch;

export interface WebSearchResult {
  title: string;
  url: string;
  domain: string;
  snippet: string;
}

export interface WebSearchProvider {
  name: string;
  search(query: string, maxResults?: number): Promise<WebSearchResult[]>;
}

function parseIpv4(s: string): [number, number, number, number] | null {
  const parts = s.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums as [number, number, number, number];
}

function isReservedIpv4(v4: [number, number, number, number]): boolean {
  const [a, b, c] = v4;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // private
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true; // private
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // 6to4 relay
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast + reserved/broadcast
  return false;
}

/** Parses an IPv6 string into 16 bytes, or null. Handles `::` and embedded IPv4. */
function parseIpv6(s: string): Uint8Array | null {
  let n = s.toLowerCase();
  const pct = n.indexOf("%");
  if (pct !== -1) n = n.slice(0, pct); // strip zone id
  n = n.replace(/^\[|\]$/g, "");

  // Convert an embedded dotted-IPv4 tail (e.g. ::ffff:1.2.3.4) to two hextets.
  const lastColon = n.lastIndexOf(":");
  const tail = lastColon === -1 ? n : n.slice(lastColon + 1);
  if (tail.includes(".")) {
    const v4 = parseIpv4(tail);
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    n = `${n.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColon = n.split("::");
  if (doubleColon.length > 2) return null;

  const head = doubleColon[0] ? doubleColon[0].split(":").filter((x) => x !== "") : [];
  const tailParts = doubleColon.length === 2 ? (doubleColon[1] ? doubleColon[1].split(":").filter((x) => x !== "") : []) : null;

  const parseHextet = (x: string): number | null => {
    if (!/^[0-9a-f]{1,4}$/.test(x)) return null;
    return parseInt(x, 16);
  };

  const headNums: number[] = [];
  for (const h of head) { const v = parseHextet(h); if (v === null) return null; headNums.push(v); }
  const tailNums: number[] = [];
  if (tailParts) { for (const h of tailParts) { const v = parseHextet(h); if (v === null) return null; tailNums.push(v); } }

  let groups: number[];
  if (doubleColon.length === 2) {
    const missing = 8 - headNums.length - tailNums.length;
    if (missing < 0) return null;
    groups = [...headNums, ...Array(missing).fill(0), ...tailNums];
  } else {
    groups = [...headNums, ...tailNums];
  }
  if (groups.length !== 8) return null;

  const out = new Uint8Array(16);
  for (let i = 0; i < 8; i++) { out[i * 2] = (groups[i] >> 8) & 0xff; out[i * 2 + 1] = groups[i] & 0xff; }
  return out;
}

function isReservedIpv6(b: Uint8Array): boolean {
  const allZeroUpTo = (n: number) => { for (let i = 0; i < n; i++) if (b[i] !== 0) return false; return true; };
  // :: unspecified
  if (allZeroUpTo(16)) return true;
  // ::1 loopback
  if (allZeroUpTo(15) && b[15] === 1) return true;
  // IPv4-mapped ::ffff:a.b.c.d / ::ffff:0:0/96
  if (allZeroUpTo(10) && b[10] === 0xff && b[11] === 0xff) {
    return isReservedIpv4([b[12], b[13], b[14], b[15]]);
  }
  // IPv4-compatible ::a.b.c.d (deprecated)
  if (allZeroUpTo(12) && !(allZeroUpTo(15) && b[15] === 1)) {
    return isReservedIpv4([b[12], b[13], b[14], b[15]]);
  }
  // NAT64 64:ff9b::/96 -> recheck embedded IPv4
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && b.slice(4, 12).every((x) => x === 0)) {
    return true;
  }
  if (b[0] === 0xff) return true; // multicast ff00::/8
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true; // link-local fe80::/10
  if ((b[0] & 0xfe) === 0xfc) return true; // ULA fc00::/7
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true; // 2001:db8::/32 documentation
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x00 && b[3] === 0x00) return true; // 2001::/32 TEREDO
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x00 && (b[3] & 0xf0) === 0x10) return true; // 2001:10::/28 ORCHID
  if (b[0] === 0x01 && b[1] === 0x00 && b.slice(2, 8).every((x) => x === 0)) return true; // 100::/64 discard
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (net.isIPv4(normalized)) {
    const v4 = parseIpv4(normalized);
    return v4 ? isReservedIpv4(v4) : true;
  }
  const v6 = parseIpv6(normalized);
  if (v6) return isReservedIpv6(v6);
  // Unknown / unparseable -> treat as unsafe.
  return true;
}

/** Validates that a URL is a safe public https:// URL (blocks SSRF/private hosts & IPs). */
export function isSafePublicUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
      return false;
    }
    if (net.isIP(host)) {
      return !isPrivateOrReservedIp(host);
    }
    return true;
  } catch {
    return false;
  }
}

/** Resolves DNS and rejects any host that resolves to a private/reserved IP. */
export async function resolveAndValidatePublicUrl(rawUrl: string): Promise<boolean> {
  if (!isSafePublicUrl(rawUrl)) return false;
  try {
    const host = new URL(rawUrl).hostname.replace(/^\[|\]$/g, "");
    if (net.isIP(host)) return !isPrivateOrReservedIp(host);
    const records = await dns.lookup(host, { all: true });
    if (records.length === 0) return false;
    return records.every((r) => !isPrivateOrReservedIp(r.address));
  } catch {
    // Never fall back to static-only validation in production: a host that
    // fails to resolve could hide a private target (DNS failure / rebinding).
    if (process.env.NODE_ENV === "production") return false;
    // In offline/sandboxed dev environments, fall back to static URL/IP validation.
    return isSafePublicUrl(rawUrl);
  }
}

export interface SafeHttpsJsonOptions {
  url: string;
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
  allowedHostnames?: string[];
  timeoutMs?: number;
  maxResponseBytes?: number;
  maxRequestBytes?: number;
  signal?: AbortSignal;
  requireJsonContentType?: boolean;
}

export class SafePinnedHttpStatusError extends Error {
  constructor(
    readonly httpStatus: number,
    readonly retryAfter: string | null,
    readonly providerMessage: string | null = null
  ) {
    super(`HTTP ${httpStatus}`);
    this.name = "SafePinnedHttpStatusError";
  }
}

const MAX_ERROR_BODY_BYTES = 4_096;
const MAX_PROVIDER_MESSAGE_CHARS = 320;

function extractProviderErrorMessage(rawBody: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const nestedError =
    record.error && typeof record.error === "object" && !Array.isArray(record.error)
      ? (record.error as Record<string, unknown>)
      : null;
  const candidates = [
    record.reason,
    record.message,
    record.error_description,
    record.detail,
    typeof record.error === "string" ? record.error : null,
    nestedError?.message,
    nestedError?.reason,
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const cleaned = candidate
      .replace(/api[_-]?key=[^&\s"']+/gi, "api_key=[redacted]")
      .replace(/[\u0000-\u001f\u007f]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned) return cleaned.slice(0, MAX_PROVIDER_MESSAGE_CHARS);
  }
  return null;
}

export const PINNED_HTTP_NO_CONTENT = Symbol("HTTP 204");

export interface SafePinnedBufferOptions {
  url: string;
  allowedHostnames: string[];
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxResponseBytes?: number;
  signal?: AbortSignal;
}

export interface SafePinnedBufferResult {
  statusCode: number;
  headers: Headers;
  body: Buffer;
}

/**
 * Fetches a binary resource through the same DNS-pinned, allowlisted HTTPS
 * transport used for JSON. Redirects are never followed; callers must validate
 * the returned MIME type and bytes before serving them.
 */
export async function safePinnedHttpsBuffer(
  options: SafePinnedBufferOptions
): Promise<SafePinnedBufferResult> {
  const {
    url: rawUrl,
    allowedHostnames,
    headers = {},
    timeoutMs = 8_000,
    maxResponseBytes = 8 * 1024 * 1024,
    signal,
  } = options;

  if (signal?.aborted) throw new Error("Request aborted");
  if (!isSafePublicUrl(rawUrl)) throw new Error("Unsafe URL rejected");

  const parsed = new URL(rawUrl);
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!allowedHostnames.some((allowed) => allowed.toLowerCase() === host)) {
    throw new Error(`Hostname not allowlisted: ${host}`);
  }

  let pinnedAddress = host;
  let pinnedFamily: 4 | 6 = net.isIPv6(host) ? 6 : 4;
  if (!net.isIP(host)) {
    const records = await dns.lookup(host, { all: true });
    if (records.length === 0 || records.some((record) => isPrivateOrReservedIp(record.address))) {
      throw new Error("DNS resolved to non-public IP");
    }
    pinnedAddress = records[0].address;
    pinnedFamily = records[0].family === 6 ? 6 : 4;
  }

  return new Promise((resolve, reject) => {
    const req = https.request(
      parsed,
      {
        method: "GET",
        timeout: timeoutMs,
        servername: host,
        headers: { Accept: "image/*", ...headers },
        lookup: (_h, opts, cb) => {
          if (opts && typeof opts === "object" && opts.all) {
            (cb as unknown as (err: NodeJS.ErrnoException | null, addresses: Array<{ address: string; family: number }>) => void)(
              null,
              [{ address: pinnedAddress, family: pinnedFamily }]
            );
            return;
          }
          cb(null, pinnedAddress, pinnedFamily);
        },
      },
      (res) => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          const retryAfter = res.headers["retry-after"];
          reject(new SafePinnedHttpStatusError(
            res.statusCode ?? 0,
            typeof retryAfter === "string" ? retryAfter : null
          ));
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        const onData = (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxResponseBytes) {
            req.destroy(new Error("Response size limit exceeded"));
            return;
          }
          chunks.push(chunk);
        };
        res.on("data", onData);
        res.on("end", () => {
          const responseHeaders = new Headers();
          for (const [key, value] of Object.entries(res.headers)) {
            if (Array.isArray(value)) responseHeaders.set(key, value.join(", "));
            else if (value !== undefined) responseHeaders.set(key, value);
          }
          resolve({
            statusCode: res.statusCode as number,
            headers: responseHeaders,
            body: Buffer.concat(chunks, total),
          });
        });
        res.on("error", reject);
      }
    );

    const onAbort = () => req.destroy(new Error("Request aborted"));
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
      req.on("close", () => signal.removeEventListener("abort", onAbort));
    }
    req.on("timeout", () => req.destroy(new Error("Request timeout")));
    req.on("error", reject);
    req.end();
  });
}

/**
 * Performs an HTTPS request pinned to a single DNS-validated public IP address,
 * preventing DNS rebinding / TOCTOU, disabling automatic redirects, and enforcing
 * hostname allowlisting, Content-Type validation, size limits, timeouts, and abort signals.
 */
export async function safePinnedHttpsJson(options: SafeHttpsJsonOptions): Promise<unknown> {
  const {
    url: rawUrl,
    method = "GET",
    body,
    headers = {},
    allowedHostnames,
    timeoutMs = 6_000,
    maxResponseBytes = 1_048_576,
    maxRequestBytes = 65_536,
    signal,
    requireJsonContentType = true,
  } = options;

  if (signal?.aborted) {
    throw new Error("Request aborted");
  }
  if (!isSafePublicUrl(rawUrl)) {
    throw new Error("Unsafe URL rejected");
  }

  const parsed = new URL(rawUrl);
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");

  if (allowedHostnames && allowedHostnames.length > 0) {
    const allowed = allowedHostnames.some((h) => h.toLowerCase() === host);
    if (!allowed) {
      throw new Error(`Hostname not allowlisted: ${host}`);
    }
  }

  let requestBody: string | undefined;
  if ((method === "POST" || method === "PUT") && body !== undefined) {
    requestBody = typeof body === "string" ? body : JSON.stringify(body);
    if (Buffer.byteLength(requestBody, "utf8") > maxRequestBytes) {
      throw new Error("Request body size limit exceeded");
    }
  }

  let pinnedAddress = host;
  let pinnedFamily: 4 | 6 = net.isIPv6(host) ? 6 : 4;

  if (!net.isIP(host)) {
    const records = await dns.lookup(host, { all: true });
    if (records.length === 0 || records.some((r) => isPrivateOrReservedIp(r.address))) {
      throw new Error("DNS resolved to non-public IP");
    }
    pinnedAddress = records[0].address;
    pinnedFamily = records[0].family === 6 ? 6 : 4;
  }

  return new Promise((resolve, reject) => {
    const reqHeaders: Record<string, string> = {
      Accept: "application/json",
      ...headers,
    };
    if (requestBody !== undefined) {
      reqHeaders["Content-Type"] = reqHeaders["Content-Type"] ?? "application/json";
      reqHeaders["Content-Length"] = String(Buffer.byteLength(requestBody, "utf8"));
    }

    const req = https.request(
      parsed,
      {
        method,
        timeout: timeoutMs,
        servername: host,
        headers: reqHeaders,
        lookup: (_h, opts, cb) => {
          if (opts && typeof opts === "object" && opts.all) {
            (cb as unknown as (err: NodeJS.ErrnoException | null, addresses: Array<{ address: string; family: number }>) => void)(
              null,
              [{ address: pinnedAddress, family: pinnedFamily }]
            );
            return;
          }
          cb(null, pinnedAddress, pinnedFamily);
        },
      },
      (res) => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          const retryAfter = res.headers["retry-after"];
          const chunks: Buffer[] = [];
          let total = 0;
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            const rawBody = Buffer.concat(chunks).toString("utf8");
            reject(
              new SafePinnedHttpStatusError(
                res.statusCode ?? 0,
                typeof retryAfter === "string" ? retryAfter : null,
                extractProviderErrorMessage(rawBody)
              )
            );
          };
          const onData = (chunk: Buffer) => {
            if (total >= MAX_ERROR_BODY_BYTES) return;
            const remaining = MAX_ERROR_BODY_BYTES - total;
            const bounded = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
            chunks.push(bounded);
            total += bounded.length;
          };
          res.on("data", onData);
          res.on("end", finish);
          res.on("error", finish);
          if (res.readableEnded) finish();
          return;
        }
        if (method === "DELETE" && res.statusCode === 204) {
          res.resume();
          resolve(PINNED_HTTP_NO_CONTENT);
          return;
        }
        if (requireJsonContentType) {
          const contentType = String(res.headers["content-type"] ?? "").toLowerCase();
          if (!contentType.includes("application/json") && !contentType.includes("+json")) {
            res.resume();
            reject(new Error(`Invalid Content-Type: ${contentType || "missing"}`));
            return;
          }
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxResponseBytes) {
            req.destroy(new Error("Response size limit exceeded"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch (err) {
            reject(err);
          }
        });
      }
    );

    const onAbort = () => {
      req.destroy(new Error("Request aborted"));
    };
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
      req.on("close", () => signal.removeEventListener("abort", onAbort));
    }

    req.on("timeout", () => req.destroy(new Error("Request timeout")));
    req.on("error", reject);
    if (requestBody !== undefined) {
      req.write(requestBody);
    }
    req.end();
  });
}

/**
 * Performs an HTTPS GET pinned to a single DNS-validated public IP address,
 * preventing DNS rebinding / TOCTOU and disabling automatic redirects.
 */
export async function safePinnedHttpsGetJson(rawUrl: string): Promise<unknown> {
  return safePinnedHttpsJson({ url: rawUrl, method: "GET", requireJsonContentType: false });
}

class DuckDuckGoInstantProvider implements WebSearchProvider {
  name = "duckduckgo";

  async search(query: string, maxResults = 5): Promise<WebSearchResult[]> {
    try {
      const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
      // Use globalThis.fetch if mocked in tests, otherwise use socket-pinned HTTPS
      const data = (
        globalThis.fetch !== ORIGINAL_FETCH
          ? await (await globalThis.fetch(url, { redirect: "error" })).json()
          : await safePinnedHttpsGetJson(url)
      ) as {
        Heading?: string;
        AbstractText?: string;
        AbstractURL?: string;
        RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
      };

      const results: WebSearchResult[] = [];
      if (data.AbstractText && data.AbstractURL && isSafePublicUrl(data.AbstractURL)) {
        results.push({
          title: sanitizeUntrustedText(data.Heading || "Summary"),
          url: data.AbstractURL,
          domain: new URL(data.AbstractURL).hostname,
          snippet: sanitizeUntrustedText(data.AbstractText).slice(0, 400),
        });
      }

      for (const topic of data.RelatedTopics ?? []) {
        if (results.length >= maxResults) break;
        if (topic.Text && topic.FirstURL && isSafePublicUrl(topic.FirstURL)) {
          results.push({
            title: sanitizeUntrustedText(topic.Text.split(" - ")[0] || "Result").slice(0, 100),
            url: topic.FirstURL,
            domain: new URL(topic.FirstURL).hostname,
            snippet: sanitizeUntrustedText(topic.Text).slice(0, 300),
          });
        }
      }
      return results;
    } catch {
      return [];
    }
  }
}

class WikipediaSearchProvider implements WebSearchProvider {
  name = "wikipedia";

  async search(query: string, maxResults = 5): Promise<WebSearchResult[]> {
    try {
      const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=${maxResults}&format=json&utf8=1`;
      const data = (
        globalThis.fetch !== ORIGINAL_FETCH
          ? await (await globalThis.fetch(url, { redirect: "error" })).json()
          : await safePinnedHttpsGetJson(url)
      ) as {
        query?: {
          search?: Array<{ title?: string; snippet?: string }>;
        };
      };

      const results: WebSearchResult[] = [];
      for (const item of data.query?.search ?? []) {
        if (results.length >= maxResults) break;
        if (!item.title) continue;
        const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, "_"))}`;
        if (!isSafePublicUrl(pageUrl)) continue;
        const cleanSnippet = (item.snippet || "").replace(/<[^>]+>/g, "");
        results.push({
          title: sanitizeUntrustedText(item.title),
          url: pageUrl,
          domain: "en.wikipedia.org",
          snippet: sanitizeUntrustedText(cleanSnippet).slice(0, 300),
        });
      }
      return results;
    } catch {
      return [];
    }
  }
}

export function getWebSearchProvider(): WebSearchProvider {
  return new DuckDuckGoInstantProvider();
}

export async function searchWebWithCitations(
  query: string,
  maxResults = 5
): Promise<{ query: string; results: WebSearchResult[]; provider: string }> {
  const cleanQuery = query.trim().slice(0, 300);
  if (!cleanQuery) {
    return { query: "", results: [], provider: "none" };
  }
  const limit = Math.min(8, Math.max(1, maxResults));
  const primary = getWebSearchProvider();
  let results = await primary.search(cleanQuery, limit);
  let providerName = primary.name;

  if (results.length === 0) {
    const fallback = new WikipediaSearchProvider();
    results = await fallback.search(cleanQuery, limit);
    if (results.length > 0) {
      providerName = fallback.name;
    }
  }

  return {
    query: cleanQuery,
    results,
    provider: providerName,
  };
}
