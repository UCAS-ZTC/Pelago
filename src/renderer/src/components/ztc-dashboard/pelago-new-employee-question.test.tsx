// @vitest-environment happy-dom
// A new employee's question showed on their own row only: Home read with the list of employees from before they were
// there. The real employee list, notices and stores; only the host behind them is made up.
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChangeKind, BotNeedsYouCounts } from '../../../../shared/bots/bot-change-scope'

type HostItem = { uid: string; title: string; status: string }
const host = vi.hoisted(() => ({
  bots: [] as { id: string; name: string; paused: boolean }[],
  items: {} as Record<string, unknown[]>,
  at: 0,
  listDelay: 0,
  itemReads: 0,
  heldReads: null as Promise<void> | null
}))

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() })
}))
vi.mock('@/components/dashboard/snapshot/useLiveDashboardSnapshot', () => ({
  useLiveDashboardSnapshot: () => ({ cards: [] })
}))
vi.mock('@/components/activity/inbox/use-live-access-requests', () => ({
  useLiveAccessRequests: () => []
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  callRuntimeRpc: async (_target: unknown, method: string, params?: { botId?: string }) => {
    switch (method) {
      case 'bots.list': {
        const answer = { bots: structuredClone(host.bots), needsYou: counted(), needsYouAt: ++host.at }
        await new Promise((resolve) => setTimeout(resolve, host.listDelay))
        return answer
      }
      case 'bots.items.owner.list': {
        host.itemReads += 1
        const items = structuredClone(host.items[params?.botId ?? ''] ?? [])
        await host.heldReads
        return { items }
      }
      case 'bots.org.ownerWaiting':
        return { stuck: [], stuckCount: 0, results: [], resultCount: 0, quiet: [], nextAt: null }
      case 'bots.org.state':
        return ORG_STATE
      case 'pelago.pipelines.drafts.list':
        return { drafts: [] }
      default:
        return {}
    }
  }
}))

import { readBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { followBotHostNotices, refreshBotHost } from '@/lib/bot-host-refresh'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { usePelagoRailAttention } from '../app-rail/use-pelago-rail-attention'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import { resetPelagoOrgStateForTests } from '../pelago-org/use-pelago-org-state'
import { PelagoBriefingDecisionsCard } from './PelagoBriefingDecisionsCard'
import { refreshOwnerBotItems, resetOwnerBotItemsForTests } from './pelago-owner-bot-items-store'
import { resetOwnerWaitingForTests } from './pelago-owner-waiting-store'
import { resetPelagoTriageStoreForTests } from './pelago-triage-snooze-store'

const ORG_STATE = {
  tree: [],
  governancePolicy: 'balanced',
  defaultDelegationTimeoutMinutes: 15,
  chiefGroupTriage: true,
  recentAudits: [],
  pendingProposals: [],
  delegations: []
} as unknown as PelagoOrgStateSnapshot

function counted(): Record<string, number> {
  return Object.fromEntries(
    Object.entries(host.items as Record<string, HostItem[]>).map(([botId, items]) => [
      botId,
      items.filter((item) => item.status === 'needs_you').length
    ])
  )
}

/** As the host sends it: a notice about items carries the counts. */
async function notice(...kinds: BotChangeKind[]): Promise<void> {
  const needsYou: BotNeedsYouCounts = { counts: counted(), at: ++host.at }
  await act(async () => {
    emitBotsChangedWindowEvent('local', { kinds, ...(kinds.includes('items') ? { needsYou } : {}) })
  })
}

async function hire(id: string): Promise<void> {
  host.bots = [...host.bots, { id, name: id.toUpperCase(), paused: false }]
  await notice('bot')
}
async function change(id: string, more: Partial<{ name: string; paused: boolean }>): Promise<void> {
  host.bots = host.bots.map((bot) => (bot.id === id ? { ...bot, ...more } : bot))
  await notice('bot')
}
function question(botId: string, title = `Question of ${botId}`): void {
  const item = {
    uid: `item-${title}`,
    number: 1,
    owner: { botId, name: botId },
    title,
    status: 'needs_you',
    question: { eventId: 'e1', text: `${title}?` },
    links: [],
    version: 1,
    snoozedUntil: null,
    lastActivityAt: 1_000,
    createdAt: 1_000,
    updatedAt: 1_000,
    closedAt: null
  }
  host.items = { ...host.items, [botId]: [...(host.items[botId] ?? []), item] }
}
async function ask(botId: string, title?: string): Promise<void> {
  question(botId, title)
  await notice('items')
}

function Home(): React.JSX.Element {
  const bots = useSyncExternalStore(subscribeToBotChanges, readBots) as readonly Bot[]
  return (
    <TooltipProvider>
      <PelagoBriefingDecisionsCard
        hostId="local"
        bots={bots}
        orgState={ORG_STATE}
        target={{ kind: 'local' }}
        refreshSeq={0}
        onNavigateSection={() => {}}
        onRefreshOrg={async () => {}}
      />
    </TooltipProvider>
  )
}

let stopFollowing: () => void = () => {}
let card: HTMLElement
let sidebar: () => number

async function openHome(): Promise<void> {
  const rail = renderHook(() => usePelagoRailAttention())
  sidebar = () => rail.result.current.homeNeedsYou
  card = render(<Home />).container
  await act(async () => refreshBotHost('local'))
}
const reads = (selector: string): string | null | undefined => card.querySelector(selector)?.textContent
const titles = (): string[] =>
  [...card.querySelectorAll('[data-pelago-briefing-decision-row]')].map((row) => row.textContent ?? '')

async function showsWaiting(count: number): Promise<void> {
  await waitFor(() => expect(sidebar()).toBe(count), { timeout: 1_500 })
  expect(titles()).toHaveLength(count)
  if (count > 0) {
    expect(reads('[data-pelago-briefing-decisions-total]')).toBe(String(count))
    expect(reads('[data-pelago-decisions-tab="reply"]')).toContain(String(count))
  }
}

/** Long enough for every read a notice starts. */
const settle = (): Promise<void> =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400))
  })

beforeEach(async () => {
  host.bots = [{ id: 'ada', name: 'ADA', paused: false }]
  host.items = {}
  host.listDelay = 0
  host.itemReads = 0
  host.heldReads = null
  resetPelagoOrgStateForTests()
  resetOwnerBotItemsForTests()
  resetOwnerWaitingForTests()
  resetPelagoTriageStoreForTests()
  stopFollowing = followBotHostNotices()
  await openHome()
})
afterEach(() => {
  cleanup()
  stopFollowing()
})

describe("a new employee's question on Home", () => {
  it('is there when the employee was hired first and asks later', async () => {
    await hire('bo')
    await settle()
    await ask('bo')
    await showsWaiting(1)
    expect(titles()[0]).toContain('Question of bo')
  })

  it('is there when the question is heard before the employee is listed', async () => {
    host.bots = [...host.bots, { id: 'bo', name: 'BO', paused: false }]
    await ask('bo')
    await settle()
    await notice('bot')
    await showsWaiting(1)
  })

  it('is there for two employees hired and asking at once', async () => {
    await hire('bo')
    await hire('cy')
    await settle()
    await ask('bo')
    await ask('cy')
    await showsWaiting(2)
  })

  it('comes with a refresh pressed while a read runs', async () => {
    await ask('ada')
    await showsWaiting(1)
    await hire('bo')
    await settle()
    let release: () => void = () => {}
    host.heldReads = new Promise((resolve) => (release = resolve))
    const running = refreshOwnerBotItems('local')
    question('bo')
    await notice('items')
    const pressed = refreshOwnerBotItems('local')
    host.heldReads = null
    release()
    await act(async () => Promise.all([running, pressed]))
    await showsWaiting(2)
  })
})

describe('an employee who was there before', () => {
  it('is counted when one notice tells of a change and a question, and the list comes late', async () => {
    host.listDelay = 350
    question('ada')
    await notice('bot', 'items')
    await showsWaiting(1)
  })

  it('takes the question along when deleted', async () => {
    await ask('ada')
    await showsWaiting(1)
    host.bots = []
    host.items = {}
    await notice('bot')
    await showsWaiting(0)
  })

  it('is shown under the new name, also for what is asked after it', async () => {
    await ask('ada')
    await showsWaiting(1)
    await change('ada', { name: 'Grace' })
    await waitFor(() => expect(titles()[0]).toContain('Grace'))
    await ask('ada', 'Second')
    await showsWaiting(2)
  })

  it('waits while paused and is back when resumed, with what was asked meanwhile', async () => {
    await ask('ada')
    await showsWaiting(1)
    await change('ada', { paused: true })
    await showsWaiting(0)
    await ask('ada', 'Second')
    await settle()
    await showsWaiting(0)
    await change('ada', { paused: false })
    await showsWaiting(2)
  })
})
