// @vitest-environment happy-dom
// Every store built on the shared read (questions, waiting tasks, schedules, task counts) asks with what is known now.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { createHostSharedRead } from './pelago-host-shared-read'

afterEach(cleanup)

it('reads with the newest arguments on a notice and on a refresh, though they ask the same question', async () => {
  const asked: string[] = []
  const store = createHostSharedRead<string, { target: string }>({
    kinds: ['automations'],
    sameQuestion: () => true,
    read: async ({ target }) => {
      asked.push(target)
      return target
    }
  })
  const view = renderHook(({ target }) => store.useRead('local', { target }, true), {
    initialProps: { target: 'before' }
  })
  await waitFor(() => expect(view.result.current.value).toBe('before'))
  view.rerender({ target: 'after' })
  expect(asked).toEqual(['before'])
  act(() => emitBotsChangedWindowEvent('local', { kinds: ['automations'] }))
  await waitFor(() => expect(view.result.current.value).toBe('after'))
  await act(async () => store.refresh('local'))
  expect(asked).toEqual(['before', 'after', 'after'])
})
