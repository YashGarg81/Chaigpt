import { test as base, expect } from "@playwright/test";
import { clerk } from "@clerk/testing/playwright";

type Account = "owner" | "editor" | "viewer";
const emailFor = (account: Account) => process.env[`C3_${account.toUpperCase()}_EMAIL`];
const conversationId = () => process.env.C3_CONVERSATION_ID;
let ownerTaskId: string | undefined;

const test = base.extend<{ signedInAs: (account: Account) => Promise<void> }>({
  signedInAs: async ({ page }, applyFixture) => {
    await applyFixture(async (account: Account) => {
      const email = emailFor(account);
      if (!email) throw new Error(`Missing C3_${account.toUpperCase()}_EMAIL for authenticated Clerk integration tests`);
      await page.goto("/", { waitUntil: "commit" });
      await clerk.signIn({ page, emailAddress: email });
      await page.waitForFunction(() => Boolean(window.Clerk?.session));
    });
  },
});

const payload = (idempotencyKey: string) => ({
  agent: "c3-e2e",
  goal: "C3 authenticated integration task",
  constraints: [],
  steps: [{ id: "read", order: 0, title: "Read", description: "Read-only QA step", dependsOn: [], expectedOutput: "validated", requiredTools: ["analyze_code"], approvalClass: "read-only", approvalRequired: false, successCriteria: ["validated"], maxAttempts: 1 }],
  limits: { maxSteps: 1, maxDurationMs: 10_000, maxReplans: 0, perStepTimeoutMs: 1_000, perToolTimeoutMs: 500, maxRetries: 0 },
  idempotencyKey,
  ...(conversationId() ? { conversationId: conversationId() } : {}),
});

test.describe.configure({ mode: "serial" });

test("owner can create and list an agent task with real Clerk auth", async ({ page, signedInAs }) => {
  await signedInAs("owner");
  const key = `c3-e2e-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const created = await page.request.post("/api/agents", { data: payload(key) });
  expect(created.status()).toBe(201);
  const body = await created.json();
  expect(body.task?.id).toBeTruthy();
  ownerTaskId = body.task.id;
  const listed = await page.request.get("/api/agents?limit=10");
  expect(listed.status()).toBe(200);
  expect((await listed.json()).tasks.some((task: { id: string }) => task.id === body.task.id)).toBe(true);
});

test("unauthenticated requests are rejected by Clerk", async ({ request }) => {
  const response = await request.get("/api/agents", { maxRedirects: 0 });
  expect([401, 404, 307]).toContain(response.status());
});

test("owner can inspect nested task resources without leaking approval internals", async ({ page, signedInAs }) => {
  await signedInAs("owner");
  const created = await page.request.post("/api/agents", { data: payload(`c3-nested-${Date.now()}`) });
  expect(created.status()).toBe(201);
  const task = (await created.json()).task;
  for (const suffix of ["/steps", "/approvals", "/events"]) {
    const response = await page.request.get(`/api/agents/${task.id}${suffix}`);
    expect(response.status()).toBe(200);
    const text = await response.text();
    expect(text).not.toContain("actionJson");
    expect(text).not.toContain("actionSha256");
  }
});

test("EDITOR and VIEWER can read shared task resources but cannot mutate them", async ({ page, signedInAs }) => {
  expect(ownerTaskId).toBeTruthy();
  for (const account of ["editor", "viewer"] as const) {
    await signedInAs(account);
    const detail = await page.request.get(`/api/agents/${ownerTaskId}`);
    expect(detail.status()).toBe(200);
    for (const suffix of ["/steps", "/approvals", "/events"]) {
      expect((await page.request.get(`/api/agents/${ownerTaskId}${suffix}`)).status()).toBe(200);
    }
    for (const action of ["pause", "resume", "cancel"] as const) {
      const response = await page.request.patch(`/api/agents/${ownerTaskId}`, { data: { action } });
      expect([404, 409]).toContain(response.status());
    }
    await clerk.signOut({ page });
  }
});

test("authenticated event retrieval validates cursors and bounds payloads", async ({ page, signedInAs }) => {
  expect(ownerTaskId).toBeTruthy();
  await signedInAs("owner");
  const malformed = await page.request.get(`/api/agents/${ownerTaskId}/events?after=not-a-cursor`);
  expect(malformed.status()).toBe(400);
  const bounded = await page.request.get(`/api/agents/${ownerTaskId}/events?after=0&limit=100000`);
  expect(bounded.status()).toBe(200);
  const body = await bounded.json();
  expect(Array.isArray(body.events)).toBe(true);
  expect(body.events.length).toBeLessThanOrEqual(100);
});

test("concurrent identical task creation is idempotent", async ({ page, signedInAs }) => {
  await signedInAs("owner");
  const key = `c3-concurrent-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const responses = await Promise.all(Array.from({ length: 4 }, () => page.request.post("/api/agents", { data: payload(key) })));
  expect(responses.every((response) => response.status() === 201)).toBe(true);
  const bodies = await Promise.all(responses.map((response) => response.json()));
  expect(new Set(bodies.map((body) => body.task?.id)).size).toBe(1);
});

test("conversation role prerequisites are explicit for isolation coverage", async () => {
  expect(conversationId(), "Set C3_CONVERSATION_ID to run OWNER/EDITOR/VIEWER isolation cases").toBeTruthy();
  expect(emailFor("editor"), "Set C3_EDITOR_EMAIL for editor isolation cases").toBeTruthy();
  expect(emailFor("viewer"), "Set C3_VIEWER_EMAIL for viewer isolation cases").toBeTruthy();
});
