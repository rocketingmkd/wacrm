import { beforeEach, describe, expect, it, vi } from 'vitest'

// Characterization of the create_deal step: the row it writes must not
// change when the insert moves to a shared writer.
const h = vi.hoisted(() => ({ inserts: [] as Record<string, unknown>[] }))

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      let insert: Record<string, unknown> | null = null
      const rows: Record<string, unknown> = {
        contacts: { id: 'c1', name: 'Maria', phone: '5543999', wa_username: null },
        accounts: { default_currency: 'BRL' },
        automations: [
          { id: 'a1', account_id: 'acct', user_id: 'user', trigger_type: 'new_contact_created', trigger_config: {} },
        ],
        automation_steps: [
          {
            id: 's1',
            automation_id: 'a1',
            step_type: 'create_deal',
            position: 0,
            parent_step_id: null,
            step_config: { pipeline_id: 'p1', stage_id: 'st1', title: '', value: 50 },
          },
        ],
        automation_logs: { id: 'log1', steps_executed: [], status: 'success' },
      }
      const done = () => {
        if (table === 'deals' && insert) h.inserts.push(insert)
        return Promise.resolve({ data: rows[table] ?? null, error: null })
      }
      const chain: Record<string, unknown> = {}
      for (const method of ['select', 'eq', 'is', 'gte', 'order', 'limit', 'update', 'upsert']) {
        chain[method] = () => chain
      }
      chain.insert = (payload: Record<string, unknown>) => ((insert = payload), chain)
      chain.single = done
      chain.maybeSingle = done
      chain.then = (ok: (v: unknown) => unknown, fail?: (e: unknown) => unknown) => done().then(ok, fail)
      return chain
    },
    rpc: () => Promise.resolve({ data: null, error: null }),
  }),
}))

import { runAutomationsForTrigger } from './engine'

describe('create_deal step', () => {
  beforeEach(() => {
    h.inserts.length = 0
  })

  it('writes an open deal titled after the contact, in the account currency', async () => {
    await runAutomationsForTrigger({
      accountId: 'acct',
      triggerType: 'new_contact_created',
      contactId: 'c1',
    })

    expect(h.inserts).toEqual([
      {
        account_id: 'acct',
        user_id: 'user',
        pipeline_id: 'p1',
        stage_id: 'st1',
        contact_id: 'c1',
        title: 'Maria',
        value: 50,
        currency: 'BRL',
        status: 'open',
      },
    ])
  })
})
