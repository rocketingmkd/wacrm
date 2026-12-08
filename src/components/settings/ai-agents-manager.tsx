'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  Loader2,
  Plus,
  Pencil,
  Trash2,
  Star,
  CheckCircle2,
  Bot,
  KeyRound,
  Sparkles,
  MoreHorizontal,
} from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { AiAgentTools } from '@/components/agents/ai-agent-tools';
import { AiAgentToolRuns } from '@/components/agents/ai-agent-tool-runs';
import { AiPlayground } from '@/components/agents/ai-playground';
import { canEditSettings } from '@/lib/auth/roles';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { AiKnowledgeCard } from './ai-knowledge';
import { AI_PROVIDER_DEFAULT_MODEL } from '@/lib/ai/defaults';
import { slugifyAgentName } from '@/lib/ai/slug';
import type { AiProvider } from '@/lib/ai/types';
import type { AccountMember } from '@/types';
import { fetchAccountMembers, memberLabel } from '@/lib/account/members';

const HANDOFF_QUEUE = '__queue__';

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
  provider: AiProvider | null;
  hasEmbeddingsKey: boolean;
}

interface DraftState {
  id: string | null; // null = creating
  name: string;
  slug: string;
  slugEdited: boolean;
  description: string;
  isReceptionist: boolean;
  model: string;
  systemPrompt: string;
  isActive: boolean;
  autoReplyEnabled: boolean;
  /** Whether a per-conversation reply cap is in effect. Off = no limit. */
  limitReplies: boolean;
  /** The cap value, used only while `limitReplies` is on. */
  maxPerConversation: number;
  handoffAgentId: string;
  /** Permission to check real Agenda availability and book an
   *  appointment via `[[BOOK: ...]]` (migration 059). */
  canSchedule: boolean;
}

/** Fallback shown in the number field when the user first turns the
 *  limit on — not applied unless they do. */
const DEFAULT_REPLY_CAP = 6;

function emptyDraft(defaultModel: string): DraftState {
  return {
    id: null,
    name: '',
    slug: '',
    slugEdited: false,
    description: '',
    isReceptionist: false,
    model: defaultModel,
    systemPrompt: '',
    isActive: false,
    autoReplyEnabled: false,
    limitReplies: false,
    maxPerConversation: DEFAULT_REPLY_CAP,
    handoffAgentId: '',
    canSchedule: false,
  };
}

/**
 * Agent roster — cards that open a popup with each agent's own
 * settings (name/slug/description/model/prompt/behaviour/knowledge
 * base). The provider/API key is deliberately NOT here — it's a
 * single account-wide credential configured once in
 * `AiProviderConfig` and shared by every agent (see /api/ai/provider).
 */
export function AiAgentsManager({ onNeedProviderConfig }: { onNeedProviderConfig?: () => void }) {
  const { accountId, accountRole, profileLoading } = useAuth();
  const canEdit = accountRole ? canEditSettings(accountRole) : false;

  const [agents, setAgents] = useState<AgentSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [providerStatus, setProviderStatus] = useState<ProviderStatus | null>(null);
  const [members, setMembers] = useState<AccountMember[]>([]);
  const [draft, setDraft] = useState<DraftState | null>(null);
  // Which part of the editor is open. A new agent only has the first.
  const [editorTab, setEditorTab] = useState('config');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const loadedAccountIdRef = useRef<string | null>(null);

  // "Gerar prompt" panel — a scratch area inside the agent dialog.
  const [pg, setPg] = useState({
    open: false,
    busy: false,
    role: '',
    avoids: '',
    handoffWhen: '',
    tone: 'Amigável',
    notes: '',
  });
  const resetPromptGen = () =>
    setPg((p) => ({ ...p, open: false, busy: false }));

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
        setProviderStatus({
          configured: Boolean(providerData.configured),
          provider: providerData.provider ?? null,
          hasEmbeddingsKey: Boolean(providerData.has_embeddings_key),
        });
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
    void fetchAccountMembers().then(setMembers);
  }, [accountId, fetchAgents]);

  const openCreate = () => {
    const defaultModel = providerStatus?.provider
      ? AI_PROVIDER_DEFAULT_MODEL[providerStatus.provider]
      : '';
    resetPromptGen();
    setEditorTab('config');
    setDraft(emptyDraft(defaultModel));
  };

  const openEdit = async (id: string) => {
    try {
      const res = await fetch(`/api/ai/agents/${id}`);
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'Não foi possível abrir o agente.');
        return;
      }
      resetPromptGen();
      setEditorTab('config');
      setDraft({
        id,
        name: data.name ?? '',
        slug: data.slug ?? '',
        slugEdited: true, // editing an existing agent never auto-derives the slug
        description: data.description ?? '',
        isReceptionist: Boolean(data.is_receptionist),
        model: data.model ?? '',
        systemPrompt: data.system_prompt ?? '',
        isActive: Boolean(data.is_active),
        autoReplyEnabled: Boolean(data.auto_reply_enabled),
        limitReplies: data.auto_reply_max_per_conversation != null,
        maxPerConversation:
          data.auto_reply_max_per_conversation ?? DEFAULT_REPLY_CAP,
        handoffAgentId: data.handoff_agent_id ?? '',
        canSchedule: Boolean(data.can_schedule),
      });
    } catch {
      toast.error('Não foi possível abrir o agente.');
    }
  };

  const handleNameChange = (name: string) => {
    setDraft((d) =>
      d
        ? { ...d, name, slug: d.slugEdited ? d.slug : slugifyAgentName(name) }
        : d,
    );
  };

  const runPromptGen = async (mode: 'generate' | 'improve') => {
    if (!draft) return;
    if (mode === 'generate' && !pg.role.trim()) {
      toast.error('Descreva o que o agente faz.');
      return;
    }
    if (mode === 'improve' && !draft.systemPrompt.trim()) {
      toast.error('Não há prompt para ajustar.');
      return;
    }
    setPg((p) => ({ ...p, busy: true }));
    try {
      const res = await fetch('/api/ai/agents/prompt-suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          agent_name: draft.name,
          model: draft.model,
          ...(mode === 'generate'
            ? {
                role: pg.role,
                avoids: pg.avoids,
                handoff_when: pg.handoffWhen,
                tone: pg.tone,
                notes: pg.notes,
              }
            : { current: draft.systemPrompt }),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(
          data.code === 'provider_not_configured'
            ? 'Configure sua chave de API primeiro.'
            : (data.error ?? 'Não foi possível gerar o prompt.'),
        );
        return;
      }
      setDraft((d) => (d ? { ...d, systemPrompt: data.prompt } : d));
      setPg((p) => ({ ...p, open: false }));
      toast.success(mode === 'improve' ? 'Prompt ajustado.' : 'Prompt gerado.');
    } catch {
      toast.error('Não foi possível gerar o prompt.');
    } finally {
      setPg((p) => ({ ...p, busy: false }));
    }
  };

  const handleTest = async () => {
    if (!draft) return;
    setTesting(true);
    try {
      const res = await fetch(`/api/ai/agents/${draft.id ?? 'new'}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: draft.model.trim() }),
      });
      const data = await res.json();
      if (res.ok) toast.success('Modelo validado com sucesso.');
      else if (data.code === 'provider_not_configured') {
        toast.error('Configure sua chave de API primeiro.');
      } else {
        toast.error(data.error ?? 'O modelo foi rejeitado pelo provedor.');
      }
    } catch {
      toast.error('Não foi possível testar o modelo agora.');
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    if (!draft) return;
    if (!draft.name.trim()) {
      toast.error('Dê um nome para o agente.');
      return;
    }
    if (!draft.model.trim()) {
      toast.error('Informe o modelo.');
      return;
    }
    setSaving(true);
    try {
      const isNew = draft.id === null;
      const body = {
        name: draft.name.trim(),
        slug: draft.slug.trim(),
        description: draft.description.trim() || null,
        model: draft.model.trim(),
        system_prompt: draft.systemPrompt.trim() || null,
        is_active: draft.isActive,
        auto_reply_enabled: draft.autoReplyEnabled,
        // null = no limit
        auto_reply_max_per_conversation: draft.limitReplies
          ? draft.maxPerConversation
          : null,
        handoff_agent_id: draft.handoffAgentId || null,
        can_schedule: draft.canSchedule,
      };

      const res = await fetch(
        isNew ? '/api/ai/agents' : `/api/ai/agents/${draft.id}`,
        {
          method: isNew ? 'POST' : 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === 'plan_upgrade_required') {
          toast.error(
            'Adicionar mais de um agente exige o plano Pro. Fale com o suporte para fazer upgrade.',
          );
        } else if (data.code === 'slug_taken') {
          toast.error('Já existe um agente com esse identificador nesta conta.');
        } else if (data.code === 'provider_not_configured') {
          toast.error('Configure sua chave de API primeiro.');
        } else {
          toast.error(data.error ?? 'Não foi possível salvar o agente.');
        }
        return;
      }
      toast.success(isNew ? 'Agente criado.' : 'Agente atualizado.');
      setDraft(null);
      await fetchAgents();
    } catch {
      toast.error('Não foi possível salvar o agente.');
    } finally {
      setSaving(false);
    }
  };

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

  const disabled = !canEdit || saving;
  const providerConfigured = Boolean(providerStatus?.configured);
  // Whether the agent being edited is (or, for a brand-new draft, will
  // become on save) the receptionist — "Resposta automática" only
  // applies to that one agent (migration 053), so the dialog only
  // shows the toggle then. A new agent becomes the receptionist iff
  // it's the account's very first (mirrors the POST route's
  // `isFirstAgent`).
  const isDraftReceptionist = draft
    ? draft.id
      ? draft.isReceptionist
      : agents.length === 0
    : false;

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
              onClick={() => canEdit && void openEdit(a.id)}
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
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void openEdit(a.id);
                        }}
                        className="max-w-full truncate text-left hover:underline focus-visible:underline focus-visible:outline-none"
                      >
                        {a.name}
                      </button>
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
                        <DropdownMenuItem onClick={() => void openEdit(a.id)}>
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
              onClick={openCreate}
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

      <Dialog open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{draft?.id ? 'Editar agente' : 'Novo agente'}</DialogTitle>
            <DialogDescription>
              Usa a chave de API configurada na conta — escolha aqui só o modelo, o comportamento
              e a base de conhecimento deste agente.
            </DialogDescription>
          </DialogHeader>

          {draft && (
          <Tabs value={editorTab} onValueChange={(v) => setEditorTab(String(v))} className="min-w-0">
            {draft.id && (
              <TabsList className="max-w-full">
                <TabsTrigger value="config">Configuração</TabsTrigger>
                <TabsTrigger value="tools">Ferramentas</TabsTrigger>
                <TabsTrigger value="runs">Execuções</TabsTrigger>
                <TabsTrigger value="test">Teste</TabsTrigger>
              </TabsList>
            )}
            {/* keepMounted: switching tabs must not drop what was typed. */}
            <TabsContent value="config" keepMounted>
            <div className="max-h-[65vh] space-y-4 overflow-y-auto pr-1">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Nome</Label>
                  <Input
                    value={draft.name}
                    onChange={(e) => handleNameChange(e.target.value)}
                    placeholder="ex.: Suporte"
                    disabled={disabled}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Identificador (slug)</Label>
                  <Input
                    value={draft.slug}
                    onChange={(e) =>
                      setDraft({ ...draft, slug: e.target.value.toLowerCase(), slugEdited: true })
                    }
                    placeholder="suporte"
                    disabled={disabled}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>Descrição</Label>
                <Input
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  placeholder="Usada pelos outros agentes para decidir se transferem para este"
                  disabled={disabled}
                />
              </div>

              <div className="space-y-1.5">
                <Label>Modelo</Label>
                <div className="flex gap-2">
                  <Input
                    value={draft.model}
                    onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                    placeholder={
                      providerStatus?.provider
                        ? AI_PROVIDER_DEFAULT_MODEL[providerStatus.provider]
                        : 'gpt-4o-mini'
                    }
                    disabled={disabled}
                    className="flex-1"
                  />
                  <Button variant="outline" onClick={handleTest} disabled={disabled || testing}>
                    {testing ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="mr-2 h-4 w-4" />
                    )}
                    Testar
                  </Button>
                </div>
                {providerStatus?.provider && (
                  <p className="text-xs text-muted-foreground">
                    Usando a chave de {providerStatus.provider === 'openai' ? 'OpenAI' : 'Anthropic'}{' '}
                    configurada na conta.
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label>Contexto de negócio / prompt</Label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1.5 px-2 text-xs text-muted-foreground"
                    onClick={() => setPg((p) => ({ ...p, open: !p.open }))}
                    disabled={disabled}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {pg.open ? 'Fechar gerador' : 'Gerar prompt'}
                  </Button>
                </div>

                {pg.open && (
                  <div className="space-y-3 rounded-md border border-primary/20 bg-primary/[0.03] p-3">
                    <p className="text-xs text-muted-foreground">
                      A IA monta o prompt no formato que o sistema entende
                      (protocolo de transferência, condição de parada). Você
                      revisa e edita antes de salvar.
                    </p>
                    <div className="space-y-1">
                      <Label className="text-xs">O que o agente faz</Label>
                      <Input
                        value={pg.role}
                        onChange={(e) => setPg((p) => ({ ...p, role: e.target.value }))}
                        placeholder="ex.: agendar uma reunião com o lead"
                        disabled={disabled || pg.busy}
                      />
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label className="text-xs">O que ele NÃO faz</Label>
                        <Input
                          value={pg.avoids}
                          onChange={(e) => setPg((p) => ({ ...p, avoids: e.target.value }))}
                          placeholder="ex.: falar preço, fechar venda"
                          disabled={disabled || pg.busy}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Quando passar para um humano</Label>
                        <Input
                          value={pg.handoffWhen}
                          onChange={(e) =>
                            setPg((p) => ({ ...p, handoffWhen: e.target.value }))
                          }
                          placeholder="ex.: assim que confirmar dia e horário"
                          disabled={disabled || pg.busy}
                        />
                      </div>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label className="text-xs">Tom</Label>
                        <Select
                          value={pg.tone}
                          onValueChange={(v) => setPg((p) => ({ ...p, tone: v ?? 'Amigável' }))}
                          disabled={disabled || pg.busy}
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="Amigável">Amigável</SelectItem>
                            <SelectItem value="Formal">Formal</SelectItem>
                            <SelectItem value="Direto">Direto</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">
                        Observações / regras{' '}
                        <span className="font-normal text-muted-foreground">(opcional)</span>
                      </Label>
                      <Textarea
                        value={pg.notes}
                        onChange={(e) => setPg((p) => ({ ...p, notes: e.target.value }))}
                        placeholder="Horários, links, políticas, o que mais for específico deste agente."
                        rows={2}
                        disabled={disabled || pg.busy}
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => void runPromptGen('generate')}
                        disabled={disabled || pg.busy}
                      >
                        {pg.busy ? (
                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                        )}
                        Gerar dos campos
                      </Button>
                      {draft.systemPrompt.trim() && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void runPromptGen('improve')}
                          disabled={disabled || pg.busy}
                        >
                          {pg.busy ? (
                            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                          ) : null}
                          Ajustar o texto atual ao padrão
                        </Button>
                      )}
                    </div>
                  </div>
                )}

                <Textarea
                  value={draft.systemPrompt}
                  onChange={(e) => setDraft({ ...draft, systemPrompt: e.target.value })}
                  placeholder="Ex.: Você atende clientes da loja X. Horário: seg-sex, 9h-18h..."
                  rows={5}
                  disabled={disabled}
                />
              </div>

              <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
                <div>
                  <p className="text-sm font-medium text-foreground">Ativar este agente</p>
                  <p className="text-xs text-muted-foreground">
                    Enquanto desativado, ele não é usado nem para teste no playground em produção.
                  </p>
                </div>
                <Switch
                  checked={draft.isActive}
                  onCheckedChange={(v) => setDraft({ ...draft, isActive: v })}
                  disabled={disabled}
                />
              </div>

              {isDraftReceptionist ? (
                <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
                  <div>
                    <p className="text-sm font-medium text-foreground">Resposta automática</p>
                    <p className="text-xs text-muted-foreground">
                      Como recepcionista, responde sozinho toda conversa nova que chegar no
                      WhatsApp. Desligado, a conversa fica no inbox esperando um humano (uma
                      automação ou fluxo ainda pode acionar um agente manualmente).
                    </p>
                  </div>
                  <Switch
                    checked={draft.autoReplyEnabled}
                    onCheckedChange={(v) => setDraft({ ...draft, autoReplyEnabled: v })}
                    disabled={disabled || !draft.isActive}
                  />
                </div>
              ) : (
                <div className="rounded-md border border-dashed border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                  Só o recepcionista responde conversa nova sozinho. Este agente entra em ação
                  quando o recepcionista transfere pra ele, ou quando uma automação/fluxo o aciona
                  explicitamente.
                </div>
              )}

              <div className="rounded-md border border-border p-3">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-medium text-foreground">
                      Limitar respostas da IA por conversa
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Depois de N respostas da IA na mesma conversa, ela pausa e passa
                      para atendimento humano. Vale para qualquer forma de acionamento.
                      Sem limite: a IA responde até transferir ou um humano assumir.
                    </p>
                  </div>
                  <Switch
                    checked={draft.limitReplies}
                    onCheckedChange={(v) => setDraft({ ...draft, limitReplies: v })}
                    disabled={disabled}
                  />
                </div>
                {draft.limitReplies && (
                  <div className="mt-3 flex items-center gap-2">
                    <Label htmlFor="reply-cap" className="text-xs text-muted-foreground">
                      Máximo de respostas
                    </Label>
                    <Input
                      id="reply-cap"
                      type="number"
                      min={1}
                      max={500}
                      value={draft.maxPerConversation}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          maxPerConversation: Math.min(
                            500,
                            Math.max(1, Number(e.target.value) || 1),
                          ),
                        })
                      }
                      disabled={disabled}
                      className="w-20"
                    />
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
                <div>
                  <p className="text-sm font-medium text-foreground">
                    Pode marcar compromissos na Agenda
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Vê os horários realmente livres (configurados em Agenda → Disponibilidade) e
                    cria o compromisso sozinho quando o cliente confirmar. Sem isto, ele só pode
                    conversar sobre agendamento, nunca marcar de verdade.
                  </p>
                </div>
                <Switch
                  checked={draft.canSchedule}
                  onCheckedChange={(v) => setDraft({ ...draft, canSchedule: v })}
                  disabled={disabled}
                />
              </div>

              <div className="space-y-1.5">
                <Label>Transferir para humano em</Label>
                <p className="text-xs text-muted-foreground">
                  Quando este agente não consegue ajudar (ou não encontra outro agente melhor).
                </p>
                <Select
                  value={draft.handoffAgentId || HANDOFF_QUEUE}
                  onValueChange={(v) =>
                    setDraft({ ...draft, handoffAgentId: !v || v === HANDOFF_QUEUE ? '' : v })
                  }
                  disabled={disabled}
                >
                  <SelectTrigger>
                    {/* Explicit label lookup — a bare `<SelectValue />`
                        shows the raw stored value (e.g. "__queue__")
                        until the popup has been opened once. */}
                    <SelectValue>
                      {(v: string) => {
                        if (v === HANDOFF_QUEUE) return 'Fila compartilhada';
                        const member = members.find((m) => m.user_id === v);
                        return member ? memberLabel(member) : v;
                      }}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={HANDOFF_QUEUE}>Fila compartilhada</SelectItem>
                    {members.map((m) => (
                      <SelectItem key={m.user_id} value={m.user_id}>
                        {memberLabel(m)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {draft.id ? (
                <AiKnowledgeCard
                  accountId={accountId}
                  agentId={draft.id}
                  canEdit={canEdit}
                  hasEmbeddingsKey={Boolean(providerStatus?.hasEmbeddingsKey)}
                />
              ) : (
                <p className="rounded-md border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
                  Salve o agente para adicionar uma base de conhecimento própria.
                </p>
              )}
            </div>
            </TabsContent>
            {draft.id && (
              <>
                <TabsContent value="tools" className="max-h-[65vh] overflow-y-auto pr-1">
                  <AiAgentTools agentId={draft.id} />
                </TabsContent>
                <TabsContent value="runs" className="max-h-[65vh] overflow-y-auto pr-1">
                  <AiAgentToolRuns agentId={draft.id} />
                </TabsContent>
                <TabsContent value="test">
                  <AiPlayground fixedAgentId={draft.id} />
                </TabsContent>
              </>
            )}
          </Tabs>
          )}

          <DialogFooter>
            {editorTab === 'config' ? (
              <>
                <Button variant="outline" onClick={() => setDraft(null)} disabled={saving}>
                  Cancelar
                </Button>
                <Button onClick={save} disabled={disabled}>
                  {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                  Salvar
                </Button>
              </>
            ) : (
              <Button variant="outline" onClick={() => setDraft(null)}>
                Fechar
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
