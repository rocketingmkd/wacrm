import { NextResponse } from 'next/server'
import { requireRole, requireWrite, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { AGENT_TOOLS, loadToolOptions } from '@/lib/ai/tools/catalog'
import { isMissingTable, NOT_INSTALLED_MESSAGE } from '@/lib/ai/tools/storage'

type Params = { params: Promise<{ id: string }> }

/**
 * GET /api/ai/agents/[id]/tools  (admin+)
 *
 * The whole catalog with what this agent has turned on. `available` is
 * false while migration 082 is not applied.
 */
export async function GET(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { id } = await params

    const { data, error } = await supabase
      .from('ai_agent_tools')
      .select('tool')
      .eq('account_id', accountId)
      .eq('agent_id', id)
    if (isMissingTable(error)) return NextResponse.json({ available: false, tools: [] })
    if (error) {
      console.error('[ai/agents/[id]/tools GET] error:', error)
      return NextResponse.json({ error: 'Não foi possível carregar as ferramentas.' }, { status: 500 })
    }

    const enabled = new Set((data ?? []).map((row) => row.tool as string))
    const options = await loadToolOptions(supabase, accountId)
    return NextResponse.json({
      available: true,
      tools: AGENT_TOOLS.map((tool) => ({
        name: tool.name,
        label: tool.label,
        risk: tool.risk,
        summary: tool.summary,
        enabled: enabled.has(tool.name),
        missing: tool.spec(options) ? null : (tool.missing ?? 'Indisponível nesta conta.'),
      })),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * PUT /api/ai/agents/[id]/tools  (admin+)
 *
 * Body: { tool, enabled }. Turns one tool on or off for the agent.
 */
export async function PUT(request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireWrite('admin')

    const limit = checkRateLimit(`ai-agent-tools:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    const body = await request.json().catch(() => null)
    const tool = AGENT_TOOLS.find((t) => t.name === body?.tool)
    if (!tool || typeof body?.enabled !== 'boolean') {
      return NextResponse.json({ error: 'Ferramenta inválida.' }, { status: 400 })
    }

    const { data: agent } = await supabase
      .from('ai_agents')
      .select('id')
      .eq('account_id', accountId)
      .eq('id', id)
      .maybeSingle()
    if (!agent) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })

    // ignoreDuplicates: turning on twice is a no-op, and needs no UPDATE
    // policy on the table.
    const { error } = body.enabled
      ? await supabase
          .from('ai_agent_tools')
          .upsert(
            { agent_id: id, account_id: accountId, tool: tool.name },
            { onConflict: 'agent_id,tool', ignoreDuplicates: true },
          )
      : await supabase
          .from('ai_agent_tools')
          .delete()
          .eq('account_id', accountId)
          .eq('agent_id', id)
          .eq('tool', tool.name)
    if (isMissingTable(error)) {
      return NextResponse.json({ error: NOT_INSTALLED_MESSAGE }, { status: 503 })
    }
    if (error) {
      console.error('[ai/agents/[id]/tools PUT] error:', error)
      return NextResponse.json({ error: 'Não foi possível salvar.' }, { status: 500 })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
