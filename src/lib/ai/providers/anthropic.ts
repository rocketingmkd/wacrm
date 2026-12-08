import { AiError, type AiUsage, type ChatMessage, type ProviderResult } from '../types'
import { MAX_OUTPUT_TOKENS } from '../defaults'
import {
  MAX_TOOL_ROUNDS,
  addUsage,
  mergeConsecutive,
  withEarlierMarkers,
  normalizeUsage,
  providerHttpError,
  toNetworkError,
  type ProviderArgs,
} from './shared'

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages'
const ANTHROPIC_VERSION = '2023-06-01'

interface AnthropicResponse {
  content?: {
    type?: string
    text?: string
    id?: string
    name?: string
    input?: Record<string, unknown>
  }[]
  usage?: { input_tokens?: number; output_tokens?: number }
}

/**
 * Anthropic's Messages API requires strictly alternating roles that
 * begin with `user`. Merge consecutive turns, then drop any leading
 * assistant turns (an agent greeting before the customer said anything)
 * so the transcript always starts on the customer. Guarantees a valid,
 * non-empty payload.
 */
function normalizeForAnthropic(messages: ChatMessage[]): ChatMessage[] {
  const merged = mergeConsecutive(messages)
  while (merged.length > 0 && merged[0].role === 'assistant') {
    merged.shift()
  }
  if (merged.length === 0) {
    return [{ role: 'user', content: '(The customer has not sent a message yet.)' }]
  }
  return merged
}

/**
 * Call Anthropic's Messages endpoint with the caller's own key.
 * Returns the raw assistant text + token usage (handoff parsing happens
 * in `generateReply`). With `tools`, runs the call → tool → result loop.
 */
export async function generateAnthropic(args: ProviderArgs): Promise<ProviderResult> {
  const { apiKey, model, systemPrompt, messages, timeoutMs, tools } = args
  const transcript: unknown[] = normalizeForAnthropic(messages)
  const earlier: string[] = []
  let usage: AiUsage | null = null

  for (let round = 1; ; round++) {
    const last = !tools || round >= MAX_TOOL_ROUNDS

    let res: Response
    try {
      res = await fetch(ANTHROPIC_URL, {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': ANTHROPIC_VERSION,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          system: systemPrompt,
          max_tokens: MAX_OUTPUT_TOKENS,
          messages: transcript,
          ...(tools && {
            tools: tools.specs.map((t) => ({
              name: t.name,
              description: t.description,
              input_schema: t.parameters,
            })),
            tool_choice: { type: last ? 'none' : 'auto' },
          }),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (err) {
      throw toNetworkError(err)
    }

    if (!res.ok) {
      throw await providerHttpError('Anthropic', res)
    }

    const data = (await res.json().catch(() => null)) as AnthropicResponse | null
    // Anthropic reports input/output but no total — normalizeUsage sums.
    usage = addUsage(
      usage,
      normalizeUsage({
        prompt: data?.usage?.input_tokens,
        completion: data?.usage?.output_tokens,
      }),
    )
    const text = (data?.content ?? [])
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('')
      .trim()
    const calls = last ? [] : (data?.content ?? []).filter((b) => b.type === 'tool_use')

    if (calls.length === 0) {
      const reply = withEarlierMarkers(text, earlier)
      // After tools ran, an empty reply is returned as such: auto-reply
      // turns it into a visible handoff instead of failing silently.
      if (!reply && round === 1) {
        throw new AiError('Anthropic returned an empty response.', {
          code: 'empty_response',
        })
      }
      return { text: reply, usage }
    }

    earlier.push(text)
    const results = []
    for (const call of calls) {
      const outcome = await tools!.run({ name: call.name ?? '', input: call.input ?? {} })
      results.push({
        type: 'tool_result',
        tool_use_id: call.id,
        content: outcome.content,
        is_error: outcome.isError,
      })
    }
    transcript.push(
      { role: 'assistant', content: data!.content },
      { role: 'user', content: results },
    )
  }
}
