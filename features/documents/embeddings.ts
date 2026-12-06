const DEFAULT_EMBEDDING_MODEL = "openai/text-embedding-3-small";
const EMBEDDING_DIMENSION = 1536;

export function getEmbeddingModel() { return process.env.EMBEDDING_MODEL?.trim() || DEFAULT_EMBEDDING_MODEL; }

export async function embedTexts(input: string[], signal?: AbortSignal): Promise<number[][] | null> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey || input.length === 0) return null;
  const response = await fetch("https://openrouter.ai/api/v1/embeddings", { method: "POST", signal, headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", "http-referer": process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000", "x-title": "ChaiGPT" }, body: JSON.stringify({ model: getEmbeddingModel(), input }) });
  if (!response.ok) throw new Error("Embedding provider unavailable");
  const body = await response.json() as { data?: Array<{ embedding?: number[]; index?: number }> };
  const rows = (body.data ?? []).sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((row) => row.embedding ?? []);
  if (rows.length !== input.length || rows.some((row) => row.length !== EMBEDDING_DIMENSION)) throw new Error("Embedding dimension mismatch");
  return rows;
}

export function vectorLiteral(vector: number[]) { return `[${vector.map((value) => Number.isFinite(value) ? value : 0).join(",")}]`; }
