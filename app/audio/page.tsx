import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { AudioWorkspace } from "@/features/audio/components/audio-workspace";

export default async function AudioPage() {
  const { userId } = await auth();
  if (!userId) redirect("/sign-in");
  return <AudioWorkspace />;
}
