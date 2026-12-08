import { describe, expect, it } from 'vitest'
import { classifyRisk, compareRisk, soonest } from './risk'

const now = new Date('2026-12-10T12:00:00Z')
const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString()

describe('classifyRisk', () => {
  it('leaves fresh conversations off the radar', () => {
    expect(classifyRisk(ago(23.9), null, now)).toBeNull()
  })

  it('is at risk from 24 h and critical from 72 h', () => {
    expect(classifyRisk(ago(24), null, now)).toBe('em_risco')
    expect(classifyRisk(ago(71.9), null, now)).toBe('em_risco')
    expect(classifyRisk(ago(72), null, now)).toBe('critico')
  })

  it('is "em voo" only while the return is still ahead', () => {
    const later = new Date('2026-12-11T12:00:00Z').toISOString()
    expect(classifyRisk(ago(100), later, now)).toBe('em_voo')
    expect(classifyRisk(ago(100), ago(1), now)).toBe('critico')
  })
})

describe('compareRisk', () => {
  it('puts the worst bucket first, then the coldest', () => {
    const list = [
      { risk: 'em_voo' as const, last_message_at: ago(500) },
      { risk: 'critico' as const, last_message_at: ago(80) },
      { risk: 'em_risco' as const, last_message_at: ago(30) },
      { risk: 'critico' as const, last_message_at: ago(200) },
    ]
    expect(list.sort(compareRisk).map((i) => i.last_message_at)).toEqual([
      ago(200),
      ago(80),
      ago(30),
      ago(500),
    ])
  })
})

describe('soonest', () => {
  it('ignores past and empty dates', () => {
    const near = new Date('2026-12-11T00:00:00Z').toISOString()
    const far = new Date('2026-12-20T00:00:00Z').toISOString()
    expect(soonest([null, ago(2), far, near], now)).toBe(near)
    expect(soonest([ago(2)], now)).toBeNull()
  })
})
