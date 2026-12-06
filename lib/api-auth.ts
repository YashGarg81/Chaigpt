import { requireUser } from "@/features/auth/action/require-user";

/**
 * Resolves the authenticated database `User.id` via `requireUser()`,
 * returning `null` when unauthenticated.
 */
export async function getAuthenticatedUserId(): Promise<string | null> {
  try {
    const user = await requireUser();
    return user.id;
  } catch {
    return null;
  }
}
