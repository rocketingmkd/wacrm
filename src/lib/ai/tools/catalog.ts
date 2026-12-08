/**
 * Catalog of what an AI agent may do on the CRM.
 *
 * The customer talks straight to the model, so the model is not trusted:
 *   - account, contact and conversation come from the server context and
 *     are never model input;
 *   - every input is checked against the account's own records;
 *   - sending a message and handing off to a human are deliberately NOT
 *     tools — they stay on the auto-reply path with its caps.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { writeContactField } from '@/lib/contacts/write-field'
import { insertOpenDeal } from '@/lib/deals/create'
import { dispatchDealStageChanged, moveDealStage } from '@/lib/deals/move-stage'
import type { ToolSpec } from '../types'

export type ToolRisk = 'seguro' | 'atencao' | 'critico'

export interface ToolContext {
  db: SupabaseClient
  accountId: string
  contactId: string
  conversationId: string
  /** Owner recorded on rows the tool creates. */
  userId: string
}

export interface ToolOutcome {
  status: 'ok' | 'denied' | 'error'
  /** Read by the model and kept in the execution log. */
  message: string
}

interface Named {
  id: string
  name: string
}

export interface Pipeline extends Named {
  stages: Named[]
}

/** What the account offers the tools, already filtered by the safety rules. */
export interface ToolOptions {
  tags: Named[]
  customFields: Named[]
  /** Sales funnels and stages the AI may write to. */
  pipelines: Pipeline[]
}

export interface AgentTool {
  name: string
  label: string
  risk: ToolRisk
  /** Shown to the admin who turns the tool on. */
  summary: string
  /** Why the account can't use it yet (when `spec` returns null). */
  missing?: string
  /** What to offer the model, or null when the account has nothing for it. */
  spec(options: ToolOptions): ToolSpec | null
  run(ctx: ToolContext, input: Record<string, unknown>): Promise<ToolOutcome>
  /** The test screen's version of `run`: same input rules, no contact,
   *  nothing read or written about one. */
  simulate(input: Record<string, unknown>, options: ToolOptions): ToolOutcome
}

const BUILT_IN_FIELDS: Record<string, 'name' | 'email' | 'company'> = {
  nome: 'name',
  email: 'email',
  empresa: 'company',
}

const MAX_VALUE_LENGTH = 500
const MAX_TITLE_LENGTH = 120

const ok = (message: string): ToolOutcome => ({ status: 'ok', message })
const denied = (message: string): ToolOutcome => ({ status: 'denied', message })
const failed = (message: string): ToolOutcome => ({ status: 'error', message })

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

function byName<T extends Named>(list: T[], name: unknown): T | undefined {
  const wanted = text(name).toLocaleLowerCase('pt-BR')
  return list.find((item) => item.name.trim().toLocaleLowerCase('pt-BR') === wanted)
}

function rows<T>(result: { data: unknown; error: { message: string } | null }): T[] {
  // Fail closed: a safety rule we could not read is not a rule that passed.
  if (result.error) throw new Error(result.error.message)
  return (result.data ?? []) as T[]
}

/**
 * Tags, custom fields and funnels of the account. Left out of the funnels:
 *   - the scheduling funnel (appointments go through the booking flow);
 *   - the funnel the AI kanban drives (the next reply would undo a move);
 *   - stages with a conversion rule (they send events to Meta/Google).
 */
export async function loadToolOptions(
  db: SupabaseClient,
  accountId: string,
): Promise<ToolOptions> {
  const [tags, customFields, pipelines, rules, kanban] = await Promise.all([
    db.from('tags').select('id, name').eq('account_id', accountId),
    db.from('custom_fields').select('id, field_name').eq('account_id', accountId),
    db
      .from('pipelines')
      .select('id, name, is_scheduling, pipeline_stages(id, name, position)')
      .eq('account_id', accountId),
    db.from('conversion_rules').select('stage_id').eq('account_id', accountId).eq('enabled', true),
    db.from('ai_kanban_config').select('pipeline_id, enabled').eq('account_id', accountId),
  ])

  const conversionStages = new Set(
    rows<{ stage_id: string | null }>(rules).map((rule) => rule.stage_id),
  )
  const kanbanPipelines = new Set(
    rows<{ pipeline_id: string; enabled: boolean }>(kanban)
      .filter((config) => config.enabled)
      .map((config) => config.pipeline_id),
  )

  type PipelineRow = Named & {
    is_scheduling: boolean | null
    pipeline_stages: (Named & { position: number })[] | null
  }

  return {
    tags: rows<Named>(tags),
    customFields: rows<{ id: string; field_name: string }>(customFields).map((field) => ({
      id: field.id,
      name: field.field_name,
    })),
    pipelines: rows<PipelineRow>(pipelines)
      .filter((p) => !p.is_scheduling && !kanbanPipelines.has(p.id))
      .map((p) => ({
        id: p.id,
        name: p.name,
        stages: [...(p.pipeline_stages ?? [])]
          .sort((a, b) => a.position - b.position)
          .filter((stage) => !conversionStages.has(stage.id))
          .map(({ id, name }) => ({ id, name })),
      }))
      .filter((p) => p.stages.length > 0),
  }
}

const object = (properties: Record<string, unknown>, required: string[]) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

const funnelList = (pipelines: Pipeline[]) =>
  pipelines.map((p) => `${p.name} (${p.stages.map((s) => s.name).join(', ')})`).join('; ')

/** The contact's oldest open deal in a funnel. */
async function openDealId(ctx: ToolContext, pipelineId: string): Promise<string | null> {
  const found = rows<{ id: string }>(
    await ctx.db
      .from('deals')
      .select('id')
      .eq('account_id', ctx.accountId)
      .eq('contact_id', ctx.contactId)
      .eq('pipeline_id', pipelineId)
      .eq('status', 'open')
      .order('created_at', { ascending: true })
      .limit(1),
  )
  return found[0]?.id ?? null
}

// Input rules, one place for the real run and the test screen.

type Refused = { refused: ToolOutcome }

function resolveTag(input: Record<string, unknown>, tags: Named[]): Refused | { tag: Named } {
  const tag = byName(tags, input.etiqueta)
  return tag ? { tag } : { refused: denied('Essa etiqueta não existe.') }
}

function resolveField(
  input: Record<string, unknown>,
  customFields: Named[],
): Refused | { field: string; value: string } {
  const value = text(input.valor)
  if (!value) return { refused: denied('O valor está vazio.') }
  if (value.length > MAX_VALUE_LENGTH) return { refused: denied('O valor é longo demais.') }

  const builtIn = BUILT_IN_FIELDS[text(input.campo).toLowerCase()]
  if (builtIn === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    return { refused: denied('E-mail inválido.') }
  }
  if (builtIn) return { field: builtIn, value }
  const custom = byName(customFields, input.campo)
  return custom
    ? { field: `custom:${custom.id}`, value }
    : { refused: denied('Esse campo não existe.') }
}

function resolveStage(
  input: Record<string, unknown>,
  pipelines: Pipeline[],
  defaultToFirst: boolean,
): Refused | { pipeline: Pipeline; stage: Named } {
  const pipeline = byName(pipelines, input.funil)
  if (!pipeline) return { refused: denied('Esse funil não existe ou não pode ser usado.') }
  const stage =
    defaultToFirst && !text(input.etapa) ? pipeline.stages[0] : byName(pipeline.stages, input.etapa)
  return stage
    ? { pipeline, stage }
    : { refused: denied('Essa etapa não existe ou não pode ser usada.') }
}

const viewContact: AgentTool = {
  name: 'ver_contato',
  label: 'Ver contato',
  risk: 'seguro',
  summary: 'Consulta nome, e-mail, empresa, etiquetas, campos e negócios em aberto do contato.',
  simulate: () => ok('Cliente de teste: sem etiquetas, campos ou negócios em aberto.'),
  spec: () => ({
    name: 'ver_contato',
    description:
      'Consulta os dados do contato desta conversa: nome, e-mail, empresa, etiquetas, campos e negócios em aberto.',
    parameters: object({}, []),
  }),
  async run(ctx) {
    const [contact, tagRows, valueRows, dealRows] = await Promise.all([
      ctx.db
        .from('contacts')
        .select('name, email, company')
        .eq('id', ctx.contactId)
        .eq('account_id', ctx.accountId)
        .maybeSingle(),
      ctx.db.from('contact_tags').select('tags(name)').eq('contact_id', ctx.contactId),
      ctx.db
        .from('contact_custom_values')
        .select('value, custom_fields(field_name)')
        .eq('contact_id', ctx.contactId),
      ctx.db
        .from('deals')
        .select('title, pipelines(name), pipeline_stages(name)')
        .eq('account_id', ctx.accountId)
        .eq('contact_id', ctx.contactId)
        .eq('status', 'open'),
    ])
    if (!contact.data) return failed('Contato não encontrado.')

    type Joined = { name?: string; field_name?: string } | null
    return ok(
      JSON.stringify({
        ...(contact.data as Record<string, unknown>),
        etiquetas: rows<{ tags: Joined }>(tagRows).map((r) => r.tags?.name),
        campos: Object.fromEntries(
          rows<{ value: string; custom_fields: Joined }>(valueRows).map((r) => [
            r.custom_fields?.field_name ?? '?',
            r.value,
          ]),
        ),
        negocios_em_aberto: rows<{ title: string; pipelines: Joined; pipeline_stages: Joined }>(
          dealRows,
        ).map((d) => ({
          titulo: d.title,
          funil: d.pipelines?.name,
          etapa: d.pipeline_stages?.name,
        })),
      }),
    )
  },
}

const addTag: AgentTool = {
  name: 'adicionar_etiqueta',
  label: 'Adicionar etiqueta',
  risk: 'atencao',
  summary: 'Marca o contato com uma etiqueta que já existe.',
  missing: 'Crie ao menos uma etiqueta para usar.',
  simulate(input, { tags }) {
    const found = resolveTag(input, tags)
    return 'refused' in found ? found.refused : ok(`Etiqueta "${found.tag.name}" adicionada.`)
  },
  spec: ({ tags }) =>
    tags.length === 0
      ? null
      : {
          name: 'adicionar_etiqueta',
          description: 'Marca o contato desta conversa com uma etiqueta que já existe.',
          parameters: object(
            { etiqueta: { type: 'string', enum: tags.map((tag) => tag.name) } },
            ['etiqueta'],
          ),
        },
  async run(ctx, input) {
    const found = resolveTag(input, (await loadToolOptions(ctx.db, ctx.accountId)).tags)
    if ('refused' in found) return found.refused
    const { tag } = found

    // Lazy: the tag writer pulls in the automations engine, which imports
    // the auto-reply path that loads this module.
    const { addContactTagAndDispatch } = await import('@/lib/contacts/tag-events')
    const result = await addContactTagAndDispatch({
      db: ctx.db,
      accountId: ctx.accountId,
      contactId: ctx.contactId,
      tagId: tag.id,
    })
    return ok(result.added ? `Etiqueta "${tag.name}" adicionada.` : 'O contato já tinha a etiqueta.')
  },
}

const updateField: AgentTool = {
  name: 'atualizar_campo',
  label: 'Atualizar campo do contato',
  risk: 'atencao',
  summary: 'Grava nome, e-mail, empresa ou campo personalizado que o cliente informar.',
  simulate(input, { customFields }) {
    const found = resolveField(input, customFields)
    return 'refused' in found ? found.refused : ok('Campo atualizado.')
  },
  spec: ({ customFields }) => ({
    name: 'atualizar_campo',
    description:
      'Grava um dado que o próprio cliente informou na conversa. Nunca invente nem deduza o valor.',
    parameters: object(
      {
        campo: {
          type: 'string',
          enum: [...Object.keys(BUILT_IN_FIELDS), ...customFields.map((f) => f.name)],
        },
        valor: { type: 'string' },
      },
      ['campo', 'valor'],
    ),
  }),
  async run(ctx, input) {
    // Custom fields are only read when the name isn't a built-in one.
    const builtIn = BUILT_IN_FIELDS[text(input.campo).toLowerCase()]
    const found = resolveField(
      input,
      builtIn ? [] : (await loadToolOptions(ctx.db, ctx.accountId)).customFields,
    )
    if ('refused' in found) return found.refused
    const { field, value } = found

    const result = await writeContactField(ctx.db, {
      accountId: ctx.accountId,
      contactId: ctx.contactId,
      field,
      value,
    })
    if (!result.writable) return denied('Esse campo não pode ser alterado.')
    return result.error ? failed(result.error) : ok('Campo atualizado.')
  },
}

const createDeal: AgentTool = {
  name: 'criar_negocio',
  label: 'Criar negócio',
  risk: 'atencao',
  summary: 'Abre um negócio no funil, com valor zero. Não duplica negócio em aberto.',
  missing: 'Nenhum funil disponível para a IA.',
  simulate(input, { pipelines }) {
    const found = resolveStage(input, pipelines, true)
    return 'refused' in found
      ? found.refused
      : ok(`Negócio criado em ${found.pipeline.name}, etapa ${found.stage.name}.`)
  },
  spec: ({ pipelines }) =>
    pipelines.length === 0
      ? null
      : {
          name: 'criar_negocio',
          description: `Abre um negócio no funil para o contato desta conversa. Funis e etapas: ${funnelList(pipelines)}.`,
          parameters: object(
            {
              funil: { type: 'string', enum: pipelines.map((p) => p.name) },
              etapa: { type: 'string', description: 'Opcional. Sem ela, usa a primeira etapa.' },
              titulo: { type: 'string', description: 'Opcional. Assunto do negócio.' },
            },
            ['funil'],
          ),
        },
  async run(ctx, input) {
    const found = resolveStage(input, (await loadToolOptions(ctx.db, ctx.accountId)).pipelines, true)
    if ('refused' in found) return found.refused
    const { pipeline, stage } = found
    if (await openDealId(ctx, pipeline.id)) {
      return denied('O contato já tem um negócio em aberto nesse funil.')
    }

    let title = text(input.titulo).slice(0, MAX_TITLE_LENGTH)
    if (!title) {
      const { data: contact } = await ctx.db
        .from('contacts')
        .select('name, phone, wa_username')
        .eq('id', ctx.contactId)
        .eq('account_id', ctx.accountId)
        .maybeSingle()
      title = contact?.name || contact?.phone || contact?.wa_username || 'Lead'
    }

    // No value argument on purpose: money on a deal is a human's call.
    const { error } = await insertOpenDeal(ctx.db, {
      accountId: ctx.accountId,
      userId: ctx.userId,
      pipelineId: pipeline.id,
      stageId: stage.id,
      contactId: ctx.contactId,
      conversationId: ctx.conversationId,
      title,
      value: 0,
    })
    return error ? failed(error) : ok(`Negócio criado em ${pipeline.name}, etapa ${stage.name}.`)
  },
}

const moveDeal: AgentTool = {
  name: 'mover_negocio',
  label: 'Mover negócio',
  risk: 'atencao',
  summary: 'Muda a etapa do negócio em aberto do contato.',
  missing: 'Nenhum funil disponível para a IA.',
  simulate(input, { pipelines }) {
    const found = resolveStage(input, pipelines, false)
    return 'refused' in found ? found.refused : ok(`Negócio movido para ${found.stage.name}.`)
  },
  spec: ({ pipelines }) =>
    pipelines.length === 0
      ? null
      : {
          name: 'mover_negocio',
          description: `Muda a etapa do negócio em aberto do contato desta conversa. Funis e etapas: ${funnelList(pipelines)}.`,
          parameters: object(
            {
              funil: { type: 'string', enum: pipelines.map((p) => p.name) },
              etapa: { type: 'string' },
            },
            ['funil', 'etapa'],
          ),
        },
  async run(ctx, input) {
    const found = resolveStage(input, (await loadToolOptions(ctx.db, ctx.accountId)).pipelines, false)
    if ('refused' in found) return found.refused
    const { pipeline, stage } = found
    const dealId = await openDealId(ctx, pipeline.id)
    if (!dealId) return denied('O contato não tem negócio em aberto nesse funil.')

    const result = await moveDealStage({
      db: ctx.db,
      dealId,
      accountId: ctx.accountId,
      toStageId: stage.id,
    })
    if (!result.ok) return failed(result.error)
    if (!result.move) return ok('O negócio já estava nessa etapa.')
    // Same triggers as a human drag; not awaited so the reply isn't held.
    void dispatchDealStageChanged(result.move).catch((err) =>
      console.error('[ai tools] deal_stage_changed dispatch failed:', err),
    )
    return ok(`Negócio movido para ${stage.name}.`)
  },
}

export const AGENT_TOOLS: readonly AgentTool[] = [
  viewContact,
  addTag,
  updateField,
  createDeal,
  moveDeal,
]
