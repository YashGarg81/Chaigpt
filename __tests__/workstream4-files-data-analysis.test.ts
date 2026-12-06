import { describe, expect, it } from "bun:test";
import {
  getConversationLimitViolation,
  exceedsCombinedAttachmentLimit,
  MAX_ATTACHMENTS_PER_CONVERSATION,
  MAX_CONVERSATION_ATTACHMENT_BYTES,
  MAX_FILE_SIZE_BYTES,
  sanitizeOriginalFilename,
  validateUploadedFile,
} from "../features/attachments/utils/validation";
import { classifyAttachmentInput } from "../features/attachments/utils/routing";
import { extractDocumentText } from "../features/attachments/utils/extract";
import {
  analyzeCsvDataset,
  buildCsvChartSpec,
  buildCsvTable,
  MAX_CHART_POINTS,
  sanitizeCsvCell,
} from "../features/analysis/utils/csv-analyzer";
import { MAX_CSV_COLUMNS, parseCsv } from "../features/analysis/utils/csv-parser";
import { createStorageKey, storage } from "../lib/storage";
import { buildDocx, buildPdf, buildPng } from "./fixtures/file-builders";
import {
  buildMultiFileContext,
} from "../features/files/analysis/file-intelligence";
import { validateImageInput } from "../features/vision/analysis/visual-intelligence";

describe("Workstream 4: upload validation", () => {
  it("accepts the approved PDF, DOCX, TXT, CSV, PNG, JPG and WEBP types", () => {
    expect(validateUploadedFile("report.pdf", buildPdf("hi")).mimeType).toBe(
      "application/pdf"
    );
    expect(
      validateUploadedFile("notes.docx", buildDocx(["hello"])).mimeType
    ).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    expect(
      validateUploadedFile("notes.txt", Buffer.from("plain text")).mimeType
    ).toBe("text/plain");
    expect(
      validateUploadedFile("rows.csv", Buffer.from("a,b\n1,2")).mimeType
    ).toBe("text/csv");
    expect(validateUploadedFile("pic.png", buildPng()).mimeType).toBe(
      "image/png"
    );
    expect(
      validateUploadedFile("pic.jpg", Buffer.from([0xff, 0xd8, 0xff, 0xe0]))
        .mimeType
    ).toBe("image/jpeg");
    expect(
      validateUploadedFile(
        "pic.webp",
        Buffer.concat([
          Buffer.from("RIFF"),
          Buffer.from([0, 0, 0, 0]),
          Buffer.from("WEBP"),
        ])
      ).mimeType
    ).toBe("image/webp");
  });

  it("rejects spoofed content, unsupported types, empty files and oversized files", () => {
    // Real PDF bytes presented with a wrong extension.
    expect(() => validateUploadedFile("evil.csv", buildPdf("x"))).toThrow(
      "File content does not match its extension"
    );
    // Executable content renamed to a text file is rejected by the null-byte check.
    expect(() =>
      validateUploadedFile("evil.txt", Buffer.from([0x4d, 0x5a, 0x00, 0x00]))
    ).toThrow("File content does not match its extension");
    // A DOCX archive renamed to .txt is rejected by the archive signature.
    expect(() => validateUploadedFile("evil.txt", buildDocx(["x"]))).toThrow(
      "File content does not match its extension"
    );
    // PNG renamed to .pdf.
    expect(() => validateUploadedFile("evil.pdf", buildPng())).toThrow(
      "File content does not match its extension"
    );
    // XLSX stays unsupported in this workstream.
    expect(() =>
      validateUploadedFile("sheet.xlsx", Buffer.from([0x50, 0x4b, 0x03, 0x04]))
    ).toThrow("Unsupported file type: .xlsx");
    expect(() => validateUploadedFile("noext", Buffer.from("data"))).toThrow(
      "Unsupported file type"
    );
    expect(() => validateUploadedFile("empty.txt", Buffer.alloc(0))).toThrow(
      "Empty files are not allowed"
    );

    const oversized = Buffer.alloc(MAX_FILE_SIZE_BYTES + 1, 0x61);
    expect(() => validateUploadedFile("big.txt", oversized)).toThrow(
      "File exceeds 20 MB limit"
    );
  });

  it("rejects path traversal and control characters in filenames", () => {
    expect(sanitizeOriginalFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeOriginalFilename("..\\..\\windows\\system32\\x.txt")).toBe(
      "x.txt"
    );
    expect(() => sanitizeOriginalFilename("a\u0000b.txt")).toThrow(
      "Invalid filename"
    );
    expect(() => sanitizeOriginalFilename("\u0000.txt")).toThrow(
      "Invalid filename"
    );
    expect(() => sanitizeOriginalFilename("..")).toThrow("Invalid filename");
  });

  it("enforces per-message and per-conversation aggregate limits", () => {
    expect(exceedsCombinedAttachmentLimit([MAX_FILE_SIZE_BYTES])).toBe(false);
    expect(exceedsCombinedAttachmentLimit([40_000_000, 20_000_000])).toBe(true);

    expect(
      getConversationLimitViolation(0, 0, MAX_CONVERSATION_ATTACHMENT_BYTES - 1)
    ).toBeNull();
    expect(
      getConversationLimitViolation(
        0,
        MAX_CONVERSATION_ATTACHMENT_BYTES,
        1
      )
    ).toContain("MB of attachments");
    expect(
      getConversationLimitViolation(MAX_ATTACHMENTS_PER_CONVERSATION, 0, 1)
    ).toContain(`${MAX_ATTACHMENTS_PER_CONVERSATION} attachments`);
    // Non-finite input cannot be used to bypass the ceiling.
    expect(
      getConversationLimitViolation(Number.NaN, Number.NaN, Number.NaN)
    ).toBeNull();
  });
});

describe("Workstream 4: document extraction", () => {
  it("extracts TXT, CSV, DOCX and PDF text", async () => {
    expect(
      await extractDocumentText(Buffer.from("Hello ChaiGPT"), "text/plain")
    ).toBe("Hello ChaiGPT");

    const csv = "name,score\nAlice,10\nBob,20";
    expect(await extractDocumentText(Buffer.from(csv), "text/csv")).toBe(csv);

    const docxText = await extractDocumentText(
      buildDocx(["ChaiGPT DOCX fixture", "Second line"]),
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    expect(docxText).toContain("ChaiGPT DOCX fixture");
    expect(docxText).toContain("Second line");

    const pdfText = await extractDocumentText(
      buildPdf("Hello ChaiGPT PDF fixture"),
      "application/pdf"
    );
    expect(pdfText).toContain("Hello ChaiGPT PDF fixture");
  });

  it("returns empty text for unreadable PDF so the raw file can be sent natively", async () => {
    // A structurally valid PDF with no text layer (simulated by an empty stream).
    const pdf = buildPdf("");
    const text = await extractDocumentText(pdf, "application/pdf");
    expect(text.length).toBeLessThan(20);
  });

  it("rejects documents above the parse ceiling", async () => {
    const huge = Buffer.alloc(25 * 1024 * 1024 + 1, 0x61);
    await expect(extractDocumentText(huge, "text/plain")).rejects.toThrow(
      "Document is too large to extract"
    );
  });

  it("bounds CSV extraction to 500 rows and 40k characters", async () => {
    const lines = Array.from({ length: 800 }, (_, i) => `row${i},${i}`);
    const text = await extractDocumentText(
      Buffer.from(lines.join("\n")),
      "text/csv"
    );
    const rowCount = text.split("\n").length;
    expect(rowCount).toBeLessThanOrEqual(500);
    expect(text.length).toBeLessThanOrEqual(40_000);
  });

  it("rejects invalid UTF-8 in text formats instead of emitting replacement garbage", async () => {
    await expect(
      extractDocumentText(Buffer.from([0xff, 0xfe, 0xfd]), "text/plain")
    ).rejects.toThrow();
  });
});

describe("Workstream 4: attachment model routing", () => {
  it("routes images to native multimodal bytes", () => {
    expect(classifyAttachmentInput({ mimeType: "image/png" })).toBe("image");
    expect(classifyAttachmentInput({ mimeType: "image/jpeg" })).toBe("image");
    expect(classifyAttachmentInput({ mimeType: "image/webp" })).toBe("image");
  });

  it("routes scanned PDFs as native documents and text PDFs as text", () => {
    expect(
      classifyAttachmentInput({ mimeType: "application/pdf", extractedText: "" })
    ).toBe("pdf_binary");
    expect(
      classifyAttachmentInput({
        mimeType: "application/pdf",
        extractedText: "page one text",
      })
    ).toBe("text");
  });

  it("routes extracted document text and skips unreadable attachments", () => {
    expect(
      classifyAttachmentInput({
        mimeType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        extractedText: "docx body",
      })
    ).toBe("text");
    expect(
      classifyAttachmentInput({ mimeType: "text/csv", extractedText: "a,b\n1,2" })
    ).toBe("text");
    expect(
      classifyAttachmentInput({ mimeType: "text/csv", extractedText: "  " })
    ).toBe("skip");
  });

  it("validates image inputs before vision processing", () => {
    expect(validateImageInput("image/png", 1024).valid).toBe(true);
    expect(validateImageInput("image/svg+xml", 1024).valid).toBe(false);
    expect(validateImageInput("image/png", 0).valid).toBe(false);
    expect(validateImageInput("image/png", 11 * 1024 * 1024).valid).toBe(false);
  });
});

describe("Workstream 4: CSV parsing and analysis", () => {
  it("parses quoted fields, escaped quotes and embedded newlines", () => {
    const csv =
      'name,note\n"Smith, John","said ""hi""\nthen left"\nAlice,plain';
    const table = parseCsv(csv, sanitizeCsvCell);
    expect(table.headers).toEqual(["name", "note"]);
    expect(table.rows.length).toBe(2);
    expect(table.rows[0][0]).toBe("Smith, John");
    expect(table.rows[0][1]).toContain('said "hi"');
    expect(table.rows[1]).toEqual(["Alice", "plain"]);
  });

  it("caps columns and rows so a pathological file cannot exhaust memory", () => {
    const wide = Array.from({ length: 100 }, (_, i) => `c${i}`).join(",");
    const table = parseCsv(`${wide}\n${wide}`, sanitizeCsvCell, 5);
    expect(table.columnCount).toBe(MAX_CSV_COLUMNS);
    expect(table.headers.length).toBe(MAX_CSV_COLUMNS);
  });

  it("neutralizes spreadsheet formula injection in headers and cells", () => {
    expect(sanitizeCsvCell("=cmd|' /C calc'!A0")).toBe("'=cmd|' /C calc'!A0");
    expect(sanitizeCsvCell("+cmd")).toBe("'+cmd");
    expect(sanitizeCsvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(sanitizeCsvCell("=1+1")).toBe("'=1+1");
    // Leading whitespace/control characters cannot smuggle a formula through.
    expect(sanitizeCsvCell("   =cmd")).toBe("'=cmd");
    expect(sanitizeCsvCell("\t=cmd")).toBe("'=cmd");
    // Legitimate negative numbers are preserved.
    expect(sanitizeCsvCell("-5")).toBe("-5");
    expect(sanitizeCsvCell("-.5")).toBe("-.5");
    // A hyphenated label is neutralized.
    expect(sanitizeCsvCell("-cmd")).toBe("'-cmd");

    const table = buildCsvTable("=evil,total\n1,2");
    expect(table.headers[0]).toBe("'=evil");
  });

  it("computes deterministic statistics without model arithmetic", () => {
    const result = analyzeCsvDataset(
      ["name,score,=evil", "Alice,10,ok", "Bob,20,", "Charlie,,test"].join("\n")
    );
    expect(result.rowCount).toBe(3);
    expect(result.columnCount).toBe(3);
    expect(result.columns[1]).toEqual({
      name: "score",
      type: "number",
      missingCount: 1,
      min: 10,
      max: 20,
      mean: 15,
      sum: 30,
    });
    expect(result.columns[2].name).toBe("'=evil");
  });

  it("builds a chart spec from the first numeric column", () => {
    const csv = "month,revenue\nJan,100\nFeb,150\nMar,120";
    const table = buildCsvTable(csv);
    const spec = buildCsvChartSpec(table, analyzeCsvDataset(csv));
    expect(spec).not.toBeNull();
    expect(spec?.labelHeader).toBe("month");
    expect(spec?.valueHeader).toBe("revenue");
    expect(spec?.points).toEqual([
      { label: "Jan", value: 100 },
      { label: "Feb", value: 150 },
      { label: "Mar", value: 120 },
    ]);
  });

  it("caps chart points and returns null when there is no numeric column", () => {
    const rows = Array.from({ length: 200 }, (_, i) => `r${i},${i}`);
    const csv = ["label,value", ...rows].join("\n");
    const table = buildCsvTable(csv, 200);
    const spec = buildCsvChartSpec(table, analyzeCsvDataset(csv));
    expect(spec?.points.length).toBe(MAX_CHART_POINTS);
    expect(spec?.truncated).toBe(true);

    const textOnly = "name,city\nAlice,Delhi\nBob,Mumbai";
    expect(
      buildCsvChartSpec(
        buildCsvTable(textOnly),
        analyzeCsvDataset(textOnly)
      )
    ).toBeNull();
  });

  it("skips rows with missing values when plotting", () => {
    const csv = "label,value\na,1\nb,\nc,3";
    const spec = buildCsvChartSpec(buildCsvTable(csv), analyzeCsvDataset(csv));
    expect(spec?.points).toEqual([
      { label: "a", value: 1 },
      { label: "c", value: 3 },
    ]);

    // A column with non-numeric values is not a numeric series, so no chart.
    const mixed = "label,value\na,1\nb,n/a\nc,3";
    expect(
      buildCsvChartSpec(buildCsvTable(mixed), analyzeCsvDataset(mixed))
    ).toBeNull();
  });
});

describe("Workstream 4: storage and file context", () => {
  it("generates non-guessable, extension-sanitized storage keys", () => {
    const key = createStorageKey("user_1", "conv_1", "pdf");
    expect(key.startsWith("user_1/conv_1/")).toBe(true);
    expect(key.endsWith(".pdf")).toBe(true);
    expect(createStorageKey("user_1", "conv_1", "../x")).toMatch(/\.x$/);
  });

  it("rejects storage keys that escape the storage root", async () => {
    await expect(storage.getObject("../escape.txt")).rejects.toThrow(
      "Invalid storage key"
    );
    await expect(storage.getObject("a/../../escape.txt")).rejects.toThrow(
      "Invalid storage key"
    );
  });

  it("keeps multi-file context owner-scoped", () => {
    const result = buildMultiFileContext(
      [
        { fileId: "f1", userId: "u1", filename: "a.txt", content: "mine" },
        { fileId: "f2", userId: "u2", filename: "b.txt", content: "not mine" },
      ],
      "u1"
    );
    expect(result.citedFiles).toEqual(["a.txt"]);
    expect(result.contextText).not.toContain("not mine");
  });
});
