import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ToolBundle } from '../types'
import { generateAnthropic } from './anthropic'
import { generateOpenAi } from './openai'
import { MAX_TOOL_ROUNDS, type ProviderArgs } from './shared'

const bundle = (): ToolBundle & { run: ReturnType<typeof vi.fn> } => ({
  specs: [{ name: 'ver_contato', description: 'd', parameters: { type: 'object', properties: {} } }],
  run: vi.fn().mockResolvedValue({ content: 'feito', isError: false }),
})

const args = (tools?: ToolBundle): ProviderArgs => ({
  apiKey: 'k',
  model: 'm',
  systemPrompt: 's',
  messages: [{ role: 'user', content: 'oi' }],
  timeoutMs: 1000,
  tools,
})

/** A request body as sent to either provider. */
type Body = { messages: unknown[]; tool_choice?: unknown }

/** Replies in order (the last one repeats); records each request body. */
function stubFetch(...replies: unknown[]) {
  const bodies: Body[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body))
      const reply = replies[Math.min(bodies.length, replies.length) - 1]
      return new Response(JSON.stringify(reply), { status: 200 })
    }),
  )
  return bodies
}

const providers = [
  {
    name: 'anthropic',
    generate: generateAnthropic,
    text: (text: string) => ({
      content: [{ type: 'text', text }],
      usage: { input_tokens: 10, output_tokens: 2 },
    }),
    call: (text = '') => ({
      content: [
        ...(text ? [{ type: 'text', text }] : []),
        { type: 'tool_use', id: 'u1', name: 'ver_contato', input: { a: 1 } },
      ],
      usage: { input_tokens: 10, output_tokens: 2 },
    }),
    forbidsCalls: { type: 'none' } as unknown,
    resultMessage: (body: Body) => body.messages.at(-1),
    expectedResult: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'feito', is_error: false }],
    },
  },
  {
    name: 'openai',
    generate: generateOpenAi,
    text: (content: string) => ({
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 10, completion_tokens: 2 },
    }),
    call: (content = '') => ({
      choices: [
        {
          message: {
            role: 'assistant',
            content,
            tool_calls: [{ id: 'u1', function: { name: 'ver_contato', arguments: '{"a":1}' } }],
          },
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 2 },
    }),
    forbidsCalls: 'none' as unknown,
    resultMessage: (body: Body) => body.messages.at(-1),
    expectedResult: { role: 'tool', tool_call_id: 'u1', content: 'feito' },
  },
]

afterEach(() => vi.unstubAllGlobals())

describe.each(providers)('$name tool calling', (p) => {
  it('sends no tool fields without tools', async () => {
    const bodies = stubFetch(p.text('olá'))
    expect((await p.generate(args())).text).toBe('olá')
    expect(bodies[0]).not.toHaveProperty('tools')
    expect(bodies[0]).not.toHaveProperty('tool_choice')
  })

  it('runs the call, returns the result and sums the usage', async () => {
    const tools = bundle()
    const bodies = stubFetch(p.call(), p.text('pronto'))
    const result = await p.generate(args(tools))
    expect(tools.run).toHaveBeenCalledWith({ name: 'ver_contato', input: { a: 1 } })
    expect(p.resultMessage(bodies[1])).toEqual(p.expectedResult)
    expect(result.text).toBe('pronto')
    expect(result.usage?.totalTokens).toBe(24)
  })

  it('keeps control markers written before the call, not the preamble', async () => {
    stubFetch(p.call('deixa eu ver [[HANDOFF]]'), p.text('pronto'))
    expect((await p.generate(args(bundle()))).text).toBe('pronto [[HANDOFF]]')
  })

  it('forbids more calls on the last round, so a loop ends', async () => {
    const tools = bundle()
    const bodies = stubFetch(p.call())
    const result = await p.generate(args(tools))
    expect(bodies).toHaveLength(MAX_TOOL_ROUNDS)
    expect(bodies.at(-1)!.tool_choice).toEqual(p.forbidsCalls)
    expect(tools.run).toHaveBeenCalledTimes(MAX_TOOL_ROUNDS - 1)
    expect(result.text).toBe('')
  })

  it('still rejects an empty first reply', async () => {
    stubFetch(p.text(''))
    await expect(p.generate(args(bundle()))).rejects.toThrow('empty response')
  })
})
