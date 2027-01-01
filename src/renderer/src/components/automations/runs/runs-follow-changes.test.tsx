// @vitest-environment happy-dom
// The open list of runs follows when a run begins or ends: on the company's real task table, the host's own read of it
// and the notices its hosts send.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { queryUnifiedRunHistory } from '../../../../../main/automations/unified-runs/unified-run-history-service'
import { PelagoOrgStore } from '../../../../../main/bots/pelago-org/pelago-org-store'
import { emitAutomationsChangedWindowEvent } from '../events/automations-changed-window-event'
import { useUnifiedRunsDashboard, type UnifiedRunsFilterState } from './use-unified-runs-dashboard'

const host = vi.hoisted(() => ({
  reads: 0,
  answer: (async () => ({})) as (params: Record<string, unknown>) => Promise<unknown>
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: async (_target: unknown, _method: string, params: Record<string, unknown>) => {
    host.reads += 1
    return host.answer(params)
  }
}))
vi.mock('@/lib/bot-hosts', () => {
  const own = { hostId: 'local', target: { kind: 'local' } }
  const hosts = [own]
  return { ownBotHost: () => own, useLiveBotHosts: () => hosts }
})

const FILTERS: UnifiedRunsFilterState = { kind: 'all', botId: 'all', outcome: 'all', timeRange: 'all', hostId: 'all', query: '' }
/** Longer than changes are gathered for; what is waited for is the change itself. */
const SOON = { timeout: 10_000 }
let store: PelagoOrgStore

beforeEach(() => {
  store = PelagoOrgStore.open(':memory:')
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a company that has only tasks.
  const runtime = {
    bots: { enabled: () => true, list: () => [{ id: 'nora', name: 'Nora' }] },
    listAutomations: () => [],
    listAutomationRuns: () => [],
    pelagoPipelines: { listDefinitions: async () => [], listRunsKeyset: async () => [] },
    ztcEvents: { engine: { listRules: async () => [] }, listDispatchesKeyset: async () => [] },
    pelagoOrg: { listDepartments: async () => [], listDelegationsKeyset: async (filter: object) => store.listDelegationsKeyset(filter) }
  } as unknown as Parameters<typeof queryUnifiedRunHistory>[0]
  host.reads = 0
  host.answer = (params) => queryUnifiedRunHistory(runtime, null, params)
})
afterEach(() => {
  cleanup()
  store.dispose()
  vi.restoreAllMocks()
})

const begin = (title: string, at = Date.now()): string => {
  const { delegationId } = store.createDelegation({ issuerBotId: null, assigneeBotId: 'nora', title, body: title } as never, at)
  store.updateDelegation(delegationId, { status: 'in_progress' }, at)
  return delegationId
}
const end = (id: string) => store.updateDelegation(id, { status: 'accepted', settledAt: Date.now() }, Date.now())
const show = () => renderHook(() => useUnifiedRunsDashboard({ enabled: true, filters: FILTERS, reloadToken: 0 }))
const lines = (view: ReturnType<typeof show>) => view.result.current.items.map(({ title, outcome }) => `${title} ${outcome}`)

it('shows a run that began and one that ended, with the numbers of today, without blinking', async () => {
  const first = begin('Posters', Date.now() - 5_000)
  const view = show()
  await waitFor(() => expect(lines(view)).toEqual(['Posters running']))
  const states: boolean[] = []
  const watch = setInterval(() => states.push(view.result.current.loading), 20)

  begin('Flyers')
  act(() => emitBotsChangedWindowEvent('local', { kinds: ['org'] }))
  await waitFor(() => expect(lines(view)).toEqual(['Flyers running', 'Posters running']), SOON)
  end(first)
  act(() => emitBotsChangedWindowEvent('local', { kinds: ['org'] }))
  await waitFor(() => expect(lines(view)).toEqual(['Flyers running', 'Posters done']), SOON)
  expect(view.result.current.todaySummary).toMatchObject({ running: 1, done: 1 })
  clearInterval(watch)
  expect(states).not.toContain(true)
}, 30_000)

it('a company without employees is heard by the notice of its schedules', async () => {
  const view = show()
  await waitFor(() => expect(view.result.current.loading).toBe(false))
  begin('Posters')
  act(() => emitAutomationsChangedWindowEvent({ reason: 'run' }))
  await waitFor(() => expect(lines(view)).toEqual(['Posters running']), SOON)
}, 30_000)

it('reads a burst of changes together, and nothing for changes that are no runs or of another computer', async () => {
  const view = show()
  await waitFor(() => expect(view.result.current.loading).toBe(false))
  const before = host.reads
  act(() => {
    emitBotsChangedWindowEvent('local', { kinds: ['settings'] })
    emitBotsChangedWindowEvent('runtime:elsewhere', { kinds: ['org'] })
    emitAutomationsChangedWindowEvent({ reason: 'run', environmentId: 'elsewhere' })
  })
  begin('Posters')
  act(() => {
    for (let n = 0; n < 20; n += 1) {
      emitBotsChangedWindowEvent('local', { kinds: ['org'] })
    }
  })
  await waitFor(() => expect(lines(view)).toEqual(['Posters running']), SOON)
  expect(host.reads - before).toBe(1)
}, 30_000)

it('keeps the pages that were loaded, and what a computer told before it went silent', async () => {
  const at = Date.now() - 1_000_000
  const ids = Array.from({ length: 130 }, (_, n) => begin(`Task ${n}`, at + n))
  const view = show()
  await waitFor(() => expect(view.result.current.items).toHaveLength(50))
  act(() => view.result.current.loadMore())
  await waitFor(() => expect(view.result.current.items).toHaveLength(100))

  end(ids[40]!)
  act(() => emitBotsChangedWindowEvent('local', { kinds: ['org'] }))
  await waitFor(() => expect(lines(view)).toContain('Task 40 done'), SOON)
  expect(lines(view).map((line) => line.split(' ')[1])).toEqual(Array.from({ length: 100 }, (_, n) => String(129 - n)))
  act(() => view.result.current.loadMore())
  await waitFor(() => expect(view.result.current.items).toHaveLength(130))
  expect(new Set(view.result.current.items.map(({ id }) => id)).size).toBe(130)
  expect(view.result.current.hasMore).toBe(false)

  host.answer = async () => {
    throw new Error('not reachable')
  }
  act(() => emitBotsChangedWindowEvent('local', { kinds: ['org'] }))
  await waitFor(() => expect(view.result.current.sourceErrors).toHaveLength(1), SOON)
  expect(view.result.current.items).toHaveLength(130)
}, 60_000)

it('a hidden window reads once it shows again', async () => {
  const view = show()
  await waitFor(() => expect(view.result.current.loading).toBe(false))
  const before = host.reads
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  begin('Posters')
  act(() => emitBotsChangedWindowEvent('local', { kinds: ['org'] }))
  expect(host.reads).toBe(before)
  visibility.mockReturnValue('visible')
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  await waitFor(() => expect(lines(view)).toEqual(['Posters running']), SOON)
}, 30_000)
