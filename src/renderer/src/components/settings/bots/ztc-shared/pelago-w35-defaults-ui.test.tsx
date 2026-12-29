// @vitest-environment happy-dom
// UI tests for Issue 5f (Role Tool Preset Picker), 5g-2 (Frontier Tier Pool Advisory), and 5g-3 (Opt-In Quick-Init Card).
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildCreateBotToolPolicyFields,
  createToolPolicyDraftForPreset,
  type PelagoHostMcpCandidate,
  type PelagoRoleToolPresetId
} from '../../../../../../shared/ztc-bots/pelago-role-tool-presets'
import type { PelagoModelCatalogEntry } from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'
import { summarizePelagoTierHealth } from '../../../../../../shared/ztc-bots/pelago-model-tier-health'
import { ZTC_SHARED_SOUL_SEED } from '../../../../../../shared/ztc-bots/ztc-shared-seed-templates'
import { PelagoNewBotToolPresetPicker } from '../../../bots/PelagoNewBotToolPresetPicker'
import type { NewBotToolPresetController } from '../../../bots/use-new-bot-tool-preset'
import { writeTeamOpsQuickInitDismissed } from '../../../ztc-dashboard/pelago-dashboard-session-storage'
import { PelagoModelTierSlotsSection } from './PelagoModelTierSlotsSection'
import { PelagoTeamOpsQuickInitCard } from './PelagoTeamOpsQuickInitCard'
import type * as ZtcSharedBotClientModule from './ztc-shared-bot-client'
import type * as PelagoOrgClientModule from '../../../pelago-org/pelago-org-client'

const mocks = vi.hoisted(() => ({
  saveZtcSharedSoul: vi.fn(),
  savePelagoGovernanceSettings: vi.fn()
}))

vi.mock('./ztc-shared-bot-client', async (importOriginal) => {
  const actual = await importOriginal<typeof ZtcSharedBotClientModule>()
  return {
    ...actual,
    saveZtcSharedSoul: (...args: unknown[]) => mocks.saveZtcSharedSoul(...args)
  }
})

vi.mock('../../../pelago-org/pelago-org-client', async (importOriginal) => {
  const actual = await importOriginal<typeof PelagoOrgClientModule>()
  return {
    ...actual,
    savePelagoGovernanceSettings: (...args: unknown[]) => mocks.savePelagoGovernanceSettings(...args)
  }
})

function makeCatalogEntry(overrides: Partial<PelagoModelCatalogEntry>): PelagoModelCatalogEntry {
  return {
    key: 'codex::gpt-5.4',
    agent: 'codex',
    modelId: 'gpt-5.4',
    displayName: 'GPT-5.4',
    tier: 'balanced',
    specialties: ['coding'],
    billingKind: 'subscription',
    quotaWeight: 1,
    pricingSource: 'estimated',
    source: 'default',
    isNewDiscovery: false,
    isCustomOnly: false,
    defaultTier: 'balanced',
    defaultSpecialties: ['coding'],
    defaultBillingKind: 'subscription',
    defaultQuotaWeight: 1,
    botToolsOff: false,
    installed: true,
    health: 'healthy',
    ...overrides
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  writeTeamOpsQuickInitDismissed('local', false)
})

afterEach(() => {
  cleanup()
})

describe('W3.5 UI checks (5f, 5g-2, 5g-3)', () => {
  it('[5g-2] renders Frontier empty advisory in Model Routing Center when frontier healthyCount === 0 and hides when healthy', () => {
    const balancedOnly = [makeCatalogEntry({ key: 'codex::bal', modelId: 'bal', tier: 'balanced', health: 'healthy' })]
    const { rerender } = render(
      <PelagoModelTierSlotsSection
        entries={balancedOnly}
        tierHealthSummary={summarizePelagoTierHealth(balancedOnly)}
        policy={{}}
        busy={false}
        hasOverrides={false}
        onUpdatePolicy={vi.fn()}
        onAutoRecommend={vi.fn()}
        onExportJson={vi.fn()}
        onImportJson={vi.fn()}
        onRequestResetAll={vi.fn()}
      />
    )
    expect(document.querySelector('[data-pelago-frontier-pool-advisory]')).not.toBeNull()
    expect(document.querySelector('[data-pelago-frontier-pool-advisory]')?.textContent).toContain('Balanced')
    expect(document.querySelector('[data-pelago-tier-pool-health="frontier"]')?.textContent).toContain('0/0')

    const economyOnly = [makeCatalogEntry({ key: 'codex::mini', modelId: 'mini', tier: 'economy', health: 'healthy' })]
    rerender(
      <PelagoModelTierSlotsSection
        entries={economyOnly}
        tierHealthSummary={summarizePelagoTierHealth(economyOnly)}
        policy={{}}
        busy={false}
        hasOverrides={false}
        onUpdatePolicy={vi.fn()}
        onAutoRecommend={vi.fn()}
        onExportJson={vi.fn()}
        onImportJson={vi.fn()}
        onRequestResetAll={vi.fn()}
      />
    )
    expect(document.querySelector('[data-pelago-frontier-pool-advisory]')?.textContent).toContain('Economy')

    rerender(
      <PelagoModelTierSlotsSection
        entries={[]}
        tierHealthSummary={summarizePelagoTierHealth([])}
        policy={{}}
        busy={false}
        hasOverrides={false}
        onUpdatePolicy={vi.fn()}
        onAutoRecommend={vi.fn()}
        onExportJson={vi.fn()}
        onImportJson={vi.fn()}
        onRequestResetAll={vi.fn()}
      />
    )
    const noFallbackText = document.querySelector('[data-pelago-frontier-pool-advisory]')?.textContent ?? ''
    expect(noFallbackText).toContain('no healthy fallback tier')
    expect(noFallbackText).not.toContain('Balanced')

    const withFrontier = [
      ...balancedOnly,
      makeCatalogEntry({ key: 'claude::opus', agent: 'claude', modelId: 'opus', tier: 'frontier', health: 'healthy' })
    ]
    rerender(
      <PelagoModelTierSlotsSection
        entries={withFrontier}
        tierHealthSummary={summarizePelagoTierHealth(withFrontier)}
        policy={{}}
        busy={false}
        hasOverrides={false}
        onUpdatePolicy={vi.fn()}
        onAutoRecommend={vi.fn()}
        onExportJson={vi.fn()}
        onImportJson={vi.fn()}
        onRequestResetAll={vi.fn()}
      />
    )
    expect(document.querySelector('[data-pelago-frontier-pool-advisory]')).toBeNull()
    expect(document.querySelector('[data-pelago-tier-pool-health="frontier"]')?.textContent).toContain('1/1')
  })

  it('[5g-3] Team Ops Quick-Init card is strictly opt-in, dismissible, and initializes guidelines + daily briefing on click', async () => {
    mocks.saveZtcSharedSoul.mockResolvedValue({ ok: true, soulSignature: 'sig-next' })
    mocks.savePelagoGovernanceSettings.mockResolvedValue({ ok: true })
    const onApplied = vi.fn()

    const { rerender } = render(
      <PelagoTeamOpsQuickInitCard
        hostId="local"
        soul={ZTC_SHARED_SOUL_SEED}
        soulSignature="sig-0"
        schedule={{ dailyEnabled: false, weeklyEnabled: false }}
        onApplied={onApplied}
      />
    )
    expect(document.querySelector('[data-pelago-team-ops-quick-init]')).not.toBeNull()
    // Never auto-enables without founder click.
    expect(mocks.saveZtcSharedSoul).not.toHaveBeenCalled()
    expect(mocks.savePelagoGovernanceSettings).not.toHaveBeenCalled()

    fireEvent.click(document.querySelector('[data-pelago-team-ops-quick-init-apply]') as HTMLElement)
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1))
    expect(mocks.saveZtcSharedSoul).toHaveBeenCalledTimes(1)
    expect(mocks.savePelagoGovernanceSettings).toHaveBeenCalledWith(
      {
        operatingDigestSchedule: expect.objectContaining({ dailyEnabled: true, weeklyEnabled: false })
      },
      { kind: 'local' }
    )

    // Once customized or scheduled, card disappears cleanly.
    rerender(
      <PelagoTeamOpsQuickInitCard
        hostId="local"
        soul="# Custom"
        soulSignature="sig-next"
        schedule={{ dailyEnabled: true, weeklyEnabled: false }}
        onApplied={onApplied}
      />
    )
    expect(document.querySelector('[data-pelago-team-ops-quick-init]')).toBeNull()
  })

  it('[5g-3] Team Ops Quick-Init card hides immediately when dismissed', () => {
    render(
      <PelagoTeamOpsQuickInitCard
        hostId="local"
        soul={ZTC_SHARED_SOUL_SEED}
        schedule={{ dailyEnabled: false, weeklyEnabled: false }}
      />
    )
    expect(document.querySelector('[data-pelago-team-ops-quick-init]')).not.toBeNull()
    fireEvent.click(document.querySelector('[data-pelago-team-ops-quick-init-dismiss]') as HTMLElement)
    expect(document.querySelector('[data-pelago-team-ops-quick-init]')).toBeNull()
  })

  it('[5f] PelagoNewBotToolPresetPicker previews filtered MCPs and supports one-click Inherit all', () => {
    const mcps: PelagoHostMcpCandidate[] = [
      { id: 'mcp-xhs', name: 'xiaohongshu' },
      { id: 'mcp-arxiv', name: 'arxiv-paper' }
    ]
    const selectPreset = vi.fn()
    const inheritAll = vi.fn()
    const toggleHostMcp = vi.fn()
    const makeController = (presetId: PelagoRoleToolPresetId): NewBotToolPresetController => {
      const draft = createToolPolicyDraftForPreset(presetId, mcps)
      return {
        presetId,
        inferredPreset: 'content_ops',
        draft,
        hostMcps: mcps,
        hasGoogleAccounts: false,
        hub: null,
        selectPreset,
        inheritAll,
        setCapability: vi.fn(),
        toggleHostMcp,
        reset: vi.fn(),
        createFields: buildCreateBotToolPolicyFields(draft)
      }
    }

    render(<PelagoNewBotToolPresetPicker controller={makeController('content_ops')} />)
    expect(screen.getByText(/Connected tools on this computer \(1\/2\)/)).toBeTruthy()
    fireEvent.click(document.querySelector('[data-pelago-tool-preset-toggle-details]') as HTMLElement)
    expect(document.querySelector('[data-pelago-tool-preset-mcp="mcp-xhs"]')).not.toBeNull()
    expect(document.querySelector('[data-pelago-tool-preset-mcp="mcp-arxiv"]')).not.toBeNull()

    fireEvent.click(document.querySelector('[data-pelago-tool-preset-inherit-all]') as HTMLElement)
    expect(inheritAll).toHaveBeenCalledTimes(1)
  })
})
