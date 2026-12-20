// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useZtcCards } from '../ztc-dashboard/ztc-cards-client'
import { useZtcEventsData } from './ztc-events-client'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: rpc }))
vi.mock('@/lib/bots-changed-window-event', () => ({ onBotsChanged: () => () => {} }))
afterEach(() => {
  cleanup()
  rpc.mockReset()
})

it('hides cards, rules, counts and webhook from the last host even if the new host fails', async () => {
  const data = {
    rules: [{ id: 'r' }],
    events: [{ eventId: 'e' }],
    total: 30,
    webhook: { enabled: true },
    cards: [{ cardId: 'c' }]
  }
  rpc.mockResolvedValue(data)
  const { result, rerender } = renderHook(
    ({ id }) => {
      const target = { kind: 'environment' as const, environmentId: id }
      return { log: useZtcEventsData({ target }), cards: useZtcCards({ target }) }
    },
    { initialProps: { id: 'a' } }
  )
  await waitFor(() => expect(result.current.log.totalEvents).toBe(30))
  expect(result.current.cards.cards).toEqual(data.cards)
  const oldRefresh = result.current.log.refresh
  rpc.mockRejectedValue(new Error('Offline'))
  rerender({ id: 'b' })
  expect(result.current.cards.cards).toEqual([])
  expect(result.current.log).toMatchObject({ rules: [], events: [], webhook: null })
  expect(result.current.log.totalEvents).toBeUndefined()
  await waitFor(() => expect(result.current.log.error).toBe('Offline'))
  expect(result.current.cards.error).toBe('Offline')
  rpc.mockResolvedValue({ ...data, total: 42 })
  await act(async () => {
    await result.current.log.refresh()
    await oldRefresh()
  })
  expect(result.current.log.totalEvents).toBe(42)
  expect(rpc.mock.calls.at(-1)?.[0]).toEqual({ kind: 'environment', environmentId: 'b' })
})
