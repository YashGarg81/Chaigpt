"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { queryKeys } from "@/features/conversation/utils/query-keys";

export function AcceptConversationInvitation({ token }: { token: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function accept() {
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/invitations/" + encodeURIComponent(token) + "/accept", { method: "POST" });
      const result = await response.json();
      if (!response.ok || typeof result.conversationId !== "string") {
        setError(result.error || "This invitation could not be accepted.");
        return;
      }
      await queryClient.invalidateQueries({ queryKey: queryKeys.conversations.all });
      router.replace("/c/" + encodeURIComponent(result.conversationId));
    } catch {
      setError("Could not accept the invitation. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="mx-auto flex w-full max-w-md flex-col items-start gap-4 p-6">
      <h1 className="text-xl font-semibold">Join a shared conversation</h1>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <Button disabled={pending} onClick={() => void accept()}>
        {pending ? "Joining?" : "Accept invitation"}
      </Button>
    </section>
  );
}
