// @vitest-environment happy-dom
// The page that was open is remembered; ids of earlier versions lead to the page that took over, unknown ones to the first.
import { afterEach, describe, expect, it } from 'vitest'
import {
  readPersistedZtcDashboardNavState,
  writePersistedZtcDashboardNavState
} from './ui-slice-task-actions'

const KEY = 'pelago.dashboardNavState.v1'
afterEach(() => window.sessionStorage.clear())
const keep = (saved: unknown): void => window.sessionStorage.setItem(KEY, JSON.stringify(saved))

describe('the saved page', () => {
  it.each([
    'instructions',
    'memory',
    'departments',
    'approvals',
    'defaults',
    'models',
    'tools',
    'chat-apps'
  ] as const)('comes back: %s', (tab) => {
    const saved = { ztcDashboardSection: 'shared', ztcSharedHubTab: tab } as const
    writePersistedZtcDashboardNavState(saved)
    expect(readPersistedZtcDashboardNavState()).toEqual(saved)
  })

  it.each([
    ['shared', 'vault', 'mcp', 'tools'],
    ['integrations', 'memory', 'mcp', 'tools'],
    ['integrations', 'memory', 'providers', 'tools'],
    ['integrations', 'models', 'im-bridge', 'chat-apps'],
    ['integrations', 'memory', 'a2a', 'chat-apps'],
    ['integrations', 'memory', undefined, 'tools']
  ])('of an earlier version, %s with %s and %s, opens %s', (section, hub, sub, tab) => {
    keep({ ztcDashboardSection: section, ztcSharedHubTab: hub, ztcIntegrationsSubTab: sub })
    expect(readPersistedZtcDashboardNavState()).toEqual({
      ztcDashboardSection: 'shared',
      ztcSharedHubTab: tab
    })
  })

  it.each([[{ ztcDashboardSection: 'nowhere', ztcSharedHubTab: 'policies' }], [null], ['text']])(
    'falls back when it is not known: %j',
    (saved) => {
      keep(saved)
      expect(readPersistedZtcDashboardNavState()).toEqual({
        ztcDashboardSection: 'cards',
        ztcSharedHubTab: 'instructions'
      })
    }
  )
})
