// @vitest-environment happy-dom
// Other teams and notices from other programs, which were under "Automations": closed in Settings until asked for.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const host = vi.hoisted(() => ({ call: vi.fn() }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => ({
  ...(await original<object>()),
  callRuntimeRpc: host.call
}))
vi.mock('@/components/pelago-a2a/PelagoA2aPanel', () => ({
  PelagoA2aPanel: ({ hostId }: { hostId: string }) => <p>teams of {hostId}</p>
}))

import { useAppStore } from '@/store/index'
import {
  OUTSIDE_CONNECTION_ANCHORS,
  openOutsideConnection,
  type OutsideConnection
} from '../navigation/open-outside-connection'
import { getAdvancedPaneSearchEntries } from './advanced-search'
import { PelagoOutsideConnections } from './PelagoOutsideConnections'

const before = useAppStore.getState()
beforeEach(() => {
  host.call.mockImplementation(async (_target: unknown, method: string) =>
    method === 'events.webhook.status'
      ? { webhook: { enabled: false, listening: false, port: 8787, url: null, tokenPreview: null } }
      : method === 'events.rules.list'
        ? { rules: [] }
        : { events: [], total: 0 }
  )
})
afterEach(() => {
  cleanup()
  useAppStore.setState(before, true)
  vi.clearAllMocks()
})

it('are closed, and nothing is read for them', () => {
  render(<PelagoOutsideConnections />)
  expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-expanded'))).toEqual([
    'false',
    'false'
  ])
  expect(host.call).not.toHaveBeenCalled()
})

it.each([
  ['other-teams', () => screen.findByText('teams of local')],
  ['webhook', () => screen.findByRole('switch', { name: /receiving notices from other programs/i })]
] as [OutsideConnection, () => Promise<HTMLElement>][])(
  'opens %s for a link, also when Settings is open already',
  async (which, content) => {
    openOutsideConnection(which)
    const { unmount } = render(<PelagoOutsideConnections />)
    expect(await content()).toBeTruthy()
    expect(document.getElementById(OUTSIDE_CONNECTION_ANCHORS[which])).not.toBeNull()
    unmount()
    render(<PelagoOutsideConnections />)
    act(() => openOutsideConnection(which))
    expect(await content()).toBeTruthy()
  }
)

it('switches receiving on with the same call as before', async () => {
  render(<PelagoOutsideConnections />)
  fireEvent.click(screen.getByRole('button', { name: /Notices from other programs/ }))
  fireEvent.click(await screen.findByRole('switch'))
  await waitFor(() =>
    expect(host.call).toHaveBeenCalledWith(expect.anything(), 'events.webhook.set', { enabled: true })
  )
})

it('are found by the search in Settings', () => {
  const anchors = getAdvancedPaneSearchEntries().map(({ targetSectionId }) => targetSectionId)
  expect(anchors).toEqual(expect.arrayContaining(Object.values(OUTSIDE_CONNECTION_ANCHORS)))
})
