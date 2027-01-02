// @vitest-environment happy-dom
// Ctrl+K and links in chats open the whole page of models and of tools, not the smaller part in Settings; the old names
// still find the places.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getPelagoNavigationQuickActions } from '@/components/cmd-j/pelago-navigation-quick-actions'
import { useAppStore } from '@/store/index'
import { openConnectedToolsPage, showConnectedToolRequest } from './open-connected-tools-page'
import { openModelRoutingCenter } from './open-model-routing-center'
import { getMatchingPelagoDomainJumps } from './PelagoSettingsDomainJumps'
import { isPelagoSecondarySettingsSection } from './pelago-settings-groups'

const english = ((_key: string, fallback: string) => fallback) as never
const where = () => {
  const { activeView, ztcDashboardSection, ztcSharedHubTab, ztcIntegrationsSubTab } =
    useAppStore.getState()
  return { activeView, ztcDashboardSection, ztcSharedHubTab, ztcIntegrationsSubTab }
}

beforeEach(() => {
  useAppStore.setState({ activeView: 'terminal', ztcDashboardSection: 'cards', ztcSharedHubTab: 'memory' })
})
afterEach(() => vi.restoreAllMocks())

describe('the whole pages', () => {
  it('opens Model Routing Center itself', async () => {
    openModelRoutingCenter()
    await vi.waitFor(() =>
      expect(where()).toMatchObject({
        activeView: 'ztc-dashboard',
        ztcDashboardSection: 'shared',
        ztcSharedHubTab: 'models'
      })
    )
  })

  it('opens the connected tools at one tool, also when the page is not open yet', async () => {
    openConnectedToolsPage({ kind: 'local' }, 'tool-1')
    await vi.waitFor(() =>
      expect(where()).toMatchObject({
        activeView: 'ztc-dashboard',
        ztcDashboardSection: 'integrations',
        ztcIntegrationsSubTab: 'mcp'
      })
    )
    const shown = vi.fn()
    showConnectedToolRequest.listen(shown)()
    expect(shown).toHaveBeenCalledWith({ serverId: 'tool-1', environmentId: null })
  })

  it.each([
    ['pelago-open-models', 'shared', 'models'],
    ['pelago-open-company-tools', 'shared', 'vault'],
    ['pelago-open-approval-rules', 'shared', 'approvals'],
    ['pelago-open-workflows', 'pipelines', 'memory']
  ])('has an entry in Ctrl+K: %s', async (id, section, tab) => {
    const action = getPelagoNavigationQuickActions().find((entry) => entry.id === id)
    await action!.run({} as never)
    await vi.waitFor(() =>
      expect(where()).toMatchObject({
        activeView: 'ztc-dashboard',
        ztcDashboardSection: section,
        ztcSharedHubTab: tab
      })
    )
  })
})

describe('the old names', () => {
  it.each(['\u7b49\u6211\u62cd\u677f', '\u6628\u5929\u81f3\u4eca', '\u4f60\u653e\u884c\u8fc7\u7684\u4e8b', '\u6b63\u5728\u5904\u7406'])(
    'still find their place: %s',
    (old) => {
      expect(
        getPelagoNavigationQuickActions().some((action) => action.verbKeywords?.includes(old))
      ).toBe(true)
      expect(getMatchingPelagoDomainJumps(old, false, english).length).toBeGreaterThan(0)
    }
  )
})

// "Approval settings", "what you let through", "governance", and the record itself.
describe('the approval rules, which were on the Organization page', () => {
  it.each([
    '\u5ba1\u6279\u8bbe\u7f6e',
    '\u4f60\u653e\u884c\u8fc7\u7684\u4e8b',
    '\u6cbb\u7406',
    '\u6388\u6743\u8bb0\u5f55',
    '\u5be9\u6279\u8a2d\u5b9a',
    'governance'
  ])('are found in both searches by %s', async (word) => {
    const actions = getPelagoNavigationQuickActions().filter((action) =>
      action.verbKeywords?.includes(word)
    )
    expect(actions.map(({ id }) => id)).toEqual(['pelago-open-approval-rules'])
    const jump = getMatchingPelagoDomainJumps(word, false, english).find(
      ({ id }) => id === 'jump-approval-rules'
    )
    jump!.run()
    await vi.waitFor(() =>
      expect(where()).toMatchObject({
        activeView: 'ztc-dashboard',
        ztcDashboardSection: 'shared',
        ztcSharedHubTab: 'approvals'
      })
    )
  })
})

it('shows the voice settings without "Advanced options", since chats show a microphone', () => {
  expect(isPelagoSecondarySettingsSection('voice')).toBe(false)
})
