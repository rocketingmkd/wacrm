import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Texts that show a literal `{{1}}` are not valid ICU messages: `t()`
 * fails and renders the key name on screen. They must go through
 * `t.raw()`.
 */
function keysWithBraces(node: object): string[] {
  return Object.entries(node).flatMap(([key, value]) =>
    typeof value === 'string' ? (value.includes('{{') ? [key] : []) : keysWithBraces(value),
  )
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? [path] : []
  })
}

describe('translations with literal braces', () => {
  it('are never rendered through t()', () => {
    const keys = new Set(
      ['en', 'pt-BR', 'ko'].flatMap((locale) =>
        keysWithBraces(JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'))),
      ),
    )
    // `t(`, `tFoo(` ... with the key, optionally namespaced. `t.raw(` does not match.
    const call = new RegExp(
      String.raw`\bt\w*\(\s*['"](?:\w+\.)*(${[...keys].join('|')})['"]`,
      'g',
    )
    const offenders = sourceFiles('src').flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(call)].map((m) => `${file}: ${m[1]}`),
    )
    expect(offenders).toEqual([])
  })
})
