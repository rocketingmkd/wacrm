/**
 * Rules for the Conexões page: the health dot of each channel and the
 * tab carried in the URL. Pure, so the screen stays presentation only.
 */

/** ok = green, warning = amber, down = red, off = not in use, unknown = checking. */
export type ConnectionHealth = 'ok' | 'warning' | 'down' | 'off' | 'unknown'

export function officialHealth(input: {
  loading: boolean
  connected: boolean
  /** The number has `registered_at`; without it Meta drops inbound events. */
  registered: boolean
}): ConnectionHealth {
  if (input.loading) return 'unknown'
  if (!input.connected) return 'down'
  return input.registered ? 'ok' : 'warning'
}

export function unofficialHealth(state: {
  available: boolean
  session: { status: 'disconnected' | 'connecting' | 'connected'; enabled: boolean } | null
}): ConnectionHealth {
  const { available, session } = state
  if (!available || !session) return 'off'
  if (session.status === 'connecting') return 'warning'
  // The session is optional: it is only a problem when someone turned it on.
  if (!session.enabled) return 'off'
  return session.status === 'connected' ? 'ok' : 'down'
}

export type ConnectionChannel = 'oficial' | 'nao-oficial'
export type ConnectionSub = 'conexao' | 'modelos'

export interface ConnectionLocation {
  channel: ConnectionChannel
  sub: ConnectionSub
}

export function parseConnectionLocation(params: {
  get(name: string): string | null
}): ConnectionLocation {
  const channel: ConnectionChannel = params.get('aba') === 'nao-oficial' ? 'nao-oficial' : 'oficial'
  // Message templates only exist on the official API.
  const sub: ConnectionSub =
    channel === 'oficial' && params.get('sub') === 'modelos' ? 'modelos' : 'conexao'
  return { channel, sub }
}

export function connectionHref({ channel, sub }: ConnectionLocation): string {
  const query = new URLSearchParams()
  if (channel !== 'oficial') query.set('aba', channel)
  else if (sub !== 'conexao') query.set('sub', sub)
  const qs = query.toString()
  return qs ? `/connection?${qs}` : '/connection'
}
