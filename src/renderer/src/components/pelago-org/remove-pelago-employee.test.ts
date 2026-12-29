// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'

const state = vi.hoisted(() => ({
  activeView: 'terminal',
  activeWorktreeId: '' as string,
  openZtcDashboardPage: vi.fn()
}))
const mocks = vi.hoisted(() => ({ removed: true as boolean | undefined }))

vi.mock('@/store', () => ({ useAppStore: { getState: () => state } }))
vi.mock('@/store/folder-workspaces/folder-workspace-record-index', () => ({
  selectFolderWorkspaceOnHost: () => ({ id: 'home-1' })
}))
vi.mock('@/components/sidebar/workspace-actions/deletion/folder-workspace-delete', () => ({
  deleteFolderWorkspaceUnlessUnsaved: async () => mocks.removed
}))
vi.mock('@/lib/bot-catalog', () => ({ deleteBot: vi.fn(), updateBot: vi.fn() }))

import { removePelagoEmployee } from './PelagoOrgBotInspectorHeader'

const bot = { id: 'b1', hostId: 'local', folderWorkspaceId: 'home-1' } as unknown as Bot

describe('letting an employee go', () => {
  beforeEach(() => {
    state.activeView = 'terminal'
    state.activeWorktreeId = folderWorkspaceKey('home-1')
    state.openZtcDashboardPage.mockReset()
    mocks.removed = true
  })

  it('goes Home when their own page was open', async () => {
    expect(await removePelagoEmployee(bot)).toBe(true)
    expect(state.openZtcDashboardPage).toHaveBeenCalledOnce()
  })

  it('leaves the owner where they are otherwise', async () => {
    state.activeWorktreeId = folderWorkspaceKey('home-2')
    await removePelagoEmployee(bot)
    state.activeWorktreeId = folderWorkspaceKey('home-1')
    state.activeView = 'ztc-dashboard'
    await removePelagoEmployee(bot)
    state.activeView = 'terminal'
    mocks.removed = undefined
    await removePelagoEmployee(bot)
    expect(state.openZtcDashboardPage).not.toHaveBeenCalled()
  })
})
