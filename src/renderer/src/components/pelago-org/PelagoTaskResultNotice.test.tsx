// @vitest-environment happy-dom
// "You will be told when it is done", and then nothing was to be seen.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  assertSawReport,
  type DelegationReportCorrectedError
} from '../../../../main/bots/pelago-org/pelago-delegation-accept-seen'
import { PelagoOrgStore } from '../../../../main/bots/pelago-org/pelago-org-store'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'

type Notice = [string, { action: { label: string; onClick: () => void } }]
const host = vi.hoisted(() => ({ store: null as unknown, toast: vi.fn(), info: vi.fn(), front: true }))
vi.mock('sonner', () => ({
  toast: Object.assign(host.toast, { success: vi.fn(), error: vi.fn(), info: host.info })
}))
vi.mock('@/components/ztc-dashboard/use-pelago-host-selection', () => ({
  useSelectedPelagoHostId: () => 'local'
}))
vi.mock('@/lib/bot-hosts', async (importOriginal) => {
  const hosts = [{ hostId: 'local', target: { kind: 'local' } }]
  return { ...(await importOriginal<object>()), useLiveBotHosts: () => hosts }
})
vi.mock('@/lib/bot-catalog-snapshot', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readBots: () => [{ id: 'ada', name: 'Ada', hostId: 'local' }]
}))
vi.mock('@/attention/orca-window-foreground-focus', () => ({
  isOrcaWindowForegroundFocused: () => host.front
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: async (_target: unknown, method: string, params: Record<string, unknown>) =>
    method === 'bots.org.ownerWaiting'
      ? (host.store as PelagoOrgStore).readOwnerWaiting({
          ...(params as unknown as Parameters<PelagoOrgStore['readOwnerWaiting']>[0]),
          now: Date.now()
        })
      : method === 'bots.delegation.action'
        ? acceptAsTheHostDoes(params as { delegationId: string; reportVersion?: number })
        : {}
}))

import {
  refreshOwnerWaiting,
  resetOwnerWaitingForTests
} from '@/components/ztc-dashboard/pelago-owner-waiting-store'
import {
  noteChatEndToldByWindows,
  resetTaskResultNoticesForTests,
  wasChatEndShownInWindow
} from './pelago-task-result-notices'
import { PelagoTaskResultNotice } from './PelagoTaskResultNotice'

const store = (): PelagoOrgStore => host.store as PelagoOrgStore

/** The check of the host, its refusal as it arrives here. */
function acceptAsTheHostDoes(params: { delegationId: string; reportVersion?: number }): object {
  const task = store().getDelegation(params.delegationId)!
  try {
    assertSawReport(task, params.reportVersion, null)
  } catch (error) {
    const { code, message, data } = error as DelegationReportCorrectedError
    throw new RuntimeRpcCallError({ id: '1', ok: false, error: { code, message, data } } as never)
  }
  return { delegation: store().updateDelegation(task.delegationId, { status: 'accepted' }) }
}

async function handIn(title: string, issuerBotId: string | null = null): Promise<string> {
  const { delegationId } = store().createDelegation({
    issuerBotId,
    assigneeBotId: 'ada',
    assigneeSessionId: `chat-${title}`,
    title,
    body: 'x'
  })
  await new Promise((resolve) => setTimeout(resolve, 2))
  store().updateDelegation(delegationId, {
    status: 'submitted',
    summary: 'All written.',
    settledAt: Date.now()
  })
  await act(() => refreshOwnerWaiting('local'))
  return delegationId
}

// The dialog is loaded on demand; compiling it for the first time takes longer than a query waits.
beforeAll(async () => {
  await import('./PelagoDelegationResultDialog')
}, 60_000)

beforeEach(async () => {
  host.store = PelagoOrgStore.open(':memory:')
  host.front = true
  host.toast.mockReset()
  host.info.mockReset()
  resetOwnerWaitingForTests()
  resetTaskResultNoticesForTests()
  const old = store().createDelegation({ assigneeBotId: 'ada', title: 'Old', body: 'x' }, 1)
  store().updateDelegation(old.delegationId, { status: 'submitted', settledAt: 1 }, 1)
  render(
    <TooltipProvider>
      <PelagoTaskResultNotice />
    </TooltipProvider>
  )
  await act(() => refreshOwnerWaiting('local'))
})
afterEach(() => {
  cleanup()
  store().dispose()
})

it('says who finished what, once, and opens the result', async () => {
  // What was waiting before is no news.
  expect(host.toast).not.toHaveBeenCalled()
  await handIn('Poster')
  await act(() => refreshOwnerWaiting('local'))
  expect(host.toast).toHaveBeenCalledTimes(1)
  const [words, { action }] = host.toast.mock.lastCall as Notice
  expect(words).toBe('Ada finished: Poster')
  expect(action.label).toBe('See result')
  act(() => action.onClick())
  expect(await screen.findByText('All written.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Accept' })).toBeTruthy()
})

it('is silent about work an employee gave, and about an older result that moves up the list', async () => {
  await handIn('Between employees', 'lead')
  store().createDelegation({ assigneeBotId: 'ada', title: 'Older', body: 'x' }, 2)
  expect(host.toast).not.toHaveBeenCalled()
})

it('leaves it at the Windows notice when there was one, and tells it on return when there was none', async () => {
  host.front = false
  await handIn('Told')
  await handIn('Untold')
  noteChatEndToldByWindows('chat-Told')
  expect(host.toast).not.toHaveBeenCalled()
  host.front = true
  fireEvent.focus(window)
  await waitFor(() => expect(host.toast).toHaveBeenCalledTimes(1))
  expect((host.toast.mock.lastCall as Notice)[0]).toBe('Ada finished: Untold')
  // And the other way round: shown in the window, Windows has nothing to add.
  expect(wasChatEndShownInWindow('chat-Untold')).toBe(true)
  expect(wasChatEndShownInWindow('chat-Told')).toBe(false)
})

async function correct(delegationId: string, summary: string, changeNote: string): Promise<void> {
  store().replaceSubmittedReport({ delegationId, summary, resultJson: null, changeNote })
  await act(() => refreshOwnerWaiting('local'))
}

it('leads to the corrected report without a second notice, with the earlier one a click away', async () => {
  const id = await handIn('Poster')
  await correct(id, 'Written in the right file.', 'the first file was not mine')
  await handIn('Another')
  expect(host.toast.mock.calls.map(([words]) => words)).toEqual([
    'Ada finished: Poster',
    'Ada finished: Another'
  ])
  const [, { action }] = host.toast.mock.calls[0] as Notice
  act(() => action.onClick())
  expect(await screen.findByText('Written in the right file.')).toBeTruthy()
  expect(screen.getByText(/^Corrected \u00b7 \d\d:\d\d$/)).toBeTruthy()
  expect(screen.getByText(/the first file was not mine/)).toBeTruthy()
  const earlier = screen.getByText(/^Report before the correction/).closest('details')!
  expect(earlier.open).toBe(false)
  expect(earlier.textContent).toContain('All written.')
})

it('shows a correction that came in while the owner read, instead of accepting it, and accepts it on the next click', async () => {
  const id = await handIn('Poster')
  const [, { action }] = host.toast.mock.lastCall as Notice
  act(() => action.onClick())
  expect(await screen.findByText('All written.')).toBeTruthy()
  await correct(id, 'Written in the right file.', '')
  fireEvent.click(screen.getByRole('button', { name: 'Accept' }))
  expect(await screen.findByText('Written in the right file.')).toBeTruthy()
  expect(store().getDelegation(id)?.status).toBe('submitted')
  expect(host.info).toHaveBeenCalledTimes(1)
  expect(host.info.mock.lastCall?.[0]).toContain('just corrected')
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Accept' }).hasAttribute('disabled')).toBe(false)
  )
  fireEvent.click(screen.getByRole('button', { name: 'Accept' }))
  await waitFor(() => expect(store().getDelegation(id)?.status).toBe('accepted'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})
