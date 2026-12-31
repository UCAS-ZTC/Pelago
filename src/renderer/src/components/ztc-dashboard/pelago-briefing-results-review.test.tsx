// @vitest-environment happy-dom
// A finished task was entry 115 of 115. It now stands on top of "Yesterday to today" and is accepted right there, read
// from the real tables.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { mapDelegationToUnified } from '../../../../main/automations/unified-runs/unified-run-mappers'
import { PelagoOrgStore } from '../../../../main/bots/pelago-org/pelago-org-store'
import type { Bot } from '../../../../shared/bot-types'

const host = vi.hoisted(() => ({ store: null as unknown }))
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() })
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  callRuntimeRpc: async (_target: unknown, method: string, params: Record<string, unknown>) => {
    const store = host.store as PelagoOrgStore
    if (method === 'bots.delegation.get') {
      return { delegation: store.getDelegation(String(params.delegationId)) }
    }
    if (method === 'bots.delegation.action') {
      return {
        delegation: store.updateDelegation(String(params.delegationId), { status: 'accepted' })
      }
    }
    return {}
  }
}))

import { PelagoBriefingRecentResultsCard } from './PelagoBriefingRecentResultsCard'
import { buildBriefingRecentResults } from './pelago-briefing-recent-results-model'

const NOW = Date.UTC(2026, 11, 31, 10)
const t = ((_key: string, fallback: string, params?: Record<string, string | number>) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(params?.[k] ?? ''))) as never
const names = new Map([['ada', 'Ada']])
const store = (): PelagoOrgStore => host.store as PelagoOrgStore

beforeEach(() => {
  host.store = PelagoOrgStore.open(':memory:')
})
afterEach(() => {
  cleanup()
  store().dispose()
})

function show(): HTMLElement {
  const { items, doneCount, failedCount } = store().queryBriefingDelegations({
    sinceMs: NOW - 86_400_000,
    untilMs: NOW
  })
  const built = buildBriefingRecentResults({
    unifiedRuns: items.map((delegation) => ({
      ...mapDelegationToUnified({ delegation, botNameById: names, now: NOW, scrub: (x) => x }),
      occurredAt: delegation.settledAt ?? delegation.updatedAt
    })),
    standaloneArtifacts: [
      {
        id: 'artifact:a',
        artifactId: 'a',
        title: 'Prices',
        producerBotId: 'ada',
        botName: 'Ada',
        occurredAt: NOW - 90_000,
        primaryFileName: 'inline-text',
        fileCount: 1,
        verdict: 'verified'
      }
    ],
    serverCounts: { doneCount: doneCount + 1, failedCount, countsExact: true },
    cards: [],
    yesterdayStartMs: NOW - 86_400_000,
    todayStartMs: NOW - 36_000_000,
    nowMs: NOW,
    botNameById: names,
    timeZone: 'UTC',
    t
  })
  return render(
    <TooltipProvider>
      <PelagoBriefingRecentResultsCard
        hostId="local"
        target={{ kind: 'local' }}
        offline={false}
        bots={[{ id: 'ada', name: 'Ada', hostId: 'local' } as unknown as Bot]}
        botNameById={names}
        rows={built.rows}
        doneCount={built.doneCount}
        failedCount={built.failedCount}
        loading={false}
        error={null}
        onRetry={() => {}}
        onRefreshOrg={async () => {}}
        onRefreshCards={async () => {}}
        onSelectDrillDown={() => {}}
      />
    </TooltipProvider>
  ).container
}

it('puts a result just handed in on top with its file, and accepts it from there', async () => {
  const task = (title: string, at: number, status: 'submitted' | 'accepted') => {
    const { delegationId } = store().createDelegation(
      { issuerBotId: null, assigneeBotId: 'ada', title, body: 'x' },
      at
    )
    store().updateDelegation(
      delegationId,
      {
        status,
        summary: 'Done.',
        settledAt: at,
        resultJson: JSON.stringify({ deliverablePaths: [`C:/work/${title}.docx`] })
      },
      at
    )
    return delegationId
  }
  task('Menu', NOW - 60_000, 'accepted')
  const fresh = task('Holiday notice', NOW - 1_000, 'submitted')
  const card = show()
  const rows = [...card.querySelectorAll<HTMLElement>('[data-pelago-briefing-result-row]')]
  expect(rows[0]!.textContent).toContain('Holiday notice.docx')
  expect(within(rows[0]!).getByText('To accept')).toBeTruthy()
  // Accepting is what makes it completed.
  expect(screen.getByText('2 completed')).toBeTruthy()

  fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Holiday notice' }))
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByText('Done.')).toBeTruthy()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Accept' }))
  await waitFor(() => expect(store().getDelegation(fresh)?.status).toBe('accepted'))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('puts what waits to be accepted on top, newest first, however much was finished since', () => {
  const task = (title: string, at: number, status: 'submitted' | 'accepted') => {
    const { delegationId } = store().createDelegation(
      { issuerBotId: null, assigneeBotId: 'ada', title, body: 'x' },
      at
    )
    store().updateDelegation(
      delegationId,
      { status, summary: 'Done.', ...(status === 'accepted' ? { settledAt: at } : {}) },
      at
    )
  }
  task('Waits longer', NOW - 7_200_000, 'submitted')
  task('Waits', NOW - 3_600_000, 'submitted')
  for (let index = 0; index < 30; index += 1) {
    task(`Finished ${index}`, NOW - 60_000 + index, 'accepted')
  }
  const rows = [...show().querySelectorAll('[data-pelago-briefing-result-row]')].map(
    (row) => row.textContent
  )
  for (const [index, title] of ['Waits', 'Waits longer', 'Finished 29', 'Finished 28'].entries()) {
    expect(rows[index]).toContain(title)
  }
  expect(rows[0]).not.toContain('Waits longer')
})

it('calls text that is no file what it is, without a file mark', () => {
  const card = show()
  const file = card.querySelector<HTMLElement>('[data-pelago-briefing-result-file]')!
  expect(file.textContent).toBe('Text')
  expect(file.querySelector('svg')).toBeNull()
  expect(card.textContent).not.toContain('inline-text')
})

it('gives the title the room the short columns do not need', () => {
  const row = show().querySelector('[data-pelago-briefing-result-row]')!
  expect(row.className).toContain('grid-cols-[minmax(0,2fr)_6.5rem_7rem_5rem_minmax(0,1fr)]')
})
