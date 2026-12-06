import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";

const SECRET_PATTERNS = [
  /(?:api[_-]?key|secret|password|token)\s*[:=]\s*\S+/i,
  /-----BEGIN (?:RSA|OPENSSH|PRIVATE) KEY-----/i,
  /sk-[A-Za-z0-9_-]{20,}/,
  /ghp_[A-Za-z0-9]{20,}/,
];

export function containsSensitiveSecret(value: string): boolean { return SECRET_PATTERNS.some((pattern) => pattern.test(value)); }

export function assertMemorySafe(value: string) { if (containsSensitiveSecret(value)) throw new Error("Memory cannot contain secrets or credentials"); const clean = value.trim(); if (!clean || clean.length > 4_000) throw new Error("Memory content is empty or too long"); return clean; }

export async function createMemoryProposal(input: { userId: string; folderId?: string; type: string; content: string; sourceRefs?: unknown; confidence?: number }) {
  const content = assertMemorySafe(input.content);
  return prisma.memoryProposal.create({ data: { userId: input.userId, folderId: input.folderId, type: input.type, content, sourceRefs: input.sourceRefs ?? [], confidence: Math.max(0, Math.min(1, input.confidence ?? 0)) } });
}

export async function acceptMemoryProposal(userId: string, proposalId: string) {
  const proposal = await prisma.memoryProposal.findFirst({ where: { id: proposalId, userId, status: "pending" } });
  if (!proposal) return null;
  const content = assertMemorySafe(proposal.content);
  const duplicate = await prisma.memoryItem.findFirst({ where: { userId, folderId: proposal.folderId, status: "active", content: { equals: content } } });
  if (duplicate) { await prisma.memoryProposal.update({ where: { id: proposal.id }, data: { status: "accepted" } }); return duplicate; }
  const item = await prisma.memoryItem.create({ data: { userId, folderId: proposal.folderId, type: proposal.type, content, sourceRefs: proposal.sourceRefs as Prisma.InputJsonValue, confidence: proposal.confidence } });
  await prisma.memoryProposal.update({ where: { id: proposal.id }, data: { status: "accepted" } });
  return item;
}
