// @vitest-environment happy-dom
// Quick Chat says what really happened to a message for the Chief of Staff, a refusal included.
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  modelReady: vi.fn<() => Promise<boolean | null>>(async () => true),
  openBotHomeTab: vi.fn<(bot: unknown, options?: unknown) => Promise<boolean>>(async () => true),
  deliver: vi.fn(async () => ({ ok: true, kind: 'sent', worktreeId: 'wt-1' })),
  toastWarning: vi.fn(),
  toastError: vi.fn(),
  bots: [] as Record<string, unknown>[]
}))

vi.mock('sonner', () => ({ toast: { warning: mocks.toastWarning, error: mocks.toastError } }))
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => mocks.bots,
  openBotHomeTab: mocks.openBotHomeTab
}))
vi.mock('@/components/ztc-dashboard/pelago-welcome-starter-options', () => ({
  checkWelcomeModelFabricReady: mocks.modelReady
}))
vi.mock('@/pelago-shell/pelago-ide-direct-prompt-delivery', () => ({
  deliverPromptToActiveWorktreeAgent: mocks.deliver
}))

import { QuickChatMainBridge } from './QuickChatMainBridge'

const chief = {
  id: 'bot-chief',
  hostId: 'local',
  name: 'Ada',
  agent: 'pelago-direct',
  org: { role: 'chief' }
}

type Dispatch = (payload: Record<string, unknown>) => void

async function sendFromQuickChat(contextChip: unknown = null): Promise<{ role: string; text: string }> {
  let dispatch: Dispatch | undefined
  const syncFromMain = vi.fn<(update: Record<string, unknown>) => Promise<void>>(async () => {})
  ;(window as unknown as { api: Record<string, unknown> }).api = {
    quickChat: {
      syncFromMain,
      onDispatchToMain: (listener: Dispatch) => {
        dispatch = listener
        return () => {}
      },
      onExpandInMain: () => () => {}
    }
  }
  render(<QuickChatMainBridge />)
  dispatch?.({ messageId: 'm1', text: 'Plan the week', contextChip, target: { botId: null } })
  const replyOf = (): unknown => syncFromMain.mock.calls.find(([update]) => update.reply)?.[0].reply
  await waitFor(() => expect(replyOf()).toBeTruthy())
  return replyOf() as { role: string; text: string }
}

describe('QuickChatMainBridge', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.bots = [chief]
    mocks.modelReady.mockResolvedValue(true)
    mocks.openBotHomeTab.mockResolvedValue(true)
  })
  afterEach(cleanup)

  it('says the message was sent only after the Chief of Staff took it', async () => {
    const reply = await sendFromQuickChat()
    expect(mocks.openBotHomeTab).toHaveBeenCalledWith(chief, { send: 'Plan the week', ownWords: true })
    expect(reply).toMatchObject({ role: 'assistant', text: expect.stringMatching(/^Sent to Ada/) })
  })

  it('does not pass a window title off as the owner\'s words', async () => {
    await sendFromQuickChat({ appName: 'Browser', windowTitle: 'D:\\private' })
    expect(mocks.openBotHomeTab).toHaveBeenCalledWith(chief, {
      send: '[Context: Browser \u2014 D:\\private]\nPlan the week'
    })
  })

  it('says the message was not sent, and why, when the host refuses it', async () => {
    mocks.openBotHomeTab.mockRejectedValue(new Error('The host is offline.'))
    const reply = await sendFromQuickChat()
    expect(reply).toMatchObject({ role: 'system', text: 'Not sent to Ada: The host is offline.' })
    expect(mocks.toastError).toHaveBeenCalledWith('The host is offline.')
  })

  it('does not send without an AI model and says what to do', async () => {
    mocks.modelReady.mockResolvedValue(false)
    const reply = await sendFromQuickChat()
    expect(mocks.openBotHomeTab).not.toHaveBeenCalled()
    expect(reply.role).toBe('system')
    expect(reply.text).toMatch(/^No AI model is connected yet/)
    expect(mocks.toastWarning).toHaveBeenCalledTimes(1)
  })

  it('says the text waits in the main window when Pelago Direct could not send it', async () => {
    mocks.bots = []
    mocks.deliver.mockResolvedValue({ ok: true, kind: 'drafted', worktreeId: 'wt-1' })
    const reply = await sendFromQuickChat()
    expect(reply).toMatchObject({ role: 'system', text: expect.stringMatching(/^Not sent yet/) })
  })
})
