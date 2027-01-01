// A step whose request waits for a yes ends its turn; the step goes on in the turn the result opens.
import { describe, expect, it, vi } from 'vitest'
import { PipelineSessionWaiterRegistry } from './pelago-pipeline-session-waiters'

vi.mock('../../pelago-tools/entrance/tool-entrance-runtime', () => ({
  isTurnWaitingForToolResult: (_sessionId: string, turnId: string | undefined) => turnId === 'asks'
}))

const settledAfter = async (settle: (registry: PipelineSessionWaiterRegistry) => void) => {
  const registry = new PipelineSessionWaiterRegistry()
  let result: string | null = null
  void registry
    .waitForTurn('run', 'bot', 'chat', 60_000, new AbortController().signal)
    .then((settled) => (result = settled.ok ? settled.text : `failed: ${settled.error}`))
  settle(registry)
  await new Promise((resolve) => setTimeout(resolve, 0))
  return result
}

describe('a step whose request waits for a yes', () => {
  it('does not take the turn that only waits, told once or twice', async () => {
    const waits = { sessionId: 'chat', turnId: 'asks', ok: true, text: 'I wait for a yes.' }
    expect(await settledAfter((registry) => registry.settle(waits))).toBeNull()
    expect(
      await settledAfter((registry) => {
        registry.settle(waits)
        registry.settle(waits)
        registry.settle({ ...waits, turnId: 'result', text: 'The server is restarted.' })
      })
    ).toBe('The server is restarted.')
  })

  it('fails when that turn failed or was stopped', async () => {
    expect(
      await settledAfter((registry) =>
        registry.settle({ sessionId: 'chat', turnId: 'asks', ok: false, text: '', error: 'stopped' })
      )
    ).toBe('failed: stopped')
  })
})
