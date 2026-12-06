import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { checkRateLimit } from "@/lib/rate-limit";
import { readBoundedJson, RequestBodyTooLargeError } from "@/lib/request-body";
import { generateResearchReportPdf } from "@/features/research/utils/research-pdf";
import type {
  DeepResearchComparison,
  DeepResearchReport,
  DeepResearchSource,
} from "@/features/research/planning/deep-research";

const MAX_EXPORT_BODY_BYTES = 256 * 1024;
const MAX_SOURCES = 25;
const MAX_COMPARISONS = 25;
const MAX_LIMITATIONS = 25;
const MAX_FINDINGS = 25;

function validateResearchExportPayload(
  raw: unknown
): { ok: true; report: DeepResearchReport } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Invalid research report payload" };
  }
  const r = raw as Record<string, unknown>;
  if (
    typeof r.objective !== "string" ||
    r.objective.trim().length === 0 ||
    r.objective.length > 500
  ) {
    return { ok: false, error: "Invalid or oversized objective" };
  }
  if (
    typeof r.executiveSummary !== "string" ||
    r.executiveSummary.trim().length === 0 ||
    r.executiveSummary.length > 4000
  ) {
    return { ok: false, error: "Invalid or oversized executiveSummary" };
  }
  if (!Array.isArray(r.sources) || r.sources.length > MAX_SOURCES) {
    return { ok: false, error: "Invalid or oversized sources list" };
  }

  const sources: DeepResearchSource[] = [];
  for (const item of r.sources) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, error: "Invalid source entry" };
    }
    const s = item as Record<string, unknown>;
    if (
      typeof s.title !== "string" ||
      typeof s.url !== "string" ||
      typeof s.domain !== "string" ||
      typeof s.snippet !== "string" ||
      s.title.length > 300 ||
      s.url.length > 2048 ||
      s.domain.length > 255 ||
      s.snippet.length > 2000
    ) {
      return { ok: false, error: "Invalid or oversized source fields" };
    }
    sources.push({
      title: s.title,
      url: s.url,
      domain: s.domain,
      snippet: s.snippet,
      ...(typeof s.publishedDate === "string" && s.publishedDate.length <= 64
        ? { publishedDate: s.publishedDate }
        : {}),
    });
  }

  const comparisons: DeepResearchComparison[] = [];
  if (r.comparisons !== undefined) {
    if (!Array.isArray(r.comparisons) || r.comparisons.length > MAX_COMPARISONS) {
      return { ok: false, error: "Invalid or oversized comparisons list" };
    }
    for (const c of r.comparisons) {
      if (!c || typeof c !== "object" || Array.isArray(c)) {
        return { ok: false, error: "Invalid comparison entry" };
      }
      const comp = c as Record<string, unknown>;
      const validStatuses = new Set([
        "verified",
        "synthesis",
        "contradiction",
        "insufficient_evidence",
      ]);
      if (
        typeof comp.claim !== "string" ||
        comp.claim.length > 500 ||
        typeof comp.status !== "string" ||
        !validStatuses.has(comp.status) ||
        typeof comp.notes !== "string" ||
        comp.notes.length > 1000
      ) {
        return { ok: false, error: "Invalid comparison fields" };
      }
      const citations = Array.isArray(comp.supportingCitations)
        ? comp.supportingCitations
            .filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= sources.length)
            .slice(0, MAX_SOURCES)
        : [];
      comparisons.push({
        claim: comp.claim,
        status: comp.status as DeepResearchComparison["status"],
        supportingCitations: citations,
        notes: comp.notes,
      });
    }
  }

  const limitations = Array.isArray(r.limitations)
    ? r.limitations
        .filter((l): l is string => typeof l === "string" && l.length <= 500)
        .slice(0, MAX_LIMITATIONS)
    : [];

  let sections: DeepResearchReport["sections"] | undefined;
  if (r.sections && typeof r.sections === "object" && !Array.isArray(r.sections)) {
    const sec = r.sections as Record<string, unknown>;
    if (
      typeof sec.scopeAndMethodology === "string" &&
      sec.scopeAndMethodology.length <= 2000 &&
      Array.isArray(sec.detailedFindings) &&
      sec.detailedFindings.length <= MAX_FINDINGS &&
      typeof sec.conclusions === "string" &&
      sec.conclusions.length <= 2000
    ) {
      sections = {
        scopeAndMethodology: sec.scopeAndMethodology,
        detailedFindings: sec.detailedFindings
          .filter((f): f is string => typeof f === "string" && f.length <= 2000)
          .slice(0, MAX_FINDINGS),
        conclusions: sec.conclusions,
      };
    }
  }

  return {
    ok: true,
    report: {
      objective: r.objective,
      executiveSummary: r.executiveSummary,
      sources,
      comparisons,
      sections,
      freshness: r.freshness === "live" ? "live" : "reference",
      limitations,
      retrievedAt:
        typeof r.retrievedAt === "string" && r.retrievedAt.length <= 64
          ? r.retrievedAt
          : new Date().toISOString(),
      stage: "completed",
      stagesCompleted: [],
      searchDepth: r.searchDepth === "basic" ? "basic" : "advanced",
      domainCount: new Set(sources.map((s) => s.domain)).size,
    },
  };
}

export async function POST(req: Request) {
  await auth.protect();
  const user = await requireUser();

  const rate = await checkRateLimit(`research:pdf:${user.id}`, 20, 60_000);
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many PDF export requests" },
      {
        status: rate.unavailable ? 503 : 429,
        headers: { "Retry-After": String(rate.retryAfterSeconds) },
      }
    );
  }

  let body: unknown;
  try {
    body = await readBoundedJson(req, MAX_EXPORT_BODY_BYTES);
  } catch (err) {
    if (err instanceof RequestBodyTooLargeError) {
      return Response.json({ error: "Research report payload too large" }, { status: 413 });
    }
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const validated = validateResearchExportPayload(body);
  if (!validated.ok) {
    return Response.json({ error: validated.error }, { status: 400 });
  }

  const pdfBuffer = await generateResearchReportPdf(validated.report);

  return new Response(new Uint8Array(pdfBuffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": 'attachment; filename="deep-research-report.pdf"',
    },
  });
}
