import { describe, expect, it } from 'vitest'

import {
  officialHealth,
  parseConnectionLocation,
  connectionHref,
  unofficialHealth,
} from './connection-health'

describe('officialHealth', () => {
  it('stays unknown while the check is running', () => {
    expect(officialHealth({ loading: true, connected: false, registered: false })).toBe('unknown')
  })

  it('is down when the credentials do not work', () => {
    expect(officialHealth({ loading: false, connected: false, registered: true })).toBe('down')
  })

  it('warns when connected but the number is not registered', () => {
    expect(officialHealth({ loading: false, connected: true, registered: false })).toBe('warning')
  })

  it('is ok when connected and registered', () => {
    expect(officialHealth({ loading: false, connected: true, registered: true })).toBe('ok')
  })
})

describe('unofficialHealth', () => {
  it('is off when the server has no Evolution API or there is no session', () => {
    expect(unofficialHealth({ available: false, session: null })).toBe('off')
    expect(unofficialHealth({ available: true, session: null })).toBe('off')
  })

  it('warns while waiting for the QR code to be read', () => {
    expect(
      unofficialHealth({ available: true, session: { status: 'connecting', enabled: false } }),
    ).toBe('warning')
  })

  it('is down only when an enabled session lost the connection', () => {
    expect(
      unofficialHealth({ available: true, session: { status: 'disconnected', enabled: true } }),
    ).toBe('down')
    expect(
      unofficialHealth({ available: true, session: { status: 'disconnected', enabled: false } }),
    ).toBe('off')
  })

  it('is ok only when paired and enabled', () => {
    expect(
      unofficialHealth({ available: true, session: { status: 'connected', enabled: true } }),
    ).toBe('ok')
    expect(
      unofficialHealth({ available: true, session: { status: 'connected', enabled: false } }),
    ).toBe('off')
  })
})

describe('connection URL', () => {
  const read = (query: string) => parseConnectionLocation(new URLSearchParams(query))

  it('defaults to the official connection', () => {
    expect(read('')).toEqual({ channel: 'oficial', sub: 'conexao' })
    expect(read('aba=xyz&sub=xyz')).toEqual({ channel: 'oficial', sub: 'conexao' })
  })

  it('opens the templates sub-tab only under the official channel', () => {
    expect(read('sub=modelos')).toEqual({ channel: 'oficial', sub: 'modelos' })
    expect(read('aba=nao-oficial&sub=modelos')).toEqual({ channel: 'nao-oficial', sub: 'conexao' })
  })

  it('builds links that read back to the same place', () => {
    expect(connectionHref({ channel: 'oficial', sub: 'conexao' })).toBe('/connection')
    expect(connectionHref({ channel: 'oficial', sub: 'modelos' })).toBe('/connection?sub=modelos')
    expect(connectionHref({ channel: 'nao-oficial', sub: 'conexao' })).toBe(
      '/connection?aba=nao-oficial',
    )
  })
})
