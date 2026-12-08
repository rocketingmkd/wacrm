'use client';

import { use } from 'react';
import { AiAgentEditor } from '@/components/agents/ai-agent-editor';

/** /agents/[id] edits one agent; /agents/new creates one. */
export default function AgentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { id } = use(params);
  const { tab } = use(searchParams);
  // key: creating an agent moves to its id, which must load from scratch.
  return <AiAgentEditor key={id} agentId={id === 'new' ? null : id} initialTab={tab} />;
}
