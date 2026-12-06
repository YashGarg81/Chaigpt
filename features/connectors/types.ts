import { z } from "zod";
export type ConnectorRisk = "safe" | "sensitive";
export type ConnectorTool = { id: string; description: string; risk: ConnectorRisk; input: z.ZodType; execute: (userId: string, input: unknown) => Promise<unknown> };
export interface Connector { id: string; label: string; scopes: string[]; tools: ConnectorTool[]; health(userId: string): Promise<{ connected: boolean; message?: string }>; sync?(userId: string, signal?: AbortSignal): Promise<{ resources: number }> }
