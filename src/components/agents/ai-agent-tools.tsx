'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Switch } from '@/components/ui/switch';

type Risk = 'seguro' | 'atencao' | 'critico';

interface ToolRow {
  name: string;
  label: string;
  risk: Risk;
  summary: string;
  enabled: boolean;
  /** Why the account can't use it yet, or null. */
  missing: string | null;
}

const RISK: Record<Risk, { label: string; className: string }> = {
  seguro: { label: 'Seguro', className: 'bg-emerald-500/15 text-emerald-500' },
  atencao: { label: 'Atenção', className: 'bg-amber-500/15 text-amber-500' },
  critico: { label: 'Crítico', className: 'bg-red-500/15 text-red-500' },
};

/** "Ferramentas" tab of the agent editor. Each switch saves on its own. */
export function AiAgentTools({ agentId }: { agentId: string }) {
  const [tools, setTools] = useState<ToolRow[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/ai/agents/${agentId}/tools`);
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setError(data.error ?? 'Não foi possível carregar as ferramentas.');
          return;
        }
        setAvailable(data.available !== false);
        setTools(data.tools ?? []);
      } catch {
        if (!cancelled) setError('Não foi possível carregar as ferramentas.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  const toggle = async (name: string, enabled: boolean) => {
    const set = (value: boolean) =>
      setTools((list) => list?.map((t) => (t.name === name ? { ...t, enabled: value } : t)) ?? null);
    setSaving(name);
    set(enabled);
    try {
      const res = await fetch(`/api/ai/agents/${agentId}/tools`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tool: name, enabled }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error ?? 'Não foi possível salvar.');
        set(!enabled);
      }
    } catch {
      toast.error('Não foi possível salvar.');
      set(!enabled);
    } finally {
      setSaving(null);
    }
  };

  if (error) return <p className="text-sm text-muted-foreground">{error}</p>;
  if (!tools) {
    return <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-muted-foreground" />;
  }
  if (!available) {
    return (
      <p className="rounded-md border border-dashed border-border p-3 text-center text-sm text-muted-foreground">
        As ferramentas ainda não foram instaladas no banco (migração 082).
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        O que este agente pode fazer no CRM durante o atendimento, sempre só no contato da
        conversa. Cada chave vale assim que você liga ou desliga.
      </p>

      <ul className="space-y-2">
        {tools.map((tool) => (
          <li
            key={tool.name}
            className="flex items-start justify-between gap-3 rounded-lg border border-border p-3"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span id={`tool-${tool.name}`} className="text-sm font-medium text-foreground">
                  {tool.label}
                </span>
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[11px] font-medium',
                    RISK[tool.risk].className,
                  )}
                >
                  {RISK[tool.risk].label}
                </span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{tool.summary}</p>
              {tool.missing && <p className="mt-1 text-xs text-amber-500">{tool.missing}</p>}
            </div>
            <Switch
              aria-labelledby={`tool-${tool.name}`}
              checked={tool.enabled}
              onCheckedChange={(value) => void toggle(tool.name, value)}
              // Turning off stays possible even when the tool became unusable.
              disabled={saving !== null || (!tool.enabled && Boolean(tool.missing))}
            />
          </li>
        ))}
      </ul>

      <div className="flex gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-foreground">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
        <div className="space-y-1">
          <p>
            Adicionar etiqueta e mover negócio disparam suas automações e fluxos, inclusive os que
            enviam mensagem.
          </p>
          <p>
            Funis de agendamento, o funil do Kanban da IA e etapas com regra de conversão ficam
            fora do alcance do agente.
          </p>
          <p>
            O modelo precisa aceitar ferramentas. Depois de ligar, confira na aba Teste.
          </p>
        </div>
      </div>
    </div>
  );
}
