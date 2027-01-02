// @vitest-environment happy-dom
// What the playbooks and the sample card say (P1 D-03, D-08).
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'

vi.mock('./PelagoCompanyBlueprintsSection', () => ({
  PelagoCompanyBlueprintsSection: () => <div data-testid="blueprints" />
}))

import { LEGACY_DEMO_CARD_ID, PelagoCardsSection } from './PelagoCardsSection'
import { PelagoPlaybookGuideTab } from './PelagoPlaybookGuideTab'

afterEach(cleanup)

describe('the words of the playbooks', () => {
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
