import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { AGENT_TOOLS } from '@/lib/ai/tools/catalog'
import { isMissingTable } from '@/lib/ai/tools/storage'

type Params = { params: Promise<{ id: string }> }

const MAX_RUNS = 50

interface RunRow {
  id: string
  tool: string
  input: Record<string, unknown>
  status: 'ok' | 'denied' | 'error'
  result: string | null
  created_at: string
  conversation_id: string | null
  contacts: { name: string | null; phone: string | null } | null
}

/**
 * GET /api/ai/agents/[id]/tool-runs  (admin+)
 *
 * The agent's latest tool calls, newest first. Admin only: the inputs
 * carry customer data (same rule as the table's RLS policy).
 */
export async function GET(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { id } = await params

    const { data, error } = await supabase
      .from('ai_tool_runs')
      .select('id, tool, input, status, result, created_at, conversation_id, contacts(name, phone)')
      .eq('account_id', accountId)
      .eq('agent_id', id)
      .order('created_at', { ascending: false })
      .limit(MAX_RUNS)
    if (isMissingTable(error)) return NextResponse.json({ available: false, runs: [] })
    if (error) {
      console.error('[ai/agents/[id]/tool-runs GET] error:', error)
      return NextResponse.json({ error: 'Não foi possível carregar as execuções.' }, { status: 500 })
    }

    const labels = new Map(AGENT_TOOLS.map((tool) => [tool.name, tool.label]))
    return NextResponse.json({
      available: true,
      limit: MAX_RUNS,
      runs: ((data ?? []) as unknown as RunRow[]).map(({ contacts, ...run }) => ({
        ...run,
        label: labels.get(run.tool) ?? run.tool,
        contact: contacts?.name || contacts?.phone || null,
      })),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
