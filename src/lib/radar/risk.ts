/**
 * Radar de risco: which conversations went cold. Rules only, no AI.
 *
 *   em voo    something is already scheduled to bring the contact back
 *   crítico   quiet for 72 h or more
 *   em risco  quiet for 24 h or more
 *
 * Quieter than 24 h is not on the radar.
 */

export const COLD_HOURS = 24
export const CRITICAL_HOURS = 72

export type RiskBucket = 'critico' | 'em_risco' | 'em_voo'

const HOUR_MS = 3_600_000

export function hoursSince(iso: string, now: Date): number {
  return Math.max(0, (now.getTime() - new Date(iso).getTime()) / HOUR_MS)
}

export function classifyRisk(
  lastMessageAt: string,
  nextReturnAt: string | null,
  now: Date,
): RiskBucket | null {
  const quiet = hoursSince(lastMessageAt, now)
  if (quiet < COLD_HOURS) return null
  if (nextReturnAt && new Date(nextReturnAt) > now) return 'em_voo'
  return quiet >= CRITICAL_HOURS ? 'critico' : 'em_risco'
}

const RANK: Record<RiskBucket, number> = { critico: 0, em_risco: 1, em_voo: 2 }

/** Triage order: worst bucket first, then the coldest. */
export function compareRisk(
  a: { risk: RiskBucket; last_message_at: string },
  b: { risk: RiskBucket; last_message_at: string },
): number {
  return RANK[a.risk] - RANK[b.risk] || a.last_message_at.localeCompare(b.last_message_at)
}

/** The soonest of the dates still ahead, or null. */
export function soonest(dates: (string | null | undefined)[], now: Date): string | null {
  return (
    dates
      .filter((d): d is string => Boolean(d) && new Date(d as string) > now)
      .sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0] ?? null
  )
}
