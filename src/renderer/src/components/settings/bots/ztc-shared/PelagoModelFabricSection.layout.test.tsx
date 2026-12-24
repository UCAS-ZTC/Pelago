// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  listModelFabricProviders: vi.fn()
}))

vi.mock('./pelago-model-fabric-client', () => ({
  listModelFabricProviders: (...args: unknown[]) => mocks.listModelFabricProviders(...args)
}))
vi.mock('./PelagoModelFabricAddDialog', () => ({ PelagoModelFabricAddDialog: () => null }))
vi.mock('./PelagoModelFabricDefaultStrip', () => ({ PelagoModelFabricDefaultStrip: () => null }))
vi.mock('./PelagoModelFabricProviderRow', () => ({
  PelagoModelFabricProviderRow: () => null,
  PelagoModelFabricStatusStrip: () => null
}))
vi.mock('./PelagoModelFabricProviderSheet', () => ({ PelagoModelFabricProviderSheet: () => null }))
vi.mock('./PelagoModelFabricRouteGroupsBlock', () => ({
  PelagoModelFabricRouteGroupsBlock: () => null
}))
vi.mock('./use-model-fabric-row-actions', () => ({
  useModelFabricRowActions: () => ({
    syncingIds: new Set(),
    probingIds: new Set(),
    togglingIds: new Set(),
    probeResults: {},
    clearProbeStatus: vi.fn(),
    handleToggleEnabled: vi.fn(),
    handleQuickProbe: vi.fn(),
    handleQuickSync: vi.fn()
  })
}))

import { PelagoModelFabricSection } from './PelagoModelFabricSection'

describe('PelagoModelFabricSection responsive header (H-03)', () => {
  beforeEach(() => {
    mocks.listModelFabricProviders.mockResolvedValue({
      providers: [],
      routeGroups: [],
      status: { listening: false, port: 0, inUseByProvider: {} }
    })
  })

  afterEach(cleanup)

  it('gives the title/description column a minimum wrap basis so narrow 960x700 viewports wrap action buttons cleanly', async () => {
    render(<PelagoModelFabricSection />)
    const heading = await screen.findByRole('heading', {
      name: /Custom Providers & Model Routing Center/i
    })
    await waitFor(() => expect(mocks.listModelFabricProviders).toHaveBeenCalled())

    const titleColumn = heading.parentElement?.parentElement
    const headerRow = titleColumn?.parentElement
    expect(headerRow?.className).toContain('flex-wrap')
    expect(titleColumn?.className).toContain('basis-[260px]')
    expect(titleColumn?.className).toContain('min-w-[min(240px,100%)]')
    expect(titleColumn?.className).not.toContain('min-w-0')
  })
})
