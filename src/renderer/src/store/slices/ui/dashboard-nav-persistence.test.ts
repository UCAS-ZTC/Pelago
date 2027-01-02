// @vitest-environment happy-dom
// Which part of Shared Brain was open is remembered; a value nobody knows falls back to the first one.
import { afterEach, describe, expect, it } from 'vitest'
import {
  readPersistedZtcDashboardNavState,
  writePersistedZtcDashboardNavState
} from './ui-slice-task-actions'

const KEY = 'pelago.dashboardNavState.v1'
afterEach(() => window.sessionStorage.clear())

describe('the saved tab of Shared Brain', () => {
  it.each(['instructions', 'memory', 'departments', 'vault', 'defaults', 'models', 'approvals'] as const)(
    'comes back: %s',
    (tab) => {
      const saved = {
        ztcDashboardSection: 'shared',
        ztcSharedHubTab: tab,
        ztcIntegrationsSubTab: 'mcp'
      } as const
      writePersistedZtcDashboardNavState(saved)
      expect(readPersistedZtcDashboardNavState()).toEqual(saved)
    }
  )

  it('falls back when it is not known', () => {
    window.sessionStorage.setItem(
      KEY,
      JSON.stringify({ ztcDashboardSection: 'shared', ztcSharedHubTab: 'policies' })
    )
    expect(readPersistedZtcDashboardNavState()).toEqual({
      ztcDashboardSection: 'shared',
      ztcSharedHubTab: 'memory',
      ztcIntegrationsSubTab: 'mcp'
    })
  })
})
