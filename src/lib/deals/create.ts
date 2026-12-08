import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Insert one open deal, for the automations engine and the AI tools. The
 * currency follows the account default (one currency per account).
 */
export async function insertOpenDeal(
  db: SupabaseClient,
  args: {
    accountId: string
    /** `deals.user_id`, the audit owner. */
    userId: string
    pipelineId: string
    stageId: string
    contactId: string | null
    conversationId?: string
    title: string
    value: number
  },
): Promise<{ error: string | null }> {
  const { data: account } = await db
    .from('accounts')
    .select('default_currency')
    .eq('id', args.accountId)
    .maybeSingle()

  const result = await db.from('deals').insert({
    account_id: args.accountId,
    user_id: args.userId,
    pipeline_id: args.pipelineId,
    stage_id: args.stageId,
    contact_id: args.contactId,
    ...(args.conversationId ? { conversation_id: args.conversationId } : {}),
    title: args.title,
    value: args.value,
    currency: account?.default_currency ?? 'USD',
    status: 'open',
  })
  return { error: result?.error?.message ?? null }
}
