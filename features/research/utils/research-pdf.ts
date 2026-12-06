import PDFDocument from "pdfkit";
import { isSafePublicUrl } from "@/features/search/utils/web-search";
import type { DeepResearchReport } from "../planning/deep-research";

function sanitizePdfText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ");
}

export async function generateResearchReportPdf(
  report: DeepResearchReport
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: 48,
      bufferPages: true,
      info: {
        Title: sanitizePdfText(`Deep Research: ${report.objective}`),
        Author: "ChaiGPT Deep Research Mode",
      },
    });

    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.fontSize(18).text("ChaiGPT Deep Research Report", { align: "left" });
    doc.moveDown(0.3);
    doc.fontSize(12).text(sanitizePdfText(report.objective));
    doc.moveDown(0.2);
    doc
      .fontSize(9)
      .fillColor("#555555")
      .text(
        `Generated: ${sanitizePdfText(report.retrievedAt)} | Freshness: ${report.freshness} | Sources: ${report.sources.length}`
      );
    doc.fillColor("#000000").moveDown(0.8);

    const addSection = (heading: string, body: string | string[]) => {
      doc.fontSize(12).text(heading, { underline: true });
      doc.moveDown(0.25);
      doc.fontSize(10);
      if (Array.isArray(body)) {
        for (const line of body) {
          doc.text(sanitizePdfText(line));
          doc.moveDown(0.2);
        }
      } else {
        doc.text(sanitizePdfText(body));
      }
      doc.moveDown(0.6);
    };

    addSection("Executive Summary", report.executiveSummary);

    if (report.sections?.scopeAndMethodology) {
      addSection("Scope & Methodology", report.sections.scopeAndMethodology);
    }

    if (report.comparisons && report.comparisons.length > 0) {
      addSection(
        "Cross-Source Comparisons",
        report.comparisons.map(
          (c) =>
            `[${c.status.toUpperCase()}] ${c.claim} (Citations: ${
              c.supportingCitations.map((n) => `[${n}]`).join(", ") || "None"
            }) — ${c.notes}`
        )
      );
    }

    if (report.sections?.detailedFindings?.length) {
      addSection("Detailed Findings", report.sections.detailedFindings);
    }

    if (report.limitations.length > 0) {
      addSection(
        "Contradictions & Limitations",
        report.limitations.map((l) => `• ${l}`)
      );
    }

    if (report.sections?.conclusions) {
      addSection("Conclusions", report.sections.conclusions);
    }

    doc.fontSize(12).text("References", { underline: true });
    doc.moveDown(0.25);
    doc.fontSize(9);
    report.sources.forEach((s, idx) => {
      const num = idx + 1;
      const safeUrl = isSafePublicUrl(s.url) ? s.url : null;
      doc.text(
        `[${num}] ${sanitizePdfText(s.title)} (${sanitizePdfText(s.domain)})`
      );
      if (safeUrl) {
        doc.fillColor("#1d4ed8").text(safeUrl, { link: safeUrl, underline: true });
        doc.fillColor("#000000");
      }
      doc.moveDown(0.25);
    });

    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc
        .fontSize(8)
        .fillColor("#666666")
        .text(`Page ${i + 1} of ${range.count}`, 48, doc.page.height - 36, {
          align: "center",
        });
    }

    doc.end();
  });
}
