'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ArrowLeft, Bot, CheckCircle2, KeyRound, Loader2, Sparkles } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { canEditSettings } from '@/lib/auth/roles';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { AiKnowledgeCard } from '@/components/settings/ai-knowledge';
import { AiAgentTools } from '@/components/agents/ai-agent-tools';
import { AiAgentToolRuns } from '@/components/agents/ai-agent-tool-runs';
import { AiPlayground } from '@/components/agents/ai-playground';
import { TAB_CLASS, TAB_LIST_CLASS } from '@/components/agents/tab-classes';
import { AI_PROVIDER_DEFAULT_MODEL } from '@/lib/ai/defaults';
import { slugifyAgentName } from '@/lib/ai/slug';
import type { AiProvider } from '@/lib/ai/types';
import type { AccountMember } from '@/types';
import { fetchAccountMembers, memberLabel } from '@/lib/account/members';

const HANDOFF_QUEUE = '__queue__';

const TABS = ['config', 'tools', 'runs', 'test'] as const;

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

/** Row from GET /api/ai/agents/[id] into the form's shape. */
function draftFromAgent(id: string, data: AgentRow): DraftState {
  return {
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
    maxPerConversation: data.auto_reply_max_per_conversation ?? DEFAULT_REPLY_CAP,
    handoffAgentId: data.handoff_agent_id ?? '',
    canSchedule: Boolean(data.can_schedule),
  };
}

interface AgentRow {
  name?: string;
  slug?: string;
  description?: string | null;
  is_receptionist?: boolean;
  model?: string;
  system_prompt?: string | null;
  is_active?: boolean;
  auto_reply_enabled?: boolean;
  auto_reply_max_per_conversation?: number | null;
  handoff_agent_id?: string | null;
  can_schedule?: boolean;
}

/**
 * One agent's own screen (/agents/[id], or /agents/new): settings and
 * knowledge base, plus tools, runs and test once it exists.
 */
export function AiAgentEditor({
  agentId,
  initialTab,
}: {
  /** null = creating a new agent. */
  agentId: string | null;
  initialTab?: string;
}) {
  const router = useRouter();
  const { accountId, accountRole, profileLoading } = useAuth();
  const canEdit = accountRole ? canEditSettings(accountRole) : false;

  const [draft, setDraft] = useState<DraftState | null>(null);
  /** The draft as last loaded, to know if there is something unsaved. */
  const [saved, setSaved] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [providerStatus, setProviderStatus] = useState<ProviderStatus | null>(null);
  /** Whether the account has no agent yet: the first one is the receptionist. */
  const [isFirstAgent, setIsFirstAgent] = useState(false);
  const [members, setMembers] = useState<AccountMember[]>([]);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  // A new agent only has the first tab. Kept in the address, so coming
  // back from a conversation returns to the same place.
  const [editorTab, setEditorTab] = useState<string>(
    agentId && TABS.some((t) => t === initialTab) ? (initialTab as string) : 'config',
  );

  // "Gerar prompt" panel — a scratch area inside the agent form.
  const [pg, setPg] = useState({
    open: false,
    busy: false,
    role: '',
    avoids: '',
    handoffWhen: '',
    tone: 'Amigável',
    notes: '',
  });
  const load = useCallback(async () => {
    try {
      const [providerRes, agentsRes, agentRes] = await Promise.all([
        fetch('/api/ai/provider'),
        fetch('/api/ai/agents'),
        agentId ? fetch(`/api/ai/agents/${agentId}`) : null,
      ]);

      const provider = await providerRes.json().catch(() => ({}));
      if (providerRes.ok) {
        setProviderStatus({
          configured: Boolean(provider.configured),
          provider: provider.provider ?? null,
          hasEmbeddingsKey: Boolean(provider.has_embeddings_key),
        });
      }
      const list = await agentsRes.json().catch(() => ({}));
      if (agentsRes.ok) setIsFirstAgent((list.agents ?? []).length === 0);

      let next: DraftState;
      if (agentRes) {
        const data = await agentRes.json().catch(() => ({}));
        if (!agentRes.ok) {
          setLoadError(data.error ?? 'Não foi possível abrir o agente.');
          return;
        }
        next = draftFromAgent(agentId as string, data);
      } else {
        next = emptyDraft(
          provider.provider ? AI_PROVIDER_DEFAULT_MODEL[provider.provider as AiProvider] : '',
        );
      }
      setDraft(next);
      setSaved(JSON.stringify(next));
    } catch {
      setLoadError('Não foi possível abrir o agente.');
    }
  }, [agentId]);

  useEffect(() => {
    if (!accountId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is only set after the requests resolve
    void load();
    void fetchAccountMembers().then(setMembers);
  }, [accountId, load]);

  const dirty = draft !== null && JSON.stringify(draft) !== saved;

  // Reload or closing the tab with unsaved text: let the browser ask.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const confirmLeave = (e: React.MouseEvent) => {
    if (dirty && !window.confirm('Sair sem salvar as alterações?')) e.preventDefault();
  };

  const changeTab = (tab: string) => {
    setEditorTab(tab);
    window.history.replaceState(null, '', tab === 'config' ? window.location.pathname : `?tab=${tab}`);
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
      if (isNew) {
        // Its own address now: tools, runs and test become available.
        router.replace(`/agents/${data.id}`);
      } else {
        // Reload: the server may have normalised what was sent.
        await load();
      }
    } catch {
      toast.error('Não foi possível salvar o agente.');
    } finally {
      setSaving(false);
    }
  };

  const back = (
    <Link
      href="/agents"
      onClick={confirmLeave}
      className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="h-4 w-4" /> Voltar para agentes
    </Link>
  );

  const blocked = !profileLoading && !canEdit
    ? 'Apenas administradores podem configurar agentes de IA.'
    : loadError;
  if (blocked) {
    return (
      <div className="mx-auto w-full max-w-3xl">
        {back}
        <p className="mt-6 rounded-xl border border-border bg-muted/40 px-4 py-3 text-center text-sm text-muted-foreground">
          {blocked}
        </p>
      </div>
    );
  }
  if (profileLoading || !draft) {
    return (
      <div className="flex items-center justify-center py-16 text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Carregando…
      </div>
    );
  }

  const disabled = !canEdit || saving;
  // "Resposta automática" only applies to the receptionist (migration 053).
  const isDraftReceptionist = draft.id ? draft.isReceptionist : isFirstAgent;

  return (
    <div className="mx-auto w-full max-w-3xl">
      {back}

      <header className="mt-4 mb-5 flex items-start gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-primary-soft text-primary">
          <Bot className="size-6" />
        </span>
        <div className="min-w-0">
          <h1 className="truncate font-display text-2xl font-extrabold tracking-tight text-foreground">
            {draft.id ? draft.name || 'Agente' : 'Novo agente'}
          </h1>
          <p className="text-sm text-muted-foreground">
            Usa a chave de API configurada na conta. Escolha aqui o modelo, o comportamento e a
            base de conhecimento deste agente.
          </p>
        </div>
      </header>

      {!draft.id && providerStatus && !providerStatus.configured && (
        <p className="mb-4 flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-sm text-foreground">
          <KeyRound className="h-4 w-4 shrink-0 text-amber-500" /> Configure sua chave de API em
          Agentes de IA antes de criar um agente.
        </p>
      )}

      <Tabs value={editorTab} onValueChange={(v) => changeTab(String(v))} className="min-w-0 gap-4">
        {draft.id && (
          <TabsList className={`w-full justify-start ${TAB_LIST_CLASS}`}>
            <TabsTrigger value="config" className={TAB_CLASS}>Configuração</TabsTrigger>
            <TabsTrigger value="tools" className={TAB_CLASS}>Ferramentas</TabsTrigger>
            <TabsTrigger value="runs" className={TAB_CLASS}>Execuções</TabsTrigger>
            <TabsTrigger value="test" className={TAB_CLASS}>Teste</TabsTrigger>
          </TabsList>
        )}
            {/* keepMounted: switching tabs must not drop what was typed. */}
            <TabsContent value="config" keepMounted>
            <div className="space-y-4">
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
              <div
                // Negative offset: flush with the bottom of <main>, whose padding
                // would otherwise let the form show through under the bar.
                className="sticky -bottom-4 mt-4 flex justify-end gap-2 border-t border-border bg-background py-3 sm:-bottom-6"
              >
                <Link
                  href="/agents"
                  onClick={confirmLeave}
                  className={buttonVariants({ variant: 'outline' })}
                >
                  Cancelar
                </Link>
                <Button onClick={save} disabled={disabled}>
                  {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                  Salvar
                </Button>
              </div>
            </TabsContent>
        {draft.id && (
          <>
            <TabsContent value="tools">
              <AiAgentTools agentId={draft.id} />
            </TabsContent>
            <TabsContent value="runs">
              <AiAgentToolRuns agentId={draft.id} />
            </TabsContent>
            <TabsContent value="test">
              <AiPlayground fixedAgentId={draft.id} />
            </TabsContent>
          </>
        )}
      </Tabs>
    </div>
  );
}
