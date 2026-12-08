import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const h = vi.hoisted(() => ({ addTag: vi.fn(), dispatchStage: vi.fn() }))

vi.mock('@/lib/contacts/tag-events', () => ({ addContactTagAndDispatch: h.addTag }))
vi.mock('@/lib/deals/move-stage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/deals/move-stage')>()),
  dispatchDealStageChanged: h.dispatchStage,
}))

import { loadToolOptions } from './catalog'
import { MAX_TOOL_CALLS, loadAgentTools, loadSimulatedTools } from './runtime'

type Row = Record<string, unknown>

/** In-memory stand-in: `eq` really filters, so a missing account or
 *  contact filter in the code shows up as a wrong result. */
function fakeDb(tables: Record<string, Row[]>, broken: string[] = []) {
  const writes: { table: string; op: string; payload: Row; filters: Row }[] = []
  const db = {
    from(table: string) {
      const filters: Row = {}
      let op = 'select'
      let payload: Row = {}
      const result = () => {
        if (broken.includes(table)) return { data: null, error: { message: `no ${table}` } }
        if (op !== 'select') {
          writes.push({ table, op, payload, filters })
          return { data: null, error: null }
        }
        const data = (tables[table] ?? []).filter((row) =>
          Object.entries(filters).every(([k, v]) => !(k in row) || row[k] === v),
        )
        return { data, error: null }
      }
      const one = () => {
        const r = result()
        return Promise.resolve({ data: r.data?.[0] ?? null, error: r.error })
      }
      const chain = {
        select: () => chain,
        order: () => chain,
        limit: () => chain,
        eq: (k: string, v: unknown) => ((filters[k] = v), chain),
        insert: (p: Row) => ((op = 'insert'), (payload = p), chain),
        update: (p: Row) => ((op = 'update'), (payload = p), chain),
        upsert: (p: Row) => ((op = 'upsert'), (payload = p), chain),
        maybeSingle: one,
        then: (ok: (v: unknown) => unknown) => Promise.resolve(result()).then(ok),
      }
      return chain
    },
  }
  return { db: db as unknown as SupabaseClient, writes }
}

const base = (): Record<string, Row[]> => ({
  ai_agent_tools: ['adicionar_etiqueta', 'atualizar_campo', 'criar_negocio', 'mover_negocio'].map(
    (tool) => ({ account_id: 'acct', agent_id: 'ag', tool }),
  ),
  tags: [
    { id: 't1', name: 'Interessado', account_id: 'acct' },
    { id: 't9', name: 'De outra conta', account_id: 'other' },
  ],
  custom_fields: [{ id: 'f1', field_name: 'Cidade', account_id: 'acct' }],
  pipelines: [
    {
      id: 'vendas',
      name: 'Vendas',
      account_id: 'acct',
      is_scheduling: false,
      pipeline_stages: [
        { id: 'proposta', name: 'Proposta', position: 1 },
        { id: 'novo', name: 'Novo', position: 0 },
        { id: 'pago', name: 'Pago', position: 2 },
      ],
    },
    {
      id: 'agenda',
      name: 'Agenda',
      account_id: 'acct',
      is_scheduling: true,
      pipeline_stages: [{ id: 'marcado', name: 'Marcado', position: 0 }],
    },
    {
      id: 'ia',
      name: 'Atendimento IA',
      account_id: 'acct',
      is_scheduling: false,
      pipeline_stages: [{ id: 'com-ia', name: 'Com a IA', position: 0 }],
    },
  ],
  conversion_rules: [{ account_id: 'acct', enabled: true, stage_id: 'pago' }],
  ai_kanban_config: [{ account_id: 'acct', enabled: true, pipeline_id: 'ia' }],
  contacts: [{ id: 'c1', account_id: 'acct', name: 'Maria' }],
  accounts: [{ id: 'acct', default_currency: 'BRL' }],
  deals: [],
})

const args = (db: SupabaseClient) => ({
  db,
  accountId: 'acct',
  contactId: 'c1',
  conversationId: 'conv',
  userId: 'user',
  agentId: 'ag',
  agentName: 'Vendas',
})

async function tools(tables = base(), broken: string[] = []) {
  const fake = fakeDb(tables, broken)
  const bundle = await loadAgentTools(args(fake.db))
  const written = () => fake.writes.filter((w) => w.table !== 'ai_tool_runs')
  const logged = () => fake.writes.filter((w) => w.table === 'ai_tool_runs').map((w) => w.payload)
  return { bundle: bundle!, written, logged }
}

beforeEach(() => {
  h.addTag.mockReset().mockResolvedValue({ added: true })
  h.dispatchStage.mockReset().mockResolvedValue(undefined)
})

describe('what is offered', () => {
  it('is nothing for an agent with no tool turned on', async () => {
    const tables = { ...base(), ai_agent_tools: [] }
    expect(await loadAgentTools(args(fakeDb(tables).db))).toBeNull()
  })

  it('is nothing, without throwing, when migration 082 is missing', async () => {
    expect(await loadAgentTools(args(fakeDb(base(), ['ai_agent_tools']).db))).toBeNull()
  })

  it('is nothing when a safety rule cannot be read', async () => {
    expect(await loadAgentTools(args(fakeDb(base(), ['conversion_rules']).db))).toBeNull()
  })

  it('leaves out other agents’ tools', async () => {
    const { bundle } = await tools()
    expect(bundle.specs.map((s) => s.name)).toEqual([
      'adicionar_etiqueta',
      'atualizar_campo',
      'criar_negocio',
      'mover_negocio',
    ])
  })

  it('hides the scheduling funnel, the AI kanban funnel and conversion stages', async () => {
    const { pipelines } = await loadToolOptions(fakeDb(base()).db, 'acct')
    expect(pipelines).toEqual([
      {
        id: 'vendas',
        name: 'Vendas',
        stages: [
          { id: 'novo', name: 'Novo' },
          { id: 'proposta', name: 'Proposta' },
        ],
      },
    ])
  })
})

describe('refusals', () => {
  it.each([
    ['a tool that is not turned on', 'ver_contato', {}],
    ['a tool that does not exist', 'apagar_contato', {}],
    ['a tag from another account', 'adicionar_etiqueta', { etiqueta: 'De outra conta' }],
    ['the phone number', 'atualizar_campo', { campo: 'phone', valor: '1' }],
    ['an invalid e-mail', 'atualizar_campo', { campo: 'email', valor: 'abc' }],
    ['an empty value', 'atualizar_campo', { campo: 'nome', valor: '  ' }],
    ['the scheduling funnel', 'criar_negocio', { funil: 'Agenda' }],
    ['the AI kanban funnel', 'criar_negocio', { funil: 'Atendimento IA' }],
    ['a stage that sends a conversion', 'criar_negocio', { funil: 'Vendas', etapa: 'Pago' }],
    ['moving without an open deal', 'mover_negocio', { funil: 'Vendas', etapa: 'Proposta' }],
  ])('denies %s and writes nothing', async (_label, name, input) => {
    const { bundle, written, logged } = await tools()
    const result = await bundle.run({ name, input })
    expect(result.isError).toBe(true)
    expect(written()).toEqual([])
    expect(h.addTag).not.toHaveBeenCalled()
    expect(logged()).toMatchObject([{ tool: name, status: 'denied' }])
  })

  it('stops after the per-turn limit', async () => {
    const { bundle } = await tools()
    const call = { name: 'adicionar_etiqueta', input: { etiqueta: 'Interessado' } }
    for (let i = 0; i < MAX_TOOL_CALLS; i++) await bundle.run(call)
    expect((await bundle.run(call)).isError).toBe(true)
    expect(h.addTag).toHaveBeenCalledTimes(MAX_TOOL_CALLS)
  })
})

describe('actions', () => {
  it('ignores ids the model sends: the contact is the server’s', async () => {
    const { bundle } = await tools()
    await bundle.run({
      name: 'adicionar_etiqueta',
      input: { etiqueta: 'interessado', contactId: 'someone-else', accountId: 'other' },
    })
    expect(h.addTag).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'acct', contactId: 'c1', tagId: 't1' }),
    )
  })

  it('writes a field scoped to the account and contact', async () => {
    const { bundle, written, logged } = await tools()
    await bundle.run({ name: 'atualizar_campo', input: { campo: 'empresa', valor: ' Ótica ' } })
    expect(written()).toMatchObject([
      { table: 'contacts', payload: { company: 'Ótica' }, filters: { id: 'c1', account_id: 'acct' } },
    ])
    expect(logged()).toMatchObject([{ status: 'ok', agent_id: 'ag', conversation_id: 'conv' }])
  })

  it('creates a deal in the first stage, with no value', async () => {
    const { bundle, written } = await tools()
    await bundle.run({ name: 'criar_negocio', input: { funil: 'Vendas', value: 9999 } })
    expect(written()).toMatchObject([
      {
        table: 'deals',
        payload: { stage_id: 'novo', contact_id: 'c1', value: 0, title: 'Maria', currency: 'BRL' },
      },
    ])
  })

  it('does not open a second deal in the same funnel', async () => {
    const tables = base()
    tables.deals = [
      { id: 'd1', account_id: 'acct', contact_id: 'c1', pipeline_id: 'vendas', status: 'open' },
    ]
    const { bundle, written } = await tools(tables)
    expect((await bundle.run({ name: 'criar_negocio', input: { funil: 'Vendas' } })).isError).toBe(true)
    expect(written()).toEqual([])
  })

  it('moves the open deal and fires the same triggers as a human move', async () => {
    const tables = base()
    tables.deals = [
      {
        id: 'd1',
        account_id: 'acct',
        contact_id: 'c1',
        pipeline_id: 'vendas',
        stage_id: 'novo',
        status: 'open',
      },
    ]
    const { bundle, written } = await tools(tables)
    await bundle.run({ name: 'mover_negocio', input: { funil: 'Vendas', etapa: 'Proposta' } })
    expect(written()).toMatchObject([{ table: 'deals', op: 'update', payload: { stage_id: 'proposta' } }])
    expect(h.dispatchStage).toHaveBeenCalledOnce()
  })

  it('keeps internal error text away from the model, but in the log', async () => {
    h.addTag.mockRejectedValue(new Error('relation contact_tags exploded'))
    const { bundle, logged } = await tools()
    const result = await bundle.run({ name: 'adicionar_etiqueta', input: { etiqueta: 'Interessado' } })
    expect(result).toEqual({ content: 'A ação falhou.', isError: true })
    expect(logged()).toMatchObject([{ status: 'error', result: 'relation contact_tags exploded' }])
  })
})

describe('loadSimulatedTools', () => {
  beforeEach(() => vi.clearAllMocks())

  it('notes what the agent would do without writing or firing anything', async () => {
    const { db, writes } = fakeDb(base())
    const sim = (await loadSimulatedTools(db, 'acct', 'ag'))!

    await sim.tools.run({ name: 'adicionar_etiqueta', input: { etiqueta: 'Interessado' } })
    await sim.tools.run({ name: 'atualizar_campo', input: { campo: 'Cidade', valor: 'Natal' } })
    await sim.tools.run({ name: 'criar_negocio', input: { funil: 'Vendas' } })
    await sim.tools.run({ name: 'mover_negocio', input: { funil: 'Vendas', etapa: 'Proposta' } })

    expect(sim.actions.map((a) => a.status)).toEqual(['ok', 'ok', 'ok', 'ok'])
    expect(sim.actions[2].message).toContain('etapa Novo')
    expect(writes).toEqual([])
    expect(h.addTag).not.toHaveBeenCalled()
    expect(h.dispatchStage).not.toHaveBeenCalled()
  })

  it('refuses what the live run would refuse', async () => {
    const { db } = fakeDb(base())
    const sim = (await loadSimulatedTools(db, 'acct', 'ag'))!

    await sim.tools.run({ name: 'adicionar_etiqueta', input: { etiqueta: 'De outra conta' } })
    await sim.tools.run({ name: 'atualizar_campo', input: { campo: 'email', valor: 'x' } })
    await sim.tools.run({ name: 'mover_negocio', input: { funil: 'Vendas', etapa: 'Inexistente' } })
    await sim.tools.run({ name: 'ver_contato', input: {} })

    expect(sim.actions.map((a) => a.status)).toEqual(['denied', 'denied', 'denied', 'denied'])
  })

  it('is null for an agent with no tools', async () => {
    const { db } = fakeDb({ ...base(), ai_agent_tools: [] })
    expect(await loadSimulatedTools(db, 'acct', 'ag')).toBeNull()
  })
})
