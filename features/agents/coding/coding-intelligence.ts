export interface CodeFinding {
  severity: "high" | "medium" | "low";
  rule: string;
  message: string;
}

/**
 * 7.5: Performs read-only static security and quality analysis on a code snippet
 * without executing code or modifying files.
 */
export function analyzeCodeSnippet(code: string): {
  findings: CodeFinding[];
  lineCount: number;
} {
  const findings: CodeFinding[] = [];
  if (/\beval\s*\(/.test(code) || /\bnew\s+Function\s*\(/.test(code)) {
    findings.push({
      severity: "high",
      rule: "no-dynamic-eval",
      message: "Avoid eval() or new Function() due to code-injection risk.",
    });
  }
  if (/dangerouslySetInnerHTML|\.innerHTML\s*=/.test(code)) {
    findings.push({
      severity: "high",
      rule: "no-unsafe-html",
      message: "Unsanitized HTML injection sink detected; sanitize or render as text.",
    });
  }
  if (/(api[_-]?key|secret|password)\s*[:=]\s*["'][^"']{8,}["']/i.test(code)) {
    findings.push({
      severity: "high",
      rule: "no-hardcoded-secrets",
      message: "Potential hardcoded credential detected; use environment variables.",
    });
  }
  return {
    findings,
    lineCount: code.split(/\r?\n/).length,
  };
}
