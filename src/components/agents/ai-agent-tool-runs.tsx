'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { formatToolInput } from './format-tool-input';

interface Run {
  id: string;
  label: string;
  input: Record<string, unknown>;
  status: 'ok' | 'denied' | 'error';
  result: string | null;
  created_at: string;
  conversation_id: string | null;
  contact: string | null;
}

const STATUS: Record<Run['status'], { label: string; className: string }> = {
  ok: { label: 'Feita', className: 'bg-emerald-500/15 text-emerald-500' },
  denied: { label: 'Recusada', className: 'bg-amber-500/15 text-amber-500' },
  error: { label: 'Falhou', className: 'bg-red-500/15 text-red-500' },
};

/** "Execuções" tab of the agent editor: what the agent actually did. */
export function AiAgentToolRuns({ agentId }: { agentId: string }) {
  const [runs, setRuns] = useState<Run[]>([]);
  const [limit, setLimit] = useState(0);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/ai/agents/${agentId}/tool-runs`);
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.error ?? 'Não foi possível carregar as execuções.');
        return;
      }
      setNotice(
        data.available === false
          ? 'As ferramentas ainda não foram instaladas no banco (migração 082).'
          : null,
      );
      setRuns(data.runs ?? []);
      setLimit(data.limit ?? 0);
    } catch {
      setNotice('Não foi possível carregar as execuções.');
    } finally {
      setLoading(false);
    }
  }, [agentId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is only set after the request resolves
    void load();
  }, [load]);

  const refresh = () => {
    setLoading(true);
    void load();
  };

  if (loading) {
    return <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-muted-foreground" />;
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {limit > 0 && runs.length >= limit
            ? `As ${limit} execuções mais recentes.`
            : 'Ações que este agente tentou no atendimento. Testes não entram aqui.'}
        </p>
        <Button variant="ghost" size="sm" onClick={refresh} className="shrink-0 text-muted-foreground">
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Atualizar
        </Button>
      </div>

      {notice ? (
        <p className="rounded-md border border-dashed border-border p-3 text-center text-sm text-muted-foreground">
          {notice}
        </p>
      ) : runs.length === 0 ? (
        <p className="rounded-md border border-dashed border-border p-3 text-center text-sm text-muted-foreground">
          Nenhuma ação ainda.
        </p>
      ) : (
        <ul className="space-y-2">
          {runs.map((run) => (
            <li key={run.id} className="rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-foreground">{run.label}</span>
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[11px] font-medium',
                    STATUS[run.status].className,
                  )}
                >
                  {STATUS[run.status].label}
                </span>
                <span className="ml-auto text-xs text-muted-foreground">
                  {new Date(run.created_at).toLocaleString('pt-BR', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                </span>
              </div>
              {formatToolInput(run.input) && (
                <p className="mt-1 break-words text-xs text-foreground">
                  {formatToolInput(run.input)}
                </p>
              )}
              {run.result && (
                <p className="mt-1 line-clamp-3 break-words text-xs text-muted-foreground">
                  {run.result}
                </p>
              )}
              {run.conversation_id && (
                <Link
                  href={`/inbox?c=${run.conversation_id}`}
                  className="mt-1 inline-block text-xs text-primary hover:underline"
                >
                  Abrir conversa{run.contact ? ` com ${run.contact}` : ''}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
