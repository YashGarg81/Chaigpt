import { POST as cancel } from "../../../generation/cancel/route";

export async function POST(request: Request, context: { params: Promise<{ id: string; generationId: string }> }) {
  const { id, generationId } = await context.params;
  return cancel(new Request(request.url, {
    method: "POST",
    headers: request.headers,
    body: JSON.stringify({ generationId }),
  }), { params: Promise.resolve({ id }) });
}
