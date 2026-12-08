import { NextResponse } from 'next/server'
import { requireFeature, toErrorResponse } from '@/lib/auth/account'
import { loadRiskRadar } from '@/lib/radar/load'
import { supabaseAdmin } from '@/lib/supabase/admin'

const PERIODS = [7, 30, 90]

/**
 * GET /api/radar/risk?days=30  (agent+, same plan gate as before)
 *
 * Conversations that went cold. Read-only.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireFeature('agent', 'aiCopilot')
    const asked = Number(new URL(request.url).searchParams.get('days'))
    const days = PERIODS.includes(asked) ? asked : 30

    try {
      return NextResponse.json(await loadRiskRadar(supabase, supabaseAdmin(), accountId, { days }))
    } catch (err) {
      console.error('[radar/risk] load failed:', err)
      return NextResponse.json({ error: 'Não foi possível carregar o radar' }, { status: 500 })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
