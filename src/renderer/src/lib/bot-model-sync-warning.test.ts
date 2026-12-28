import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createNonSecureContextUuid } from '../../../shared/identifiers/non-secure-context-uuid'
import { readBotChangeScopeWithItems } from '../../../shared/bots/bot-change-scope'
import { showModelSyncWarning } from './bot-model-sync-warning'

const mocks = vi.hoisted(() => ({
  call: vi.fn(),
  toast: { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
}))
vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('./bot-hosts', () => ({ callBotRpc: mocks.call }))
vi.mock('./bot-catalog-snapshot', () => ({ readHostBots: () => [{ id: 'bot-a', name: 'Scout' }] }))
vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string, vars?: Record<string, string>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_, key: string) => String(vars?.[key]))
}))

describe('Model sync warning and scoped retry', () => {
  const bot = { id: 'bot-a', hostId: 'local' } as const
  const warning = { retryId: createNonSecureContextUuid(), homeFailed: true, groupFailures: 2, lookupFailed: false }

  beforeEach(() => { vi.resetAllMocks() })

  it('names the affected room and sends only its retry token', async () => {
    const targets = ['Design', 'Research'].map((room) => ({ room, retryId: createNonSecureContextUuid() }))
    showModelSyncWarning(bot, { ...warning, homeFailed: false, targets })
    expect(mocks.toast.warning).toHaveBeenCalledTimes(2)
    const options = mocks.toast.warning.mock.calls[1]![1]
    expect(options.description).toContain('Research')
    mocks.call.mockResolvedValueOnce({ retried: true })
    options.action.onClick()
    await vi.waitFor(() => expect(mocks.toast.success).toHaveBeenCalledOnce())
    expect(mocks.call).toHaveBeenCalledWith(bot, 'bots.update', {
      botId: bot.id, updates: {}, retryModelSyncId: targets[1]!.retryId
    })
  })

  it('puts more rooms than the screen shows into one notice that names them all', () => {
    const targets = ['A', 'B', 'C', 'D'].map((room) => ({ room, retryId: createNonSecureContextUuid() }))
    showModelSyncWarning(bot, { ...warning, homeFailed: false, groupFailures: 4, targets })
    expect(mocks.toast.warning).toHaveBeenCalledOnce()
    const options = mocks.toast.warning.mock.calls[0]![1]
    expect(options.description).toContain('A, B, C, D')
    expect(options.id).toEqual(warning.retryId)
  })

  it('survives preload parsing, reports partial application and sends only the host-issued retry ID', async () => {
    const notice = readBotChangeScopeWithItems({
      kinds: ['bot'], botIds: [bot.id], modelSyncWarning: warning
    })
    expect(notice?.modelSyncWarning).toEqual(warning)
    showModelSyncWarning(bot, warning)
    const [title, options] = mocks.toast.warning.mock.calls[0]!
    expect(title).toContain('Scout')
    expect(options.description).toContain('main chat')
    expect(options.description).toContain('2')
    expect(options.id).toEqual(warning.retryId)
    mocks.call.mockResolvedValueOnce({ retried: true })
    options.action.onClick()
    await vi.waitFor(() => expect(mocks.toast.success).toHaveBeenCalledOnce())
    expect(mocks.call).toHaveBeenCalledWith(bot, 'bots.update', {
      botId: bot.id, updates: {}, retryModelSyncId: warning.retryId
    })
  })

  it('shows a new warning for remaining failures and rejects stale or malformed results', async () => {
    const again = { ...warning, retryId: createNonSecureContextUuid(), groupFailures: 0, lookupFailed: true }
    mocks.call.mockResolvedValueOnce({ retried: true, modelSyncWarning: again })
      .mockRejectedValueOnce(new Error('private detail'))
    showModelSyncWarning(bot, warning)
    mocks.toast.warning.mock.calls[0]![1].action.onClick()
    await vi.waitFor(() => expect(mocks.toast.warning).toHaveBeenCalledTimes(2))
    const options = mocks.toast.warning.mock.calls[1]![1]
    expect(options.id).toEqual(again.retryId)
    expect(options.description).toContain('could not be checked')
    options.action.onClick()
    await vi.waitFor(() => expect(mocks.toast.error).toHaveBeenCalledOnce())
    expect(mocks.toast.success).not.toHaveBeenCalled()
    expect(mocks.toast.error.mock.calls[0]![0]).not.toContain('private detail')
    expect(readBotChangeScopeWithItems({
      kinds: ['bot'], modelSyncWarning: { ...warning, groupFailures: -1 }
    })?.modelSyncWarning).toBeUndefined()
  })
})
