import { describe, expect, it, spyOn } from "bun:test";
import { EventEmitter } from "node:events";
import https from "node:https";
import dns from "node:dns/promises";
import { safePinnedHttpsJson, searchWebWithCitations } from "@/features/search/utils/web-search";

function mockHttpsRequest(
  handler: (
    req: EventEmitter & { write: () => void; end: () => void; destroy: (err?: Error) => void },
    cb: (res: EventEmitter & { statusCode?: number; headers: Record<string, string>; resume: () => void }) => void
  ) => void
) {
  return spyOn(https, "request").mockImplementation(((_url: unknown, _opts: unknown, cb: (res: EventEmitter & { statusCode?: number; headers: Record<string, string>; resume: () => void }) => void) => {
    const req = new EventEmitter() as EventEmitter & {
      write: () => void;
      end: () => void;
      destroy: (err?: Error) => void;
    };
    req.write = () => {};
    req.destroy = (err?: Error) => {
      if (err) req.emit("error", err);
      req.emit("close");
    };
    req.end = () => handler(req, cb);
    return req as never;
  }) as never);
}

describe("Phase 0: SSRF Outbound HTTP Security Remediation", () => {
  it("rejects private, loopback, link-local, CGNAT, multicast, and reserved IPv4/IPv6 destinations", async () => {
    const blocked = [
      "https://0.0.0.0/test",
      "https://127.0.0.1/test",
      "https://10.0.0.1/test",
      "https://100.64.0.1/test",
      "https://172.16.0.1/test",
      "https://192.168.1.1/test",
      "https://169.254.169.254/latest/meta-data/",
      "https://224.0.0.1/multicast",
      "https://240.0.0.1/reserved",
      "https://[::]/unspecified",
      "https://[::1]/test",
      "https://[fe80::1]/test",
      "https://[fc00::1]/ula",
      "https://[fd00::1]/ula",
      "https://[ff02::1]/multicast",
      "https://[::ffff:127.0.0.1]/mapped-v4",
      "https://[::ffff:10.0.0.1]/mapped-v4",
    ];
    for (const url of blocked) {
      await expect(safePinnedHttpsJson({ url })).rejects.toThrow("Unsafe URL rejected");
    }
  });

  it("rejects unsafe POST destinations and oversized request bodies", async () => {
    await expect(
      safePinnedHttpsJson({
        url: "https://127.0.0.1/api",
        method: "POST",
        body: { ok: true },
      })
    ).rejects.toThrow("Unsafe URL rejected");

    await expect(
      safePinnedHttpsJson({
        url: "https://8.8.8.8/api",
        method: "POST",
        body: { data: "x".repeat(200) },
        maxRequestBytes: 64,
      })
    ).rejects.toThrow("Request body size limit exceeded");
  });

  it("enforces exact hostname allowlisting and rejects unallowlisted subdomains", async () => {
    await expect(
      safePinnedHttpsJson({
        url: "https://api.example.com/data",
        allowedHostnames: ["api.open-meteo.com"],
      })
    ).rejects.toThrow("Hostname not allowlisted: api.example.com");

    await expect(
      safePinnedHttpsJson({
        url: "https://sub.api.open-meteo.com/data",
        allowedHostnames: ["api.open-meteo.com"],
      })
    ).rejects.toThrow("Hostname not allowlisted: sub.api.open-meteo.com");
  });

  it("rejects DNS resolution returning mixed public/private IPs and DNS failures", async () => {
    const mixedSpy = spyOn(dns, "lookup").mockResolvedValueOnce([
      { address: "8.8.8.8", family: 4 },
      { address: "10.0.0.5", family: 4 },
    ] as never);
    try {
      await expect(
        safePinnedHttpsJson({ url: "https://rebind.example.com/data" })
      ).rejects.toThrow("DNS resolved to non-public IP");
    } finally {
      mixedSpy.mockRestore();
    }

    const failSpy = spyOn(dns, "lookup").mockRejectedValueOnce(new Error("ENOTFOUND"));
    try {
      await expect(
        safePinnedHttpsJson({ url: "https://missing.example.com/data" })
      ).rejects.toThrow("ENOTFOUND");
    } finally {
      failSpy.mockRestore();
    }
  });

  it("handles AbortSignal before request, during request, and after completion", async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      safePinnedHttpsJson({ url: "https://8.8.8.8/data", signal: preAborted.signal })
    ).rejects.toThrow("Request aborted");

    const midController = new AbortController();
    const midSpy = mockHttpsRequest(() => {
      midController.abort();
    });
    try {
      await expect(
        safePinnedHttpsJson({ url: "https://8.8.8.8/slow", signal: midController.signal })
      ).rejects.toThrow("Request aborted");
    } finally {
      midSpy.mockRestore();
    }
  });

  it("rejects redirects, invalid Content-Type, invalid JSON, oversized streaming responses, and timeouts", async () => {
    const redirectSpy = mockHttpsRequest((_req, cb) => {
      const res = new EventEmitter() as EventEmitter & { statusCode?: number; headers: Record<string, string>; resume: () => void };
      res.statusCode = 302;
      res.headers = { location: "https://127.0.0.1/" };
      res.resume = () => {};
      cb(res);
      res.emit("end");
    });
    try {
      await expect(safePinnedHttpsJson({ url: "https://8.8.8.8/redirect" })).rejects.toThrow("HTTP 302");
    } finally {
      redirectSpy.mockRestore();
    }

    const quotaSpy = mockHttpsRequest((_req, cb) => {
      const res = new EventEmitter() as EventEmitter & { statusCode?: number; headers: Record<string, string>; resume: () => void };
      res.statusCode = 429;
      res.headers = { "content-type": "application/json", "retry-after": "60" };
      res.resume = () => {};
      cb(res);
      res.emit("data", Buffer.from('{"reason":"quota exceeded"}'));
      res.emit("end");
    });
    try {
      await expect(safePinnedHttpsJson({ url: "https://8.8.8.8/quota" })).rejects.toMatchObject({
        httpStatus: 429,
        retryAfter: "60",
        providerMessage: "quota exceeded",
      });
    } finally {
      quotaSpy.mockRestore();
    }

    const ctSpy = mockHttpsRequest((_req, cb) => {
      const res = new EventEmitter() as EventEmitter & { statusCode?: number; headers: Record<string, string>; resume: () => void };
      res.statusCode = 200;
      res.headers = { "content-type": "text/html" };
      res.resume = () => {};
      cb(res);
    });
    try {
      await expect(safePinnedHttpsJson({ url: "https://8.8.8.8/html" })).rejects.toThrow("Invalid Content-Type: text/html");
    } finally {
      ctSpy.mockRestore();
    }

    const jsonSpy = mockHttpsRequest((_req, cb) => {
      const res = new EventEmitter() as EventEmitter & { statusCode?: number; headers: Record<string, string>; resume: () => void };
      res.statusCode = 200;
      res.headers = { "content-type": "application/json" };
      res.resume = () => {};
      cb(res);
      res.emit("data", Buffer.from("{not-json"));
      res.emit("end");
    });
    try {
      await expect(safePinnedHttpsJson({ url: "https://8.8.8.8/bad-json" })).rejects.toThrow();
    } finally {
      jsonSpy.mockRestore();
    }

    const sizeSpy = mockHttpsRequest((_req, cb) => {
      const res = new EventEmitter() as EventEmitter & { statusCode?: number; headers: Record<string, string>; resume: () => void };
      res.statusCode = 200;
      res.headers = { "content-type": "application/json" };
      res.resume = () => {};
      cb(res);
      res.emit("data", Buffer.alloc(128, "a"));
    });
    try {
      await expect(
        safePinnedHttpsJson({ url: "https://8.8.8.8/large", maxResponseBytes: 64 })
      ).rejects.toThrow("Response size limit exceeded");
    } finally {
      sizeSpy.mockRestore();
    }

    const timeoutSpy = mockHttpsRequest((req) => {
      req.emit("timeout");
    });
    try {
      await expect(safePinnedHttpsJson({ url: "https://8.8.8.8/timeout" })).rejects.toThrow("Request timeout");
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it("preserves existing web_search empty-query handling", async () => {
    const res = await searchWebWithCitations("   ");
    expect(res).toEqual({ query: "", results: [], provider: "none" });
  });
});
