import { AgentTaskDetail } from "@/features/agents/components/agent-task-detail";

export default async function AgentTaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AgentTaskDetail id={id} />;
}
