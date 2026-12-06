import { z } from "zod";
import { REGISTERED_TOOL_NAMES } from "@/features/tools/utils/tool-registry";

const ALLOWED_TOOL_SET = new Set<string>(REGISTERED_TOOL_NAMES);

export const AssistantToolSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((t) => ALLOWED_TOOL_SET.has(t), "Unknown or unauthorized tool name");

export const CreateAssistantSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional().default(""),
  instructions: z.string().max(20_000).optional().default(""),
  modelId: z.string().trim().max(120).nullable().optional(),
  responseStyle: z.enum(["balanced", "concise", "detailed", "creative"]).optional().default("balanced"),
  starters: z.array(z.string().trim().min(1).max(200)).max(6).optional().default([]),
  allowedTools: z.array(AssistantToolSchema).max(20).optional().default([]),
});

export const UpdateAssistantSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).optional(),
  instructions: z.string().max(20_000).optional(),
  modelId: z.string().trim().max(120).nullable().optional(),
  responseStyle: z.enum(["balanced", "concise", "detailed", "creative"]).optional(),
  starters: z.array(z.string().trim().min(1).max(200)).max(6).optional(),
  allowedTools: z.array(AssistantToolSchema).max(20).optional(),
  action: z.enum(["archive", "restore", "duplicate"]).optional(),
});

export function filterAllowedTools<T extends Record<string, unknown>>(
  tools: T,
  allowedTools?: string[] | null
): Partial<T> {
  if (!allowedTools) return tools;
  const allow = new Set(allowedTools.filter((t) => ALLOWED_TOOL_SET.has(t)));
  const filtered: Partial<T> = {};
  for (const [key, value] of Object.entries(tools)) {
    if (allow.has(key)) {
      (filtered as Record<string, unknown>)[key] = value;
    }
  }
  return filtered;
}
