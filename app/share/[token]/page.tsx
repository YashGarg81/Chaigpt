import { SharedConversationView } from "@/features/share/components/shared-conversation-view";
import type { Metadata } from "next";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function SharedConversationPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return (
    <div className="[&_*]:[--share-referrer-policy:no-referrer]">
      <SharedConversationView token={token} />
    </div>
  );
}
