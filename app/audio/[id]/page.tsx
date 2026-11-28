import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { AudioDetailView } from "@/features/audio/components/audio-detail-view";

export default async function AudioRecordingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { userId } = await auth();
  if (!userId) redirect("/sign-in");
  const { id } = await params;
  return <AudioDetailView recordingId={id} />;
}
