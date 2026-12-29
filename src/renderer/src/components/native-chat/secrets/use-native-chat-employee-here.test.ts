// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useNativeChatEmployeeHere } from './use-native-chat-employee-here'

const mocks = vi.hoisted(() => ({
  bot: null as { hostId: string } | null,
  isWeb: false
}))
vi.mock('@/components/bots/bot-workspace', () => ({ useBotForWorkspace: () => mocks.bot }))
vi.mock('@/app-shell/platform/web-client-location', () => ({
  isWebClientLocation: () => mocks.isWeb
}))
vi.mock('../pane/ownership/use-native-chat-tab-owner', () => ({
  useNativeChatTabOwnerWorktreeId: () => 'folder:one'
}))

const isHere = (runtime: 'local' | 'remote' = 'local', isRoom = false): boolean =>
  renderHook(() => useNativeChatEmployeeHere('tab', { runtime, worktreeId: undefined }, isRoom)).result
    .current

afterEach(() => {
  cleanup()
  Object.assign(mocks, { bot: null, isWeb: false })
})

it('is true for employees and rooms of this computer, in the desktop app only', () => {
  expect(isHere()).toBe(false)
  mocks.bot = { hostId: 'local' }
  expect(isHere()).toBe(true)
  expect(isHere('remote')).toBe(false)
  mocks.isWeb = true
  expect(isHere()).toBe(false)
  mocks.isWeb = false
  mocks.bot = { hostId: 'runtime:office' }
  expect(isHere()).toBe(false)
  mocks.bot = null
  expect(isHere('local', true)).toBe(true)
  expect(isHere('remote', true)).toBe(false)
})
