import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { getUserQuotaStatus } from "@/features/usage/services/usage-service";

export async function GET() {
  await auth.protect();
  const user = await requireUser();
  const status = await getUserQuotaStatus(user.id);
  return Response.json(status);
}
