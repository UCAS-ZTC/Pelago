// @vitest-environment happy-dom
// Regression tests for P1 D-02 (Linear setup button in External Services) and P1 D-03/D-08 (Playbooks copy & sample card notice).
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'

const mocks = vi.hoisted(() => ({
  linearConnected: false,
  openSettingsTarget: vi.fn(),
  openSettingsPage: vi.fn()
}))

vi.mock('@/lib/work-items/linear/useLinearProviderConnected', () => ({
  useLinearProviderConnected: () => mocks.linearConnected
}))
vi.mock('../pelago-a2a/PelagoA2aPanel', () => ({
  PelagoA2aPanel: () => <div data-testid="a2a-panel" />
}))
vi.mock('../pelago-im-bridge/PelagoImBridgePanel', () => ({
  PelagoImBridgePanel: () => <div data-testid="im-panel" />
}))
vi.mock('../settings/integrations/IntegrationsPane', () => ({
  IntegrationsPane: () => <div data-testid="integrations-pane" />
}))
vi.mock('../settings/mcp-servers/McpServersSettings', () => ({
  McpServersSettings: () => <div data-testid="mcp-settings" />
}))
vi.mock('../integrations/task-trackers/linear-api-key-dialog', () => ({
  LinearApiKeyDialog: ({ open }: { open: boolean }) =>
    open ? <div role="dialog" data-testid="linear-api-key-dialog">Add Linear access</div> : null
}))
vi.mock('./PelagoCompanyBlueprintsSection', () => ({
  PelagoCompanyBlueprintsSection: () => <div data-testid="blueprints" />
}))

import { LEGACY_DEMO_CARD_ID, PelagoCardsSection } from './PelagoCardsSection'
import { PelagoHubIntegrationsPanel } from './PelagoHubIntegrationsPanel'
import { PelagoPlaybookGuideTab } from './PelagoPlaybookGuideTab'

afterEach(() => {
  cleanup()
  mocks.linearConnected = false
  vi.clearAllMocks()
})

describe('PelagoHubIntegrationsPanel & Playbooks Copy (D-02, D-03, D-08)', () => {
  it('[P1 D-02] opens inline Linear API key dialog instead of dead Settings linear pane when Linear is not connected', () => {
    useAppStore.setState({
      ztcIntegrationsSubTab: 'providers',
      openSettingsTarget: mocks.openSettingsTarget as never,
      openSettingsPage: mocks.openSettingsPage as never
    })
    mocks.linearConnected = false

    const { rerender } = render(
      <PelagoHubIntegrationsPanel
        hostId="local"
        target={{ kind: 'local' }}
        hasMultipleHosts={false}
        mcpSubPage={null}
        onMcpSubPage={vi.fn()}
      />
    )

    expect(screen.getByRole('tab', { name: /Connected Tools/i })).toBeTruthy()
    expect(screen.getByRole('tab', { name: /Online Services/i })).toBeTruthy()
    expect(screen.getByRole('tab', { name: /Chat Apps/i })).toBeTruthy()
    expect(screen.getByRole('tab', { name: /Other Teams/i })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Linear setup/i }))
    expect(screen.getByTestId('linear-api-key-dialog')).toBeTruthy()
    expect(mocks.openSettingsTarget).not.toHaveBeenCalled()
    expect(mocks.openSettingsPage).not.toHaveBeenCalled()

    // When connected, clicking Linear skill navigates to the active Settings linear pane.
    mocks.linearConnected = true
    rerender(
      <PelagoHubIntegrationsPanel
        hostId="local"
        target={{ kind: 'local' }}
        hasMultipleHosts={false}
        mcpSubPage={null}
        onMcpSubPage={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Linear skill/i }))
    expect(mocks.openSettingsTarget).toHaveBeenCalledWith({ pane: 'linear', repoId: null })
    expect(mocks.openSettingsPage).toHaveBeenCalledTimes(1)
  })

  it('[P1 D-03 + D-08] removes Hark branding, describes Playbook #7 accurately as an alert card, and keeps sample card notice honest', () => {
    const { container } = render(
      <PelagoPlaybookGuideTab
        hostId="local"
        target={{ kind: 'local' }}
        bots={[]}
        departments={[]}
        orgReady={false}
        onNavigateSection={vi.fn()}
        onCardsChanged={vi.fn(async () => {})}
        onEventsChanged={vi.fn(async () => {})}
        onOrgChanged={vi.fn(async () => {})}
        onOpenWelcome={vi.fn()}
      />
    )

    expect(container.textContent).not.toMatch(/Hark/i)
    expect(screen.getByText(/See what a Home card looks like/i)).toBeTruthy()
    expect(screen.getByText(/Note delegated tasks in trouble on a card/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Turn on the alert card/i })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /\$manager/i })).toBeNull()
    cleanup()

    const demoCard = {
      cardId: LEGACY_DEMO_CARD_ID,
      ownerBotId: '__shared__',
      title: 'Demo',
      subtitle: null,
      status: 'ok',
      span: 2,
      pinned: true,
      sortOrder: 0,
      version: 1,
      blocks: [],
      actions: [],
      tags: [],
      updatedByBotId: null,
      expiresAt: null,
      createdAt: 1,
      updatedAt: 1
    } as unknown as ZtcCardRecord

    render(
      <PelagoCardsSection
        hostId="local"
        target={{ kind: 'local' }}
        botNameById={new Map()}
        ownerFilter="all"
        showOverview={false}
        cards={[demoCard]}
        filteredCards={[demoCard]}
        error={null}
        removingDemo={false}
        onRefreshCards={vi.fn(async () => {})}
        onRemoveDemoCards={vi.fn()}
        onSelectDrillDown={vi.fn()}
      />
    )
    expect(screen.getByText(/Showing a sample demo card/i)).toBeTruthy()
    expect(screen.queryByText(/earlier version/i)).toBeNull()
  })
})
