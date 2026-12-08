'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  Loader2,
  Plus,
  Pencil,
  Trash2,
  Star,
  Bot,
  KeyRound,
  MoreHorizontal,
} from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { canEditSettings } from '@/lib/auth/roles';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

interface AgentSummary {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  is_receptionist: boolean;
  is_active: boolean;
  auto_reply_enabled: boolean;
  /** null = no per-conversation reply limit */
  auto_reply_max_per_conversation: number | null;
}

interface ProviderStatus {
  configured: boolean;
}

/**
 * Agent roster — cards that open each agent's own screen
 * (/agents/[id], see AiAgentEditor). The provider/API key is
 * deliberately NOT part of an agent — it's a
 * single account-wide credential configured once in
 * `AiProviderConfig` and shared by every agent (see /api/ai/provider).
 */
export function AiAgentsManager({ onNeedProviderConfig }: { onNeedProviderConfig?: () => void }) {
  const { accountId, accountRole, profileLoading } = useAuth();
  const canEdit = accountRole ? canEditSettings(accountRole) : false;
  const router = useRouter();

  const [agents, setAgents] = useState<AgentSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [providerStatus, setProviderStatus] = useState<ProviderStatus | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const loadedAccountIdRef = useRef<string | null>(null);

  const fetchAgents = useCallback(async () => {
    setLoading(true);
    try {
      const [agentsRes, providerRes] = await Promise.all([
        fetch('/api/ai/agents'),
        fetch('/api/ai/provider'),
      ]);
      const agentsData = await agentsRes.json().catch(() => ({}));
      if (agentsRes.ok) setAgents((agentsData.agents as AgentSummary[]) ?? []);
      else toast.error(agentsData.error ?? 'Não foi possível carregar os agentes.');

      const providerData = await providerRes.json().catch(() => ({}));
      if (providerRes.ok) {
        setProviderStatus({ configured: Boolean(providerData.configured) });
      }
    } catch {
      toast.error('Não foi possível carregar os agentes.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!accountId || loadedAccountIdRef.current === accountId) return;
    loadedAccountIdRef.current = accountId;
    void fetchAgents();
  }, [accountId, fetchAgents]);

  const openEdit = (id: string) => router.push(`/agents/${id}`);

  const promote = async (id: string) => {
    try {
      const res = await fetch(`/api/ai/agents/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_receptionist: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? 'Não foi possível promover o agente.');
        return;
      }
      toast.success('Agente promovido a recepcionista.');
      await fetchAgents();
    } catch {
      toast.error('Não foi possível promover o agente.');
    }
  };

  const demote = async (id: string) => {
    // Leaves the account with no receptionist — a valid state (see
    // PATCH /api/ai/agents/[id]'s doc comment): no agent auto-picks up
    // a cold inbound until someone is promoted again.
    try {
      const res = await fetch(`/api/ai/agents/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_receptionist: false }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? 'Não foi possível remover o recepcionista.');
        return;
      }
      toast.success('Recepcionista removido — nenhum agente pega conversa nova automaticamente agora.');
      await fetchAgents();
    } catch {
      toast.error('Não foi possível remover o recepcionista.');
    }
  };

  const remove = async (id: string, isReceptionist: boolean) => {
    const warning = isReceptionist
      ? 'Excluir este agente? Ele é o recepcionista — depois disso nenhum agente vai atender conversa nova automaticamente até você promover outro. Essa ação não pode ser desfeita.'
      : 'Excluir este agente? Essa ação não pode ser desfeita.';
    if (!window.confirm(warning)) return;
    setDeletingId(id);
    try {
      const res = await fetch(`/api/ai/agents/${id}`, { method: 'DELETE' });
      if (res.ok) {
        toast.success('Agente excluído.');
        setAgents((a) => a.filter((x) => x.id !== id));
      } else {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error ?? 'Não foi possível excluir o agente.');
      }
    } catch {
      toast.error('Não foi possível excluir o agente.');
    } finally {
      setDeletingId(null);
    }
  };

  if (loading || profileLoading) {
    return (
      <div className="flex items-center justify-center py-16 text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Carregando…
      </div>
    );
  }

  const providerConfigured = Boolean(providerStatus?.configured);
  // Receptionist first, then alphabetical.
  const sortedAgents = [...agents].sort(
    (x, y) =>
      Number(y.is_receptionist) - Number(x.is_receptionist) ||
      x.name.localeCompare(y.name, 'pt-BR'),
  );

  return (
    <div>
      <p className="mx-auto mb-6 max-w-2xl text-center text-sm text-muted-foreground">
        Cada agente tem seu próprio prompt, modelo e base de conhecimento, e todos usam a mesma
        chave de API. O recepcionista atende toda conversa nova e pode transferir para os demais,
        ou para um humano.
      </p>

      {!canEdit && (
        <p className="mx-auto mb-5 max-w-2xl rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-center text-sm text-muted-foreground">
          Apenas administradores podem configurar agentes de IA.
        </p>
      )}

      {canEdit && !providerConfigured && (
        <div className="mx-auto mb-5 flex max-w-2xl items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-600 dark:text-amber-400">
          <span className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 shrink-0" /> Configure sua chave de API antes de criar um
            agente.
          </span>
          {onNeedProviderConfig && (
            <Button
              variant="outline"
              size="sm"
              className="shrink-0 border-amber-500/40 text-amber-600 hover:bg-amber-500/10 dark:text-amber-400"
              onClick={onNeedProviderConfig}
            >
              Configurar
            </Button>
          )}
        </div>
      )}

      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {sortedAgents.map((a) => (
          <li key={a.id} className="min-w-0">
            {/* The whole card opens the editor on click; keyboard users get the
                real button on the agent name (no nested interactive roles). */}
            <div
              onClick={() => canEdit && openEdit(a.id)}
              className={cn(
                'group flex h-full min-h-[190px] flex-col rounded-2xl border bg-card p-5 text-left shadow-[var(--shadow-card)] transition-all focus-within:ring-2 focus-within:ring-ring',
                canEdit && 'cursor-pointer hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-[var(--shadow-glow)]',
                a.is_receptionist
                  ? 'border-primary/40 bg-gradient-to-br from-primary-soft to-card'
                  : 'border-border',
              )}
            >
              <div className="flex items-start gap-3">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary">
                  <Bot className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="truncate font-display text-[15px] font-bold text-foreground">
                    {canEdit ? (
                      <Link
                        href={`/agents/${a.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="max-w-full truncate text-left hover:underline focus-visible:underline focus-visible:outline-none"
                      >
                        {a.name}
                      </Link>
                    ) : (
                      a.name
                    )}
                  </h3>
                  <p className="truncate text-xs text-muted-foreground">@{a.slug}</p>
                </div>
                <span
                  className={cn(
                    'mt-0.5 inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium',
                    a.is_active
                      ? 'bg-emerald-500/15 text-emerald-500'
                      : 'bg-muted text-muted-foreground',
                  )}
                >
                  <span
                    className={cn(
                      'size-1.5 rounded-full',
                      a.is_active ? 'bg-emerald-500' : 'bg-muted-foreground/60',
                    )}
                  />
                  {a.is_active ? 'Ativo' : 'Inativo'}
                </span>
                {canEdit && (
                  <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        aria-label={`Ações do agente ${a.name}`}
                        className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <MoreHorizontal className="size-4" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="min-w-52">
                        <DropdownMenuItem onClick={() => openEdit(a.id)}>
                          <Pencil className="size-4" /> Editar
                        </DropdownMenuItem>
                        {a.is_receptionist ? (
                          <DropdownMenuItem onClick={() => void demote(a.id)}>
                            <Star className="size-4" /> Remover recepcionista
                          </DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem onClick={() => void promote(a.id)}>
                            <Star className="size-4" /> Tornar recepcionista
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onClick={() => void remove(a.id, a.is_receptionist)}
                          disabled={deletingId === a.id}
                          className="text-red-400 focus:text-red-300"
                        >
                          {deletingId === a.id ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <Trash2 className="size-4" />
                          )}
                          Excluir
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                )}
              </div>

              <p className="mt-3 line-clamp-3 text-sm text-muted-foreground">
                {a.description || 'Sem descrição. Clique para configurar o prompt e a base de conhecimento.'}
              </p>

              <div className="mt-auto flex flex-wrap gap-1.5 pt-4">
                {a.is_receptionist && (
                  <Badge variant="secondary" className="gap-1">
                    <Star className="h-3 w-3" /> Recepcionista
                  </Badge>
                )}
                {a.auto_reply_enabled && <Badge variant="outline">Resposta automática</Badge>}
                {a.auto_reply_max_per_conversation != null && (
                  <Badge variant="outline" className="text-muted-foreground">
                    máx. {a.auto_reply_max_per_conversation}/conversa
                  </Badge>
                )}
              </div>
            </div>
          </li>
        ))}

        {canEdit && (
          <li className="min-w-0">
            <button
              type="button"
              onClick={() => router.push('/agents/new')}
              disabled={!providerConfigured}
              className="grid h-full min-h-[190px] w-full place-items-center rounded-2xl border-2 border-dashed border-border bg-card/40 p-5 text-center transition-colors hover:border-primary/50 hover:bg-primary-soft disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-border disabled:hover:bg-card/40"
            >
              <span className="flex flex-col items-center">
                <span className="grid size-12 place-items-center rounded-full bg-primary-soft text-primary">
                  <Plus className="size-5" />
                </span>
                <span className="mt-3 font-display text-[15px] font-bold text-foreground">
                  Novo agente
                </span>
                <span className="mt-1 max-w-[16rem] text-xs text-muted-foreground">
                  {agents.length === 0
                    ? 'O primeiro vira o recepcionista automaticamente (dá para trocar depois).'
                    : 'Com prompt, modelo e base de conhecimento próprios.'}
                </span>
              </span>
            </button>
          </li>
        )}
      </ul>

      {agents.length === 0 && !canEdit && (
        <p className="mt-4 text-center text-sm text-muted-foreground">Nenhum agente ainda.</p>
      )}
    </div>
  );
}
