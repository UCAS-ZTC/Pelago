// @vitest-environment happy-dom
// "Needs your decision" with the real tables behind it: one number everywhere, every waiting task reachable, and each
// matter opened where it can be settled.
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { PelagoOrgStore } from '../../../../main/bots/pelago-org/pelago-org-store'
import type { Bot } from '../../../../shared/bot-types'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'

const host = vi.hoisted(() => ({
  store: null as unknown,
  bots: [] as unknown[],
  items: [] as unknown[],
  shown: null as unknown,
  asked: [] as { method: string; params: Record<string, unknown> }[],
  older: false,
  down: false
}))

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), dismiss: vi.fn() })
}))
vi.mock('@/components/dashboard/snapshot/useLiveDashboardSnapshot', () => ({
  useLiveDashboardSnapshot: () => ({ cards: [] })
}))
vi.mock('@/components/activity/inbox/use-live-access-requests', () => ({
  useLiveAccessRequests: () => []
}))
vi.mock('@/components/ztc-dashboard/use-pelago-host-selection', () => ({
  useSelectedPelagoHostId: () => 'local'
}))
vi.mock('@/lib/bot-catalog-snapshot', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readBots: () => host.bots,
  readBotItemsNeedingOwner: () => host.items.length,
  subscribeToBotChanges: () => () => {}
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  callRuntimeRpc: async (_target: unknown, method: string, params: Record<string, unknown>) => {
    host.asked.push({ method, params })
    const store = host.store as PelagoOrgStore
    if (host.down) {
      throw new Error('connection lost')
    }
    switch (method) {
      case 'bots.org.ownerWaiting':
        if (host.older) {
          throw refusal('method_not_found')
        }
        return store.readOwnerWaiting({
          ...(params as unknown as Parameters<PelagoOrgStore['readOwnerWaiting']>[0]),
          now: Date.now()
        })
      case 'bots.org.state':
        return orgState()
      case 'bots.delegation.action':
        return {
          delegation: store.updateDelegation(String(params.delegationId), { status: 'accepted' })
        }
      case 'bots.items.owner.list':
        return { items: host.items }
      case 'bots.items.owner.show':
        if (!host.shown) {
          throw refusal('not_found')
        }
        return host.shown
      case 'pelago.pipelines.drafts.list':
        return { drafts: [] }
      default:
        return {}
    }
  }
}))

import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { usePelagoRailAttention } from '../app-rail/use-pelago-rail-attention'
import { resetPelagoOrgStateForTests } from '../pelago-org/use-pelago-org-state'
import { PelagoBriefingDecisionsCard } from './PelagoBriefingDecisionsCard'
import { resetOwnerBotItemsForTests } from './pelago-owner-bot-items-store'
import { resetOwnerWaitingForTests } from './pelago-owner-waiting-store'
import { resetPelagoTriageStoreForTests } from './pelago-triage-snooze-store'

const refusal = (code: string): RuntimeRpcCallError =>
  new RuntimeRpcCallError({ ok: false, error: { code, message: code } } as never)

const ADA = {
  id: 'ada',
  name: 'Ada',
  hostId: 'local',
  agent: 'pelago-direct',
  folderWorkspaceId: 'fw-ada',
  paused: false
} as unknown as Bot
const LONG_REASON = 'no news were found and there is no Word file'
const store = (): PelagoOrgStore => host.store as PelagoOrgStore

function orgState(): PelagoOrgStateSnapshot {
  return {
    tree: [],
    governancePolicy: 'balanced',
    defaultDelegationTimeoutMinutes: 15,
    chiefGroupTriage: true,
    recentAudits: [],
    pendingProposals: store().listOwnerProposals(1_000),
    // As the window reads it: the newest hundred tasks, whatever their state.
    delegations: store().listDelegations({ limit: 100 })
  }
}

function handIn(title: string, at: number, status: 'submitted' | 'failed' = 'submitted'): string {
  const { delegationId } = store().createDelegation(
    { issuerBotId: null, assigneeBotId: 'ada', title, body: 'x' },
    at
  )
  store().updateDelegation(delegationId, { status, summary: 'Done.' }, at)
  return delegationId
}

function request(payload: Record<string, unknown>, action: string, at: number): void {
  store().createProposal(
    {
      actorBotId: action === 'pipeline.gate_approval' ? 'system' : 'ada',
      actorBotName: action === 'pipeline.gate_approval' ? 'Coffee news' : 'Ada',
      action: action as 'bot.configure',
      targetId: 'ada',
      summary: 'Change',
      payloadJson: JSON.stringify(payload)
    },
    at
  )
}

const stuckWorkflow = (at: number): void =>
  request(
    {
      title: 'Write report (check & revise) exhausted 3 revisions',
      prompt: `Check did not pass: ${LONG_REASON} JSON condition evaluated to false.`,
      pausedReason: 'gate_escalated'
    },
    'pipeline.gate_approval',
    at
  )

const navigated = vi.fn()
function show(): HTMLElement {
  return render(
    <TooltipProvider>
      <PelagoBriefingDecisionsCard
        hostId="local"
        bots={[ADA]}
        orgState={orgState()}
        target={{ kind: 'local' }}
        refreshSeq={0}
        onNavigateSection={navigated}
        onRefreshOrg={async () => {}}
      />
    </TooltipProvider>
  ).container
}
const total = (container: HTMLElement): string | null | undefined =>
  container
    .querySelector('[data-pelago-briefing-decisions-total]')
    ?.getAttribute('data-pelago-briefing-decisions-total')

beforeEach(() => {
  host.store = PelagoOrgStore.open(':memory:')
  host.bots = [ADA]
  host.items = []
  host.shown = null
  host.asked = []
  host.older = false
  host.down = false
  navigated.mockReset()
  resetPelagoOrgStateForTests()
  resetOwnerBotItemsForTests()
  resetOwnerWaitingForTests()
  resetPelagoTriageStoreForTests()
})
afterEach(() => {
  cleanup()
  store().dispose()
})

describe('how many matters wait', () => {
  it('says 332 on the card and in the sidebar, and reaches the oldest result', async () => {
    for (let index = 0; index < 330; index += 1) {
      handIn(`Result ${index}`, 1_000 + index)
    }
    request({}, 'bot.configure', 10)
    handIn('Failed long ago', 5, 'failed')
    const card = show()
    const rail = renderHook(() => usePelagoRailAttention())
    await waitFor(() => expect(total(card)).toBe('332'))
    await waitFor(() => expect(rail.result.current.homeNeedsYou).toBe(332))

    fireEvent.click(card.querySelector('[data-pelago-decisions-tab="approve"]')!)
    const rows = [...card.querySelectorAll('[data-pelago-briefing-decision-row]')].map(
      (row) => row.textContent
    )
    // The request someone waits for comes before the results, and of those the newest first.
    expect(rows[0]).toContain('Ada')
    expect(rows[1]).toContain('Result 329')
    expect(rows[2]).toContain('Result 328')

    fireEvent.click(card.querySelector('[data-pelago-decisions-view-all]')!)
    const dialog = await screen.findByRole('dialog')
    for (let left = 301; left > 0; left -= 30) {
      fireEvent.click(
        await within(dialog).findByRole('button', { name: `Show more (${left} left)` })
      )
    }
    expect(await within(dialog).findByText('Result 0')).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: /Show more/ })).toBeNull()
  })

  it('takes away one when a result is accepted', async () => {
    handIn('Poster', 1_000)
    handIn('Menu', 2_000)
    const card = show()
    await waitFor(() => expect(total(card)).toBe('2'))
    fireEvent.click(screen.getByRole('button', { name: 'Review result, Menu' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Accept' }))
    await waitFor(() => expect(total(card)).toBe('1'))
    expect(screen.queryByText('Menu')).toBeNull()
  })

  it('marks as read exactly the results the list shows, and says how many', async () => {
    for (let index = 0; index < 40; index += 1) {
      handIn(`Result ${index}`, 1_000 + index)
    }
    for (let index = 0; index < 25; index += 1) {
      handIn(`Failed ${index}`, 500 + index, 'failed')
    }
    const card = show()
    await waitFor(() => expect(total(card)).toBe('65'))
    fireEvent.click(card.querySelector('[data-pelago-decisions-view-all]')!)
    const dialog = await screen.findByRole('dialog')
    const listed = () => within(dialog).queryAllByText(/^Result \d+$/)
    expect(listed()).toHaveLength(5)
    expect(within(dialog).queryByRole('button', { name: /\(30\)/ })).toBeNull()
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Mark listed results as read (5)' })
    )
    await waitFor(() => expect(total(card)).toBe('60'))

    // The key does the same as the button, and nothing once the list is closed.
    fireEvent.click(within(dialog).getByRole('button', { name: /^Needs approval/ }))
    await waitFor(() => expect(listed()).toHaveLength(30))
    fireEvent.keyDown(window, { key: 'S', ctrlKey: true, shiftKey: true })
    await waitFor(() => expect(total(card)).toBe('30'))
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.keyDown(window, { key: 'S', ctrlKey: true, shiftKey: true })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(total(card)).toBe('30')
  })

  it('counts among the newest tasks on an older host, and says so when nothing could be read', async () => {
    host.older = true
    handIn('Poster', 1_000)
    const card = show()
    await waitFor(() => expect(host.asked.some((c) => c.method === 'bots.org.ownerWaiting')).toBe(true))
    expect(total(card)).toBe('1')
    cleanup()

    resetOwnerWaitingForTests()
    store().updateDelegation(store().listDelegations({})[0]!.delegationId, { status: 'accepted' })
    host.older = false
    host.down = true
    const failed = show()
    await waitFor(() =>
      expect(failed.querySelector('[data-pelago-briefing-card-state="error"]')).not.toBeNull()
    )
    expect(screen.queryByText('Nothing waiting on your decision')).toBeNull()
  })
})

describe('a workflow that stopped', () => {
  it('is something to look at, names no employee where there is none, and gives its long reason once', async () => {
    stuckWorkflow(1_000)
    const card = show()
    const row = card.querySelector<HTMLElement>('[data-pelago-decision-category="stuck"]')!
    const button = within(row).getByRole('button', { name: /^View, / })
    expect(button.getAttribute('data-variant')).toBe('accent')
    expect(row.textContent!.match(/Coffee news/g)).toHaveLength(1)
    fireEvent.click(button)
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent!.split(LONG_REASON)).toHaveLength(2)
  })

  it('opens in the same dialog from the full list', async () => {
    stuckWorkflow(1_000)
    const card = show()
    fireEvent.click(card.querySelector('[data-pelago-decisions-view-all]')!)
    const list = await screen.findByRole('dialog')
    fireEvent.click(within(list).getByRole('button', { name: /^The workflow/ }))
    await waitFor(() =>
      expect(document.querySelector('[data-pelago-briefing-approval-dialog]')).not.toBeNull()
    )
    expect(navigated).not.toHaveBeenCalled()
  })
})

describe("an employee's own matter", () => {
  const item = {
    uid: 'item-1',
    number: 7,
    owner: { botId: 'ada', name: 'Ada' },
    title: 'Model of the new employee',
    description: null,
    doneMeans: null,
    status: 'needs_you',
    chat: { id: 'chat', kind: 'home', title: null },
    madeBy: null,
    question: { eventId: 'e1', text: 'Which model should he use?' },
    waitingAsk: 'e1',
    closeNote: null,
    wait: null,
    links: [],
    version: 1,
    lastEventId: 'e1',
    othersLastEventId: 'e1',
    snoozedUntil: null,
    lastActivityAt: 1_000,
    createdAt: 1_000,
    updatedAt: 1_000,
    closedAt: null
  } as unknown as BotItem

  it('opens the question itself, with a place to answer', async () => {
    host.items = [item]
    host.shown = {
      item,
      events: [
        {
          id: 'e1',
          kind: 'commented',
          actor: { kind: 'bot', botId: 'ada', chatId: 'chat' },
          data: { text: 'Which model should he use?' },
          at: 1_000
        }
      ]
    }
    show()
    fireEvent.click(await screen.findByRole('button', { name: `Reply, ${item.title}` }))
    const dialog = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-pelago-briefing-bot-item-dialog]')
      expect(found).not.toBeNull()
      return found!
    })
    expect((await within(dialog).findAllByText('Which model should he use?')).length).toBeGreaterThan(0)
    expect(dialog.querySelector('textarea, [contenteditable="true"]')).not.toBeNull()
    expect(dialog.querySelector('[data-pelago-briefing-bot-item-settled]')).toBeNull()
  })

  it('is called a reply in the full list as well, and is not marked as read with the results', async () => {
    host.items = [item]
    handIn('Poster', 1_000)
    const card = show()
    await waitFor(() => expect(total(card)).toBe('2'))
    fireEvent.click(card.querySelector('[data-pelago-decisions-view-all]')!)
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: 'Open Bot' })).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark listed results as read (1)' }))
    await waitFor(() => expect(total(card)).toBe('1'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reply' }))
    await waitFor(() =>
      expect(document.querySelector('[data-pelago-briefing-bot-item-dialog]')).not.toBeNull()
    )
    expect(navigated).not.toHaveBeenCalled()
  })

  it('says so when the matter is gone', async () => {
    host.items = [item]
    show()
    fireEvent.click(await screen.findByRole('button', { name: `Reply, ${item.title}` }))
    host.items = []
    expect(await screen.findByText('This item was deleted.')).toBeTruthy()
  })
})
