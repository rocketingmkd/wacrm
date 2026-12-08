import { AiError, type AiUsage, type ProviderResult } from '../types'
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

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions'

interface OpenAiResponse {
  choices?: {
    message?: {
      content?: string | null
      tool_calls?: { id: string; function?: { name?: string; arguments?: string } }[]
    }
  }[]
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    total_tokens?: number
  }
}

/** Arguments arrive as a JSON string; anything else becomes empty input,
 *  which the tool's own validation then refuses. */
function parseArguments(raw: string | undefined): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw || '{}')
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/**
 * Call OpenAI's Chat Completions endpoint with the caller's own key.
 * Returns the raw assistant text + token usage (handoff parsing happens
 * in `generateReply`). With `tools`, runs the call → tool → result loop.
 */
export async function generateOpenAi(args: ProviderArgs): Promise<ProviderResult> {
  const { apiKey, model, systemPrompt, messages, timeoutMs, tools } = args
  const transcript: unknown[] = [
    { role: 'system', content: systemPrompt },
    ...mergeConsecutive(messages),
  ]
  const earlier: string[] = []
  let usage: AiUsage | null = null

  for (let round = 1; ; round++) {
    const last = !tools || round >= MAX_TOOL_ROUNDS

    let res: Response
    try {
      res = await fetch(OPENAI_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: transcript,
          max_completion_tokens: MAX_OUTPUT_TOKENS,
          ...(tools && {
            tools: tools.specs.map((t) => ({
              type: 'function',
              function: { name: t.name, description: t.description, parameters: t.parameters },
            })),
            tool_choice: last ? 'none' : 'auto',
          }),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (err) {
      throw toNetworkError(err)
    }

    if (!res.ok) {
      throw await providerHttpError('OpenAI', res)
    }

    const data = (await res.json().catch(() => null)) as OpenAiResponse | null
    usage = addUsage(
      usage,
      normalizeUsage({
        prompt: data?.usage?.prompt_tokens,
        completion: data?.usage?.completion_tokens,
        total: data?.usage?.total_tokens,
      }),
    )
    const message = data?.choices?.[0]?.message
    const text = typeof message?.content === 'string' ? message.content : ''
    const calls = last ? [] : (message?.tool_calls ?? [])

    if (calls.length === 0) {
      const reply = tools ? withEarlierMarkers(text.trim(), earlier) : text
      // After tools ran, an empty reply is returned as such: auto-reply
      // turns it into a visible handoff instead of failing silently.
      if (!reply.trim() && round === 1) {
        throw new AiError('OpenAI returned an empty response.', {
          code: 'empty_response',
        })
      }
      return { text: reply, usage }
    }

    earlier.push(text)
    transcript.push(message)
    for (const call of calls) {
      const outcome = await tools!.run({
        name: call.function?.name ?? '',
        input: parseArguments(call.function?.arguments),
      })
      transcript.push({ role: 'tool', tool_call_id: call.id, content: outcome.content })
    }
  }
}
