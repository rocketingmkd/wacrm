import type { SupabaseClient } from '@supabase/supabase-js'

import { classifyRisk, compareRisk, soonest, COLD_HOURS, type RiskBucket } from './risk'

const PAGE = 1000
const MAX_PAGES = 3

export interface RiskItem {
  conversation_id: string
  contact_name: string
  avatar_url: string | null
  preview: string | null
  last_message_at: string
  /** true: the contact spoke last and is waiting for us. */
  waiting_us: boolean
  risk: RiskBucket
  /** Human assignee, else the AI agent on the thread, else nobody. */
  owner: { kind: 'user' | 'ai'; name: string } | null
  stage: string | null
  next_return_at: string | null
}

interface ConversationRow {
  id: string
  contact_id: string
  last_message_at: string
  last_message_text: string | null
  assigned_agent_id: string | null
  active_ai_agent_id: string | null
  ai_autoreply_disabled: boolean | null
  contact: { name: string | null; phone: string | null; avatar_url: string | null }
  last: { sender_type: string; created_at: string }[]
}

function rows<T>(result: { data: unknown; error: { message: string } | null }): T[] {
  if (result.error) throw new Error(result.error.message)
  return (result.data ?? []) as T[]
}

/**
 * Open conversations that went quiet within the last `days` days.
 *
 * Only contacts who have written at least once: a broadcast nobody
 * answered is not a conversation at risk. Groups are left out.
 *
 * `db` is the caller's session (RLS). `admin` is only for the pending
 * automation waits, which no member can read; that query is filtered by
 * the account explicitly.
 */
export async function loadRiskRadar(
  db: SupabaseClient,
  admin: SupabaseClient,
  accountId: string,
  { days, now = new Date() }: { days: number; now?: Date },
): Promise<{ items: RiskItem[]; truncated: boolean }> {
  const from = new Date(now.getTime() - days * 86_400_000).toISOString()
  const to = new Date(now.getTime() - COLD_HOURS * 3_600_000).toISOString()

  const conversations: ConversationRow[] = []
  let truncated = false
  for (let page = 0; page < MAX_PAGES; page++) {
    const batch = rows<ConversationRow>(
      await db
        .from('conversations')
        .select(
          'id, contact_id, last_message_at, last_message_text, assigned_agent_id, active_ai_agent_id, ai_autoreply_disabled, ' +
            'contact:contacts!inner(name, phone, avatar_url), ' +
            'last:messages(sender_type, created_at), inbound:messages!inner(id)',
        )
        .eq('account_id', accountId)
        .neq('status', 'closed')
        .eq('contact.is_group', false)
        .eq('inbound.sender_type', 'customer')
        .order('created_at', { referencedTable: 'last', ascending: false })
        .limit(1, { referencedTable: 'last' })
        .limit(1, { referencedTable: 'inbound' })
        .gte('last_message_at', from)
        .lte('last_message_at', to)
        // Newest first: if the cap is ever hit, what drops is the oldest.
        .order('last_message_at', { ascending: false })
        .range(page * PAGE, (page + 1) * PAGE - 1),
    )
    conversations.push(...batch)
    if (batch.length < PAGE) break
    truncated = page === MAX_PAGES - 1
  }
  if (conversations.length === 0) return { items: [], truncated: false }

  const [profiles, agents, deals, waits] = await Promise.all([
    db.from('profiles').select('user_id, full_name').eq('account_id', accountId),
    db.from('ai_agents').select('id, name').eq('account_id', accountId),
    db
      .from('deals')
      .select('contact_id, scheduled_at, pipeline_stages(name)')
      .eq('account_id', accountId)
      .eq('status', 'open')
      .order('created_at', { ascending: true }),
    admin
      .from('automation_pending_executions')
      .select('contact_id, run_at, automations!inner(account_id)')
      .eq('automations.account_id', accountId)
      .eq('status', 'pending')
      .gt('run_at', now.toISOString()),
  ])

  const people = new Map(
    rows<{ user_id: string; full_name: string | null }>(profiles).map((p) => [p.user_id, p.full_name]),
  )
  const bots = new Map(rows<{ id: string; name: string }>(agents).map((a) => [a.id, a.name]))
  const stages = new Map<string, string>()
  const returns = new Map<string, string[]>()
  const addReturn = (contact: string, at: string) => {
    returns.set(contact, [...(returns.get(contact) ?? []), at])
  }
  for (const deal of rows<{
    contact_id: string
    scheduled_at: string | null
    pipeline_stages: { name: string } | null
  }>(deals)) {
    if (deal.pipeline_stages) stages.set(deal.contact_id, deal.pipeline_stages.name)
    if (deal.scheduled_at) addReturn(deal.contact_id, deal.scheduled_at)
  }
  for (const wait of rows<{ contact_id: string | null; run_at: string }>(waits)) {
    if (wait.contact_id) addReturn(wait.contact_id, wait.run_at)
  }

  const items: RiskItem[] = []
  for (const c of conversations) {
    const lastAt = c.last[0]?.created_at ?? c.last_message_at
    const nextReturn = soonest(returns.get(c.contact_id) ?? [], now)
    const risk = classifyRisk(lastAt, nextReturn, now)
    if (!risk) continue

    let owner: RiskItem['owner'] = null
    if (c.assigned_agent_id) {
      owner = { kind: 'user', name: people.get(c.assigned_agent_id) || 'Atendente' }
    } else if (c.active_ai_agent_id && !c.ai_autoreply_disabled) {
      owner = { kind: 'ai', name: bots.get(c.active_ai_agent_id) || 'Agente de IA' }
    }

    items.push({
      conversation_id: c.id,
      contact_name: c.contact.name || c.contact.phone || 'Contato',
      avatar_url: c.contact.avatar_url,
      preview: c.last_message_text,
      last_message_at: lastAt,
      waiting_us: c.last[0]?.sender_type === 'customer',
      risk,
      owner,
      stage: stages.get(c.contact_id) ?? null,
      next_return_at: nextReturn,
    })
  }
  return { items: items.sort(compareRisk), truncated }
}
