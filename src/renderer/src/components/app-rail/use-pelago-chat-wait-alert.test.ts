// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { reveal, syncChatWait, botStore } = vi.hoisted(() => ({
  reveal: vi.fn(),
  syncChatWait: vi.fn(),
  botStore: {
    bots: [] as { hostId: 'local'; folderWorkspaceId: string; name: string; paused: boolean }[],
    listeners: new Set<() => void>()
  }
}))
vi.mock('@/components/dashboard/navigation/reveal-dashboard-agent', () => ({
  revealDashboardAgent: reveal
}))
vi.mock('@/components/pelago-org/pelago-approval-alert', () => ({
  syncPelagoChatWaitAlert: syncChatWait
}))
vi.mock('@/lib/bot-catalog-snapshot', () => ({
  readBots: () => botStore.bots,
  subscribeToBotChanges: (listener: () => void) => {
    botStore.listeners.add(listener)
    return () => {
      botStore.listeners.delete(listener)
    }
  }
}))

import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import { LOCAL_EXECUTION_HOST_ID as HOST } from '../../../../shared/execution-host/execution-host'
import { pelagoChatWaits, usePelagoChatWaitAlert } from './use-pelago-chat-wait-alert'

beforeEach(() => {
  vi.clearAllMocks()
  botStore.bots = []
  botStore.listeners.clear()
})

const writer = { hostId: 'local' as const, folderWorkspaceId: 'fw-1', name: 'Writer', paused: false }

function card(over: Partial<DashboardCard> = {}): DashboardCard {
  return {
    paneKey: 'pane-1',
    bucket: 'attention',
    unseen: true,
    stateChangedAt: 10,
    repoId: 'repo',
    worktreeId: 'folder:fw-1',
    tabId: 'tab-1',
    leafId: null,
    askSummary: 'Write file: count.ps1',
    ...over
  } as DashboardCard
}

describe('pelagoChatWaits', () => {
  it('names the employee and opens the chat that waits', () => {
    const [wait] = pelagoChatWaits([card()], [writer], HOST)
    expect(wait?.botName).toBe('Writer')
    wait?.open()
    expect(reveal).toHaveBeenCalledWith(expect.objectContaining({ tabId: 'tab-1' }))
  })

  it('counts the next question in one chat as a new wait, newest first', () => {
    const ids = pelagoChatWaits(
      [card(), card({ stateChangedAt: 20 })],
      [writer],
      HOST
    ).map(({ id }) => id)
    expect(ids).toEqual(['pane-1:20', 'pane-1:10'])
  })

  it.each([
    ['still working', card({ bucket: 'working' }), writer],
    ['already opened by the owner', card({ unseen: false }), writer],
    ['a coding chat outside the company', card({ worktreeId: 'repo::/tmp/x' }), writer],
    ['a paused employee', card(), { ...writer, paused: true }]
  ])('leaves out %s', (_label, item, bot) => {
    expect(pelagoChatWaits([item], [bot], HOST)).toEqual([])
  })
})

describe('usePelagoChatWaitAlert', () => {
  it('alerts as soon as the employee list loads after the waiting card is already mounted', () => {
    const cards = [card()]
    renderHook(() => usePelagoChatWaitAlert(HOST, cards))
    expect(syncChatWait).toHaveBeenLastCalledWith(HOST, [])

    act(() => {
      botStore.bots = [writer]
      for (const listener of botStore.listeners) {
        listener()
      }
    })

    expect(syncChatWait).toHaveBeenLastCalledWith(HOST, [
      expect.objectContaining({ id: 'pane-1:10', botName: 'Writer' })
    ])
  })
})
