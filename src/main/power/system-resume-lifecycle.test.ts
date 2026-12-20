import { expect, it, vi } from 'vitest'
import {
  publishSystemResume,
  publishSystemSuspend,
  subscribeSystemResume
} from './system-power-lifecycle'

it('notifies wake-only subscribers once per wake, never at registration or after disposal', () => {
  const listener = vi.fn()
  const dispose = subscribeSystemResume(listener)
  publishSystemSuspend()
  expect(listener).not.toHaveBeenCalled()
  publishSystemResume()
  expect(listener).toHaveBeenCalledOnce()
  dispose()
  publishSystemResume()
  expect(listener).toHaveBeenCalledOnce()
})
