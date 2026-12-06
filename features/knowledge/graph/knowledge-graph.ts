import { prisma } from "@/lib/db";

export interface KnowledgeEdge {
  id: string;
  userId: string;
  sourceEntity: string;
  relation: string;
  targetEntity: string;
  sourceConversationId?: string | null;
}

/** 7.13: Adds a user-scoped knowledge graph relationship with source traceability. */
export function addKnowledgeEdge(
  graph: KnowledgeEdge[],
  input: Omit<KnowledgeEdge, "id">
): KnowledgeEdge[] {
  const src = input.sourceEntity.trim();
  const rel = input.relation.trim();
  const tgt = input.targetEntity.trim();
  if (!src || !rel || !tgt) return graph;

  const exists = graph.some(
    (e) =>
      e.userId === input.userId &&
      e.sourceEntity.toLowerCase() === src.toLowerCase() &&
      e.relation.toLowerCase() === rel.toLowerCase() &&
      e.targetEntity.toLowerCase() === tgt.toLowerCase()
  );
  if (exists) return graph;

  return [
    ...graph,
    {
      id: crypto.randomUUID(),
      userId: input.userId,
      sourceEntity: src,
      relation: rel,
      targetEntity: tgt,
      sourceConversationId: input.sourceConversationId ?? null,
    },
  ];
}

/** Queries user-scoped knowledge graph edges matching an entity name. */
export function queryKnowledgeGraph(
  graph: KnowledgeEdge[],
  userId: string,
  entity: string
): KnowledgeEdge[] {
  const q = entity.trim().toLowerCase();
  if (!q) return [];
  return graph.filter(
    (e) =>
      e.userId === userId &&
      (e.sourceEntity.toLowerCase().includes(q) || e.targetEntity.toLowerCase().includes(q))
  );
}

/** Persists a user-scoped knowledge graph edge in PostgreSQL if not already present. */
export async function addKnowledgeEdgeDb(
  input: Omit<KnowledgeEdge, "id">
): Promise<KnowledgeEdge | null> {
  const src = input.sourceEntity.trim();
  const rel = input.relation.trim();
  const tgt = input.targetEntity.trim();
  if (!src || !rel || !tgt) return null;

  const existing = await prisma.knowledgeEdge.findFirst({
    where: {
      userId: input.userId,
      sourceEntity: { equals: src, mode: "insensitive" },
      relation: { equals: rel, mode: "insensitive" },
      targetEntity: { equals: tgt, mode: "insensitive" },
    },
  });
  if (existing) {
    return {
      id: existing.id,
      userId: existing.userId,
      sourceEntity: existing.sourceEntity,
      relation: existing.relation,
      targetEntity: existing.targetEntity,
      sourceConversationId: existing.sourceConversationId,
    };
  }

  const row = await prisma.knowledgeEdge.create({
    data: {
      userId: input.userId,
      sourceEntity: src,
      relation: rel,
      targetEntity: tgt,
      sourceConversationId: input.sourceConversationId ?? null,
    },
  });
  return {
    id: row.id,
    userId: row.userId,
    sourceEntity: row.sourceEntity,
    relation: row.relation,
    targetEntity: row.targetEntity,
    sourceConversationId: row.sourceConversationId,
  };
}

/** Queries persisted user-scoped knowledge graph edges matching an entity name. */
export async function queryKnowledgeGraphDb(
  userId: string,
  entity: string
): Promise<KnowledgeEdge[]> {
  const q = entity.trim();
  if (!q) return [];
  const rows = await prisma.knowledgeEdge.findMany({
    where: {
      userId,
      OR: [
        { sourceEntity: { contains: q, mode: "insensitive" } },
        { targetEntity: { contains: q, mode: "insensitive" } },
      ],
    },
    take: 50,
  });
  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    sourceEntity: row.sourceEntity,
    relation: row.relation,
    targetEntity: row.targetEntity,
    sourceConversationId: row.sourceConversationId,
  }));
}
