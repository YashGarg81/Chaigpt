import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { buildResumeDigest } from "@/features/resume/engine";
export async function GET(req: Request) { const userId = await getAuthenticatedUserId(); if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 }); const params = new URL(req.url).searchParams; const digest = await buildResumeDigest(userId, { folderId: params.get("folderId") ?? undefined, since: params.get("since") ? new Date(params.get("since") as string) : undefined }); return NextResponse.json(digest); }
