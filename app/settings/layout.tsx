import { auth } from "@clerk/nextjs/server";
import { onBoard } from "@/features/auth/action/onboard";
import { SettingsShell } from "@/features/settings/components/settings-shell";

export const dynamic = "force-dynamic";

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  await auth.protect();
  await onBoard();
  return <SettingsShell>{children}</SettingsShell>;
}
