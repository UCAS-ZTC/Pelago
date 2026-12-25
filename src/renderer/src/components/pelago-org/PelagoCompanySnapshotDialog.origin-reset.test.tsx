// @vitest-environment happy-dom
// R2-13 UI verification: PelagoCompanySnapshotDialog surfaces Origin-Bound API key warning &
// explicit consent checkbox in replace mode using agreed pelago.org.snapshot.originReset* keys.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PELAGO_SNAPSHOT_SCHEMA_VERSION,
  type PelagoCompanySnapshot
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import type { PelagoSnapshotPreviewSummary } from './pelago-company-snapshot-import'

const mocks = vi.hoisted(() => ({
  previewPelagoSnapshotImport: vi.fn(),
  applyPelagoSnapshotImport: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
  toastWarning: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    info: (...args: unknown[]) => mocks.toastInfo(...args),
    warning: (...args: unknown[]) => mocks.toastWarning(...args)
  }
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate:
    () =>
    (key: string, fallback: string, vars?: Record<string, string | number>) => {
      const rendered = vars
        ? Object.entries(vars).reduce(
            (acc, [k, v]) => acc.replaceAll(`{{${k}}}`, String(v)),
            fallback
          )
        : fallback
      return `[${key}] ${rendered}`
    }
}))

vi.mock('./pelago-company-snapshot-client', () => ({
  previewPelagoSnapshotImport: (...args: unknown[]) => mocks.previewPelagoSnapshotImport(...args),
  applyPelagoSnapshotImport: (...args: unknown[]) => mocks.applyPelagoSnapshotImport(...args),
  exportPelagoCompanySnapshotFromHost: vi.fn(),
  triggerSnapshotDownload: vi.fn()
}))

import { PelagoCompanySnapshotDialog } from './PelagoCompanySnapshotDialog'

function makePreviewDiff(
  overrides: Partial<PelagoSnapshotPreviewSummary> = {}
): PelagoSnapshotPreviewSummary {
  return {
    mode: 'merge',
    departmentsToAdd: 0,
    departmentsToUpdate: 0,
    departmentsToSkip: 0,
    modelOverridesCount: 0,
    rulesToAdd: 0,
    rulesToUpdate: 0,
    rulesToSkip: 0,
    shellCommandRuleCount: 0,
    crossHostRuleCount: 0,
    pipelinesToAdd: 0,
    pipelinesToUpdate: 0,
    pipelinesToSkip: 0,
    shellGatePipelineCount: 0,
    remoteSkippedPrivilegedPipelineCount: 0,
    crossHostPipelineCount: 0,
    remoteAgentPipelineCount: 0,
    scheduledPipelineCount: 0,
    a2aPeersToAdd: 0,
    a2aPeersToUpdate: 0,
    a2aPeersToSkip: 0,
    a2aPeersPrivateNetworkCount: 0,
    remoteSkippedA2aPeerCount: 0,
    willUpdateSoul: false,
    willUpdateMemory: false,
    memoryFactsToAdd: 0,
    sharedTopicsToAdd: 0,
    sharedTopicsToUpdate: 0,
    sharedSkillsToAdd: 0,
    sharedSkillsToUpdate: 0,
    botsToAdd: 0,
    botsToUpdate: 0,
    botsChiefOrSoulCount: 0,
    willUpdateGovernance: false,
    willUpdateCompanyPolicy: false,
    willUpdateDefaults: false,
    modelFabricProvidersToAdd: 0,
    modelFabricProvidersToUpdate: 0,
    modelFabricProvidersMissingKeys: 0,
    modelFabricPrivateNetworkCount: 0,
    modelFabricOriginResetProviderIds: [],
    modelFabricOriginResetProviders: [],
    modelFabricRouteGroupsToAdd: 0,
    modelFabricRouteGroupsToUpdate: 0,
    modelFabricUnsupported: false,
    autonomousPolicyEscalation: null,
    ...overrides
  }
}

const sampleSnapshot: PelagoCompanySnapshot = {
  schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
  exportedAt: 1000,
  modelFabricProviders: [
    {
      id: 'openai',
      label: 'OpenAI Relay',
      presetId: 'openai',
      protocol: 'openai-chat',
      baseUrl: 'https://relay.example.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      requiresApiKey: true,
      models: [{ id: 'gpt-4o-mini', enabled: true }],
      failover: { cooldownMs: 60_000, maxAttempts: 2 }
    }
  ]
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
})

async function pickSnapshotAndSwitchToReplace(): Promise<void> {
  const input = document.body.querySelector('input[type="file"]') as HTMLInputElement | null
  if (!input) {
    throw new Error('Snapshot file input not mounted in dialog portal')
  }
  const file = new File([JSON.stringify(sampleSnapshot)], 'company.pelago.json', {
    type: 'application/json'
  })
  Object.defineProperty(file, 'text', {
    value: async () => JSON.stringify(sampleSnapshot)
  })
  fireEvent.change(input, { target: { files: [file] } })
  const replaceBtn = await screen.findByRole('button', { name: /pelago\.snapshot\.modeReplace/i })
  fireEvent.click(replaceBtn)
}

describe('R2-13 PelagoCompanySnapshotDialog origin-bound key reset consent', () => {
  it('shows warning & unchecked consent box in replace mode and skips protected providers with toast when left unchecked', async () => {
    mocks.previewPelagoSnapshotImport
      .mockResolvedValueOnce(makePreviewDiff({ mode: 'merge' }))
      .mockResolvedValueOnce(
        makePreviewDiff({
          mode: 'replace',
          modelFabricOriginResetProviderIds: ['openai'],
          modelFabricOriginResetProviders: [
            { id: 'openai', label: 'OpenAI Relay', reasons: ['origin_changed'] }
          ]
        })
      )
    mocks.applyPelagoSnapshotImport.mockResolvedValueOnce({
      departmentsApplied: 0,
      rulesApplied: 0,
      pipelinesApplied: 0,
      factsAdded: 0,
      topicsApplied: 0,
      skillsApplied: 0,
      botsApplied: 0,
      providersApplied: 0,
      providersSkippedLegacy: 0,
      providersSkippedOriginProtected: 1,
      providersSkippedOriginProtectedIds: ['openai'],
      routeGroupsApplied: 0,
      routeGroupsSkippedLegacy: 0,
      unresolvedRuleRefs: 0,
      unresolvedPipelineRefs: 0
    })

    render(
      <PelagoCompanySnapshotDialog
        open
        target={{ kind: 'local' }}
        onOpenChange={vi.fn()}
      />
    )
    await pickSnapshotAndSwitchToReplace()

    expect(
      await screen.findByText(/pelago\.org\.snapshot\.originResetWarningTitle/)
    ).toBeTruthy()
    expect(screen.getByText(/pelago\.org\.snapshot\.originResetWarningDesc/)).toBeTruthy()
    expect(screen.getByText(/OpenAI Relay \(openai\)/)).toBeTruthy()

    const consentCheckbox = screen.getByRole('checkbox', {
      name: /pelago\.org\.snapshot\.originResetConsentLabel/
    })
    expect(consentCheckbox.getAttribute('aria-checked')).toBe('false')

    fireEvent.click(screen.getByRole('button', { name: /pelago\.snapshot\.confirmImportBtn/ }))

    await waitFor(() => {
      expect(mocks.applyPelagoSnapshotImport).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: 'replace',
          resetOriginBoundKeys: false
        })
      )
    })
    expect(mocks.toastInfo).toHaveBeenCalledWith(
      expect.stringContaining('[pelago.org.snapshot.originResetSkippedSummary]')
    )
  })

  it('passes resetOriginBoundKeys: true when user explicitly checks the origin-reset consent checkbox', async () => {
    const replaceDiff = makePreviewDiff({
      mode: 'replace',
      modelFabricOriginResetProviderIds: ['openai'],
      modelFabricOriginResetProviders: [
        { id: 'openai', label: 'OpenAI Relay', reasons: ['origin_changed'] }
      ]
    })
    mocks.previewPelagoSnapshotImport
      .mockResolvedValueOnce(makePreviewDiff({ mode: 'merge' }))
      .mockResolvedValueOnce(replaceDiff)
      .mockResolvedValueOnce(replaceDiff)
    mocks.applyPelagoSnapshotImport.mockResolvedValueOnce({
      departmentsApplied: 0,
      rulesApplied: 0,
      pipelinesApplied: 0,
      factsAdded: 0,
      topicsApplied: 0,
      skillsApplied: 0,
      botsApplied: 0,
      providersApplied: 1,
      providersSkippedLegacy: 0,
      providersSkippedOriginProtected: 0,
      providersSkippedOriginProtectedIds: [],
      routeGroupsApplied: 0,
      routeGroupsSkippedLegacy: 0,
      unresolvedRuleRefs: 0,
      unresolvedPipelineRefs: 0
    })

    render(
      <PelagoCompanySnapshotDialog
        open
        target={{ kind: 'local' }}
        onOpenChange={vi.fn()}
      />
    )
    await pickSnapshotAndSwitchToReplace()

    const consentCheckbox = await screen.findByRole('checkbox', {
      name: /pelago\.org\.snapshot\.originResetConsentLabel/
    })
    fireEvent.click(consentCheckbox)

    await waitFor(() => {
      expect(consentCheckbox.getAttribute('aria-checked')).toBe('true')
    })

    fireEvent.click(screen.getByRole('button', { name: /pelago\.snapshot\.confirmImportBtn/ }))

    await waitFor(() => {
      expect(mocks.applyPelagoSnapshotImport).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: 'replace',
          resetOriginBoundKeys: true
        })
      )
    })
    expect(mocks.toastInfo).not.toHaveBeenCalled()
  })
})
