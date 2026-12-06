import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { getConnectors } from "@/features/connectors/registry";
export async function GET() { const userId = await getAuthenticatedUserId(); if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 }); const connectors = await Promise.all(getConnectors().map(async (connector) => ({ id: connector.id, label: connector.label, scopes: connector.scopes, health: await connector.health(userId) }))); return NextResponse.json({ connectors }); }
