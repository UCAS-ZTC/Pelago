// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PelagoSnapshotPreviewSummary } from './pelago-company-snapshot-import'
import { PelagoSnapshotImportPreviewPanel } from './PelagoCompanySnapshotPanels'

function makeBaseDiff(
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
    modelFabricRouteGroupsToAdd: 0,
    modelFabricRouteGroupsToUpdate: 0,
    modelFabricUnsupported: false,
    autonomousPolicyEscalation: null,
    ...overrides
  }
}

afterEach(() => {
  cleanup()
})

describe('PelagoSnapshotImportPreviewPanel autonomous governance escalation guard', () => {
  it('shows destructive before -> after warning and opt-in checkbox when snapshot requests autonomous policy', () => {
    const onAutonomousChange = vi.fn()
    render(
      <PelagoSnapshotImportPreviewPanel
        fileName="company.pelago.json"
        diff={makeBaseDiff({
          autonomousPolicyEscalation: { from: 'approval', to: 'autonomous' }
        })}
        secretFindings={[]}
        importMode="merge"
        includeShellRules={false}
        includePrivateNetwork={false}
        includeAutonomousPolicy={false}
        busy={false}
        onModeChange={vi.fn()}
        onIncludeShellRulesChange={vi.fn()}
        onIncludePrivateNetworkChange={vi.fn()}
        onIncludeAutonomousPolicyChange={onAutonomousChange}
      />
    )

    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('approval')
    expect(alert.textContent).toContain('autonomous')

    const checkbox = screen.getByRole('checkbox', {
      name: /Allow switching governance policy from approval to autonomous/i
    })
    expect(checkbox.getAttribute('aria-checked')).toBe('false')

    fireEvent.click(checkbox)
    expect(onAutonomousChange).toHaveBeenCalledWith(true)
  })

  it('hides autonomous policy warning and checkbox when no escalation is present', () => {
    render(
      <PelagoSnapshotImportPreviewPanel
        fileName="company.pelago.json"
        diff={makeBaseDiff({ autonomousPolicyEscalation: null })}
        secretFindings={[]}
        importMode="merge"
        includeShellRules={false}
        includePrivateNetwork={false}
        includeAutonomousPolicy={false}
        busy={false}
        onModeChange={vi.fn()}
        onIncludeShellRulesChange={vi.fn()}
        onIncludePrivateNetworkChange={vi.fn()}
        onIncludeAutonomousPolicyChange={vi.fn()}
      />
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(
      screen.queryByRole('checkbox', { name: /Allow switching governance policy/i })
    ).toBeNull()
  })
})
