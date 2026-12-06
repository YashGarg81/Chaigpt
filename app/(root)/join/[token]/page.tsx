import { notFound } from "next/navigation";
import { AcceptConversationInvitation } from "@/features/collaboration/components/accept-conversation-invitation";

export default async function JoinConversationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[a-zA-Z0-9_-]{16,128}$/.test(token)) notFound();
  return <AcceptConversationInvitation token={token} />;
}
