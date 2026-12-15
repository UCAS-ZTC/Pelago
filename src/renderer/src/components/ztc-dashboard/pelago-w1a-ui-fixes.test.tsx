// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'

const mocks = vi.hoisted(() => ({
  upsertZtcEventRule: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({})),
  callRuntimeRpc: vi.fn(),
  bots: [] as Bot[]
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn(), warning: vi.fn() }
}))
vi.mock('../ztc-events/ztc-events-client', () => ({
  configureZtcWebhook: vi.fn(),
  getZtcWebhookStatus: vi.fn(),
  upsertZtcEventRule: (...args: unknown[]) => mocks.upsertZtcEventRule(...args)
}))
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => mocks.bots
}))
vi.mock('@/lib/bot-hosts', () => ({
  botTarget: () => ({ kind: 'local' }),
  ownBotHost: () => ({ target: { kind: 'local' } })
}))
vi.mock('@/lib/bots-changed-window-event', () => ({
  onBotsChanged: () => () => {}
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => mocks.callRuntimeRpc(...args)
}))

import { executePelagoPlaybook } from './pelago-playbook-actions'
import { ZtcLiveTasksBlock } from './ZtcLiveSummaryBlocks'
import { ZtcSharedMemoryTab } from '../settings/bots/ztc-shared/ZtcSharedMemoryTab'

const mockT = (_key: string, fallback: string, vars?: Record<string, string | number>) =>
  vars
    ? Object.entries(vars).reduce((acc, [k, v]) => acc.replaceAll(`{{${k}}}`, String(v)), fallback)
    : fallback

function makeBot(index: number): Bot {
  return {
    id: `bot-${index}`,
    name: `Bot ${index}`,
    hostId: 'local',
    folder: `bot-${index}`,
    folderWorkspaceId: `fw-${index}`,
    agent: 'pelago-direct',
    avatar: null,
    chatSessionId: null,
    paused: false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    createdAt: 1,
    updatedAt: 1
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.bots = []
})

afterEach(() => {
  cleanup()
})

describe('Pelago W1-A UI fixes (hierarchy playbook, live tasks >8 bots, offline shared topics)', () => {
  it('hierarchy-escalation playbook creates a 0-token briefing card rule without duplicating $manager wake', async () => {
    const ok = await executePelagoPlaybook('hierarchy-escalation', {
      target: { kind: 'local' },
      firstBotId: 'bot-1',
      t: mockT as never,
      onNavigateSection: vi.fn(),
      onCardsChanged: vi.fn(async () => {}),
      onEventsChanged: vi.fn(async () => {})
    })
    expect(ok).toBe(true)
    expect(mocks.upsertZtcEventRule).toHaveBeenCalledTimes(1)
    const rule = (
      mocks.upsertZtcEventRule.mock.calls[0] as unknown as [
        { routes: { action: { kind: string; cardId?: string; shared?: boolean } }[] }
      ]
    )[0]
    expect(rule.routes[0]?.action.kind).toBe('upsert_card')
    expect(rule.routes[0]?.action.cardId).toBe('pelago-hierarchy-escalations')
    expect(rule.routes[0]?.action.shared).toBe(true)
  })

  it('ZtcLiveTasksBlock loads tasks beyond the first 8 bots and supports Show all / Show less toggle', async () => {
    mocks.bots = Array.from({ length: 10 }, (_, idx) => makeBot(idx + 1))
    mocks.callRuntimeRpc.mockImplementation(
      async (_target: unknown, _method: string, params: { botId: string }) => {
        const num = Number(params.botId.replace('bot-', ''))
        return {
          items: [
            {
              uid: `item-${num}`,
              number: num,
              title: `Task from Bot ${num}`,
              status: 'in_progress',
              lastActivityAt: num * 100
            }
          ]
        }
      }
    )

    render(<ZtcLiveTasksBlock limit={6} />)

    // Bot 10 & Bot 9 (indices 9 and 8, past the old .slice(0, 8) cap!) MUST be fetched and shown!
    await waitFor(() => {
      expect(screen.getByText('Task from Bot 10')).toBeTruthy()
      expect(screen.getByText('Task from Bot 9')).toBeTruthy()
    })
    expect(screen.getByText('Showing 6 of 10')).toBeTruthy()
    expect(screen.queryByText('Task from Bot 1')).toBeNull()

    // Clicking Show all expands all 10 tasks
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }))
    expect(screen.getByText('Task from Bot 1')).toBeTruthy()
    expect(screen.getByText('Showing 10 of 10')).toBeTruthy()
  })

  it('ZtcSharedMemoryTab forwards offline prop to ZtcSharedTopicEditor so topic actions are disabled offline', () => {
    render(
      <ZtcSharedMemoryTab
        memory=""
        topics={['architecture.md']}
        offline={true}
        onReload={vi.fn(async () => {})}
      />
    )
    const topicBtn = screen.getByRole('button', { name: /memory\/architecture\.md/i })
    const newTopicBtn = screen.getByRole('button', { name: /New topic/i })
    expect((topicBtn as HTMLButtonElement).disabled).toBe(true)
    expect((newTopicBtn as HTMLButtonElement).disabled).toBe(true)
  })
})
