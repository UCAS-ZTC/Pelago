// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../../../../shared/bot-types'
import { useNativeChatHarnessSwitch } from './use-native-chat-harness-switch'

const mocks = vi.hoisted(() => ({
  requestHarnessSwitch: vi.fn().mockResolvedValue(true)
}))

vi.mock('./request-native-chat-harness-switch', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    requestHarnessSwitch: (...args: unknown[]) => mocks.requestHarnessSwitch(...args)
  }
})
vi.mock('@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability', () => ({
  useStructuredAgentSessionHostCapabilityState: () => 'supported'
}))
vi.mock('@/lib/bot-catalog', () => ({
  updateBot: vi.fn().mockResolvedValue(undefined)
}))

const claudeBot = {
  id: 'bot-1',
  name: 'Ada',
  hostId: 'local',
  agent: 'claude',
  permissionMode: 'accept-edits',
  modelFabric: { providerId: 'prov-1', modelId: 'claude-sonnet-4' },
  chatSessionId: 'session-1'
} as unknown as Bot

describe('useNativeChatHarnessSwitch restoring bot default permission mode', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('computes permissionMode for the bot target agent instead of the old active agent when inheriting bot default', async () => {
    const { result } = renderHook(() =>
      useNativeChatHarnessSwitch({
        sessionId: 'session-1',
        target: { kind: 'local' },
        activeAgent: 'codex',
        activeModelFabric: null,
        pendingSwitch: null,
        fence: 1,
        transportEnabled: true,
        bot: claudeBot
      })
    )

    await act(async () => {
      await result.current?.switchTo('codex', undefined, 'session', 'inherit')
    })

    expect(mocks.requestHarnessSwitch).toHaveBeenCalledWith(
      expect.objectContaining({
        agent: 'claude',
        permissionMode: 'accept-edits'
      })
    )
  })

  it('also preserves bot permissionMode when restoring from a non-bot external agent such as opencode', async () => {
    const { result } = renderHook(() =>
      useNativeChatHarnessSwitch({
        sessionId: 'session-1',
        target: { kind: 'local' },
        activeAgent: 'opencode',
        activeModelFabric: null,
        pendingSwitch: null,
        fence: 1,
        transportEnabled: true,
        bot: claudeBot
      })
    )

    await act(async () => {
      await result.current?.switchTo('opencode', undefined, 'session', 'inherit')
    })

    expect(mocks.requestHarnessSwitch).toHaveBeenCalledWith(
      expect.objectContaining({
        agent: 'claude',
        permissionMode: 'accept-edits'
      })
    )
  })
})
