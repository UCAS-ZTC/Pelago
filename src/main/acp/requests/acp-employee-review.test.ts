import { expect, it, vi } from 'vitest'
import { ANTIGRAVITY_ACP_DIALECT } from '../acp-dialects/antigravity-dialect'
import { AcpItemOwnership } from '../timeline/acp-item-ownership'
import { AcpToolTimeline } from '../timeline/acp-tool-timeline'
import { AcpStructuredPrompts } from './acp-structured-prompts'
import { translateAcpRequest } from './acp-timeline-requests'

function waiting() {
  const awaitRequests = vi.fn()
  const lane = { agentTurn: { awaitRequests } }
  return {
    awaitRequests,
    prompts: new AcpStructuredPrompts(
      () => lane as never,
      () => true
    )
  }
}

it('keeps the agent waiting while the host decides, and Stop ends it', async () => {
  const { prompts, awaitRequests } = waiting()
  let seen: AbortSignal | undefined
  const review = prompts.underReview(new AbortController().signal, (signal) => {
    seen = signal
    return new Promise(() => {})
  })
  expect(prompts.size).toBe(1)
  expect(awaitRequests).toHaveBeenLastCalledWith(true)
  prompts.withdrawAll()
  expect(await review).toBeNull()
  expect(seen?.aborted).toBe(true)
  expect(prompts.size).toBe(0)
  expect(awaitRequests).toHaveBeenLastCalledWith(false)
})

it('ends with the request of the agent too', async () => {
  const { prompts } = waiting()
  const agent = new AbortController()
  const review = prompts.underReview(agent.signal, () => new Promise(() => {}))
  agent.abort()
  expect(await review).toBeNull()
  expect(await prompts.underReview(new AbortController().signal, async () => 7)).toEqual({ decided: 7 })
})

it('says on the card what agy asks: the command, or the tool with its server and input', () => {
  const tools = new AcpToolTimeline(new AcpItemOwnership())
  const ask = (rawInput: unknown) => {
    tools.translate(
      { toolCallId: 'c1', title: 'MCP Tool list_orders', kind: 'execute', status: 'pending', rawInput },
      ANTIGRAVITY_ACP_DIALECT,
      { thread: 's1' }
    )
    const { presentation } = translateAcpRequest(
      'session/request_permission',
      {
        sessionId: 's1',
        toolCall: { toolCallId: 'c1', title: 'MCP Tool list_orders' },
        options: [{ optionId: 'allow', kind: 'allow_once', name: 'Allow' }]
      },
      1,
      { sessionId: 's1', dialect: ANTIGRAVITY_ACP_DIALECT, tools }
    )
    return presentation?.body
  }
  expect(ask({ ServerName: 'shop-orders', ToolName: 'list_orders', Arguments: { a: 1 } })).toMatchObject({
    title: 'Use tool: shop-orders / list_orders',
    detail: '{\n  "a": 1\n}'
  })
  expect(ask({ CommandLine: 'python x.py' })).toMatchObject({
    title: 'Run shell command',
    detail: 'python x.py'
  })
})
