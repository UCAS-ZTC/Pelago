import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PELAGO_SNAPSHOT_SCHEMA_VERSION,
  redactPelagoCompanySnapshot,
  type PelagoCompanySnapshot
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import { PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES } from '../../../../shared/ztc-bots/pelago-org-schema'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoOrgStateSnapshot } from './pelago-org-client'

const mocks = vi.hoisted(() => ({
  fetchPelagoOrgState: vi.fn(),
  fetchPelagoDepartmentMemory: vi.fn(),
  savePelagoGovernanceSettings: vi.fn(),
  upsertPelagoDepartment: vi.fn(),
  readZtcSharedHub: vi.fn(),
  saveZtcSharedDefaults: vi.fn(),
  saveZtcSharedSoul: vi.fn(),
  fetchPelagoModelCatalog: vi.fn(),
  listZtcEventRules: vi.fn(),
  listModelFabricProviders: vi.fn(),
  upsertModelFabricProvider: vi.fn(),
  upsertModelFabricRouteGroup: vi.fn(),
  listPelagoPipelines: vi.fn(),
  fetchPelagoA2aStatus: vi.fn(),
  importSnapshotDepartments: vi.fn(),
  importSnapshotTopicsAndBots: vi.fn(),
  exportSnapshotTopicsAndBots: vi.fn(),
  listLiveHostBotsForSnapshot: vi.fn(),
  importSnapshotPipelinesToHost: vi.fn(),
  exportSnapshotPipelinesFromHost: vi.fn(),
  exportSnapshotA2aPeersFromHost: vi.fn(),
  exportSnapshotSharedSkills: vi.fn(),
  importSnapshotSharedSkills: vi.fn()
}))

vi.mock('./pelago-org-client', () => ({
  fetchPelagoOrgState: (...args: unknown[]) => mocks.fetchPelagoOrgState(...args),
  fetchPelagoDepartmentMemory: (...args: unknown[]) => mocks.fetchPelagoDepartmentMemory(...args),
  savePelagoGovernanceSettings: (...args: unknown[]) => mocks.savePelagoGovernanceSettings(...args),
  upsertPelagoDepartment: (...args: unknown[]) => mocks.upsertPelagoDepartment(...args)
}))
vi.mock('@/components/settings/bots/ztc-shared/ztc-shared-bot-client', () => ({
  readZtcSharedHub: (...args: unknown[]) => mocks.readZtcSharedHub(...args),
  saveZtcSharedDefaults: (...args: unknown[]) => mocks.saveZtcSharedDefaults(...args),
  saveZtcSharedSoul: (...args: unknown[]) => mocks.saveZtcSharedSoul(...args),
  addZtcSharedMemory: vi.fn(),
  forgetZtcSharedMemory: vi.fn()
}))
vi.mock('@/components/settings/bots/ztc-shared/pelago-model-registry-client', () => ({
  fetchPelagoModelCatalog: (...args: unknown[]) => mocks.fetchPelagoModelCatalog(...args),
  importPelagoModelOverrides: vi.fn(),
  savePelagoModelPolicy: vi.fn()
}))
vi.mock('@/components/settings/bots/ztc-shared/pelago-model-fabric-client', () => ({
  listModelFabricProviders: (...args: unknown[]) => mocks.listModelFabricProviders(...args),
  upsertModelFabricProvider: (...args: unknown[]) => mocks.upsertModelFabricProvider(...args),
  upsertModelFabricRouteGroup: (...args: unknown[]) => mocks.upsertModelFabricRouteGroup(...args)
}))
vi.mock('@/components/ztc-events/ztc-events-client', () => ({
  listZtcEventRules: (...args: unknown[]) => mocks.listZtcEventRules(...args),
  upsertZtcEventRule: vi.fn()
}))
vi.mock('@/components/pelago-pipelines/pelago-pipelines-client', () => ({
  isLegacyPipelinesRpcError: () => false,
  listPelagoPipelines: (...args: unknown[]) => mocks.listPelagoPipelines(...args)
}))
vi.mock('@/components/pelago-a2a/pelago-a2a-client', () => ({
  isLegacyA2aRpcError: () => false,
  fetchPelagoA2aStatus: (...args: unknown[]) => mocks.fetchPelagoA2aStatus(...args)
}))
vi.mock('./pelago-company-snapshot-departments', () => ({
  importSnapshotDepartments: (...args: unknown[]) => mocks.importSnapshotDepartments(...args)
}))
vi.mock('./pelago-company-snapshot-bots-topics', () => ({
  importSnapshotTopicsAndBots: (...args: unknown[]) => mocks.importSnapshotTopicsAndBots(...args),
  exportSnapshotTopicsAndBots: (...args: unknown[]) => mocks.exportSnapshotTopicsAndBots(...args),
  listLiveHostBotsForSnapshot: (...args: unknown[]) => mocks.listLiveHostBotsForSnapshot(...args)
}))
vi.mock('./pelago-company-snapshot-pipelines', () => ({
  importSnapshotPipelinesToHost: (...args: unknown[]) =>
    mocks.importSnapshotPipelinesToHost(...args),
  exportSnapshotPipelinesFromHost: (...args: unknown[]) =>
    mocks.exportSnapshotPipelinesFromHost(...args),
  exportSnapshotA2aPeersFromHost: (...args: unknown[]) =>
    mocks.exportSnapshotA2aPeersFromHost(...args)
}))
vi.mock('./pelago-company-snapshot-skills', () => ({
  exportSnapshotSharedSkills: (...args: unknown[]) => mocks.exportSnapshotSharedSkills(...args),
  importSnapshotSharedSkills: (...args: unknown[]) => mocks.importSnapshotSharedSkills(...args)
}))

import { exportPelagoCompanySnapshotFromHost } from './pelago-company-snapshot-client'
import {
  applyPelagoSnapshotImport,
  previewPelagoSnapshotImport
} from './pelago-company-snapshot-import'
import {
  buildSnapshotGovernancePatch,
  detectAutonomousGovernanceEscalation,
  formatSnapshotImportedToast,
  isFactoryDefaultOrgTerminology,
  restoreSnapshotDepartmentHeads
} from './pelago-company-snapshot-merge-helpers'

function makeDept(overrides: Partial<PelagoDepartmentRecord> = {}): PelagoDepartmentRecord {
  return {
    deptId: 'dept-eng',
    name: 'Engineering',
    kind: 'department',
    kindLabel: null,
    parentDeptId: null,
    headBotId: 'bot-old-lead',
    linkedGroupId: null,
    autoSyncChannel: true,
    charter: 'Build great software',
    accentToken: 'primary',
    sortOrder: 0,
    modelPolicy: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function makeDefaultOrgState(
  overrides: Partial<PelagoOrgStateSnapshot> = {}
): PelagoOrgStateSnapshot {
  return {
    tree: [],
    departments: [],
    orgTerminology: { preset: 'pragmatic' },
    governancePolicy: 'balanced',
    defaultDelegationTimeoutMinutes: PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES,
    chiefGroupTriage: true,
    pendingProposals: [],
    recentAudits: [],
    delegations: [],
    ...overrides
  }
}

const mockT = (_key: string, fallback: string, vars?: Record<string, string | number>) =>
  vars
    ? Object.entries(vars).reduce((acc, [k, v]) => acc.replaceAll(`{{${k}}}`, String(v)), fallback)
    : fallback

beforeEach(() => {
  vi.clearAllMocks()
  mocks.fetchPelagoDepartmentMemory.mockResolvedValue({ deptId: 'dept-eng', text: '' })
  mocks.readZtcSharedHub.mockResolvedValue({ soul: '', memory: '', topics: [], defaults: {} })
  mocks.fetchPelagoModelCatalog.mockResolvedValue({ overrides: [], companyPolicy: null })
  mocks.listZtcEventRules.mockResolvedValue({ rules: [] })
  mocks.listModelFabricProviders.mockResolvedValue({ providers: [], routeGroups: [] })
  mocks.upsertModelFabricProvider.mockResolvedValue({ provider: {} })
  mocks.upsertModelFabricRouteGroup.mockResolvedValue({ routeGroup: {} })
  mocks.listPelagoPipelines.mockResolvedValue({ pipelines: [] })
  mocks.fetchPelagoA2aStatus.mockResolvedValue({ peers: [] })
  mocks.exportSnapshotTopicsAndBots.mockResolvedValue({ sharedTopics: undefined, bots: undefined })
  mocks.exportSnapshotPipelinesFromHost.mockResolvedValue(undefined)
  mocks.exportSnapshotA2aPeersFromHost.mockResolvedValue(undefined)
  mocks.exportSnapshotSharedSkills.mockResolvedValue({
    sharedSkills: undefined,
    truncatedSkillsCount: 0
  })
  mocks.importSnapshotSharedSkills.mockResolvedValue(0)
  mocks.importSnapshotPipelinesToHost.mockResolvedValue({
    pipelinesApplied: 0,
    unresolvedPipelineRefs: 0
  })
  mocks.savePelagoGovernanceSettings.mockResolvedValue({})
  mocks.upsertPelagoDepartment.mockResolvedValue({})
})

describe('Pelago Company Snapshot headBotId preservation, merge defaults, and import toast', () => {
  it('exports headBotId and surrogate-safe headBotName on PelagoSnapshotDepartment and preserves headBotId during redaction', async () => {
    const emojiTailName = `${'A'.repeat(47)}🚀`
    mocks.fetchPelagoOrgState.mockResolvedValue(
      makeDefaultOrgState({ departments: [makeDept({ headBotId: 'bot-old-lead' })] })
    )
    mocks.listLiveHostBotsForSnapshot.mockResolvedValue([
      { id: 'bot-old-lead', name: emojiTailName }
    ])

    const { snapshot } = await exportPelagoCompanySnapshotFromHost({ kind: 'local' })
    expect(snapshot.departments?.[0]?.headBotId).toBe('bot-old-lead')
    expect(snapshot.departments?.[0]?.headBotName).toBe('A'.repeat(47))

    // SEC-L6: headBotId is treated as a strict identifier and headBotName is capped to 48 chars after redaction.
    const syntheticId = `${'sk'}-identifier-bot-${'1234567890'.repeat(2)}`
    const syntheticToken = `${'sk'}-${'1234567890'.repeat(4)}`
    const withSensitiveHeadName: PelagoCompanySnapshot = {
      schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
      exportedAt: 1000,
      departments: [
        {
          deptId: 'dept-eng',
          name: 'Engineering',
          kind: 'department',
          parentDeptId: null,
          headBotId: syntheticId,
          headBotName: `Lead ${syntheticToken}`,
          accentToken: 'primary',
          sortOrder: 0
        }
      ]
    }
    const redacted = redactPelagoCompanySnapshot(withSensitiveHeadName)
    expect(redacted.departments?.[0]?.headBotId).toBe(syntheticId)
    expect((redacted.departments?.[0]?.headBotName ?? '').length).toBeLessThanOrEqual(48)
    expect(redacted.departments?.[0]?.headBotName).not.toContain(syntheticToken.slice(0, 12))
  })

  it('never weakens governancePolicy in merge mode, applies factory-default chiefGroupTriage, and requires opt-in for autonomous escalation', () => {
    expect(isFactoryDefaultOrgTerminology({ preset: 'pragmatic' })).toBe(true)
    expect(isFactoryDefaultOrgTerminology({ preset: 'corporate' })).toBe(false)
    expect(isFactoryDefaultOrgTerminology({ preset: 'pragmatic', companyName: 'Acme Corp' })).toBe(
      false
    )

    const incomingTighten = {
      governancePolicy: 'approval' as const,
      defaultDelegationTimeoutMinutes: 45,
      chiefGroupTriage: false,
      orgTerminology: { preset: 'corporate' as const, companyName: 'Acme' }
    }
    const freshPatch = buildSnapshotGovernancePatch(incomingTighten, makeDefaultOrgState(), 'merge')
    expect(freshPatch).toEqual({
      governancePolicy: 'approval',
      defaultDelegationTimeoutMinutes: 45,
      chiefGroupTriage: false,
      orgTerminology: { preset: 'corporate', companyName: 'Acme' }
    })

    // Merge mode never auto-downgrades balanced -> autonomous or approval -> balanced/autonomous,
    // while non-factory chiefGroupTriage applies when live host is still at factory default (true).
    expect(
      buildSnapshotGovernancePatch(
        { governancePolicy: 'autonomous', chiefGroupTriage: false },
        makeDefaultOrgState({ governancePolicy: 'balanced', chiefGroupTriage: true }),
        'merge'
      )
    ).toEqual({ chiefGroupTriage: false })
    expect(
      buildSnapshotGovernancePatch(
        { governancePolicy: 'autonomous', chiefGroupTriage: true },
        makeDefaultOrgState({ governancePolicy: 'balanced', chiefGroupTriage: false }),
        'merge'
      )
    ).toEqual({})
    expect(
      buildSnapshotGovernancePatch(
        { governancePolicy: 'balanced' },
        makeDefaultOrgState({ governancePolicy: 'approval' }),
        'merge'
      )
    ).toEqual({})
    expect(
      buildSnapshotGovernancePatch(
        { governancePolicy: 'autonomous' },
        makeDefaultOrgState({ governancePolicy: 'approval' }),
        'merge'
      )
    ).toEqual({})

    // Replace mode ALSO blocks autonomous escalation unless allowAutonomous is explicitly opted in.
    expect(
      buildSnapshotGovernancePatch(
        { governancePolicy: 'autonomous', chiefGroupTriage: false },
        makeDefaultOrgState({ governancePolicy: 'balanced', chiefGroupTriage: true }),
        'replace'
      )
    ).toEqual({ chiefGroupTriage: false })
    expect(
      buildSnapshotGovernancePatch(
        { governancePolicy: 'autonomous' },
        makeDefaultOrgState({ governancePolicy: 'balanced' }),
        'replace',
        { allowAutonomous: true }
      )
    ).toEqual({ governancePolicy: 'autonomous' })
    expect(
      buildSnapshotGovernancePatch(
        { governancePolicy: 'autonomous' },
        makeDefaultOrgState({ governancePolicy: 'approval' }),
        'merge',
        { allowAutonomous: true }
      )
    ).toEqual({ governancePolicy: 'autonomous' })

    expect(
      detectAutonomousGovernanceEscalation(
        { governancePolicy: 'autonomous' },
        makeDefaultOrgState({ governancePolicy: 'approval' })
      )
    ).toEqual({ from: 'approval', to: 'autonomous' })
    expect(
      detectAutonomousGovernanceEscalation(
        { governancePolicy: 'autonomous' },
        makeDefaultOrgState({ governancePolicy: 'autonomous' })
      )
    ).toBeNull()

    const customizedLive = makeDefaultOrgState({
      governancePolicy: 'approval',
      defaultDelegationTimeoutMinutes: 60,
      chiefGroupTriage: false,
      orgTerminology: { preset: 'alibaba' }
    })
    expect(buildSnapshotGovernancePatch(incomingTighten, customizedLive, 'merge')).toEqual({})
  })

  it('reports willUpdateGovernance accurately in merge preview for factory-default vs autonomous snapshots', async () => {
    const factorySnapshot: PelagoCompanySnapshot = {
      schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
      exportedAt: 1000,
      governancePolicy: 'balanced',
      defaultDelegationTimeoutMinutes: PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES,
      chiefGroupTriage: true,
      orgTerminology: { preset: 'pragmatic' }
    }
    mocks.fetchPelagoOrgState.mockResolvedValue(makeDefaultOrgState())
    mocks.listLiveHostBotsForSnapshot.mockResolvedValue([])

    const defaultPreview = await previewPelagoSnapshotImport(
      factorySnapshot,
      { kind: 'local' },
      'merge',
      false
    )
    expect(defaultPreview.willUpdateGovernance).toBe(false)
    expect(defaultPreview.autonomousPolicyEscalation).toBeNull()

    const autonomousSnapshot: PelagoCompanySnapshot = {
      ...factorySnapshot,
      governancePolicy: 'autonomous'
    }
    const blockedPreview = await previewPelagoSnapshotImport(
      autonomousSnapshot,
      { kind: 'local' },
      'merge',
      false
    )
    expect(blockedPreview.willUpdateGovernance).toBe(false)
    expect(blockedPreview.autonomousPolicyEscalation).toEqual({
      from: 'balanced',
      to: 'autonomous'
    })

    const optedInPreview = await previewPelagoSnapshotImport(
      autonomousSnapshot,
      { kind: 'local' },
      'merge',
      false,
      { includeAutonomousPolicy: true }
    )
    expect(optedInPreview.willUpdateGovernance).toBe(true)
  })

  it('restores headBotId by name remapping after bots are created and saves safe merge governance', async () => {
    const incoming: PelagoCompanySnapshot = {
      schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
      exportedAt: 1000,
      governancePolicy: 'approval',
      defaultDelegationTimeoutMinutes: 45,
      chiefGroupTriage: false,
      orgTerminology: { preset: 'corporate', companyName: 'NewCo' },
      departments: [
        {
          deptId: 'dept-eng',
          name: 'Engineering',
          kind: 'department',
          parentDeptId: null,
          headBotId: 'old-host-bot-id',
          headBotName: 'Alice Lead',
          accentToken: 'primary',
          sortOrder: 0
        }
      ]
    }

    mocks.fetchPelagoOrgState
      .mockResolvedValueOnce(makeDefaultOrgState())
      .mockResolvedValueOnce(makeDefaultOrgState())
      .mockResolvedValueOnce(
        makeDefaultOrgState({
          departments: [makeDept({ deptId: 'dept-eng-live', headBotId: null })]
        })
      )
    mocks.listLiveHostBotsForSnapshot
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: 'new-host-bot-99', name: 'Alice Lead', org: { departmentId: 'dept-eng-live' } }
      ])
    mocks.importSnapshotDepartments.mockResolvedValue({
      departmentsApplied: 1,
      snapshotIdToLiveId: new Map([['dept-eng', 'dept-eng-live']])
    })
    mocks.importSnapshotTopicsAndBots.mockResolvedValue({ topicsApplied: 2, botsApplied: 3 })

    const preview = await previewPelagoSnapshotImport(incoming, { kind: 'local' }, 'merge', false)
    expect(preview.willUpdateGovernance).toBe(true)

    const summary = await applyPelagoSnapshotImport({
      incoming,
      target: { kind: 'local' },
      mode: 'merge',
      includeShellRules: false
    })

    expect(mocks.savePelagoGovernanceSettings).toHaveBeenCalledWith(
      {
        governancePolicy: 'approval',
        defaultDelegationTimeoutMinutes: 45,
        chiefGroupTriage: false,
        orgTerminology: { preset: 'corporate', companyName: 'NewCo' }
      },
      { kind: 'local' }
    )
    expect(mocks.upsertPelagoDepartment).toHaveBeenCalledWith(
      {
        deptId: 'dept-eng-live',
        name: 'Engineering',
        headBotId: 'new-host-bot-99',
        promoteHeadToLead: false
      },
      { kind: 'local' }
    )
    expect(summary.botsApplied).toBe(3)
    expect(summary.topicsApplied).toBe(2)
  })

  it('prevents cross-department bot hijacking and disambiguates duplicate headBotName in merge mode', async () => {
    const incoming: PelagoCompanySnapshot = {
      schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
      exportedAt: 1000,
      departments: [
        {
          deptId: 'dept-new-a',
          name: 'New Dept A',
          kind: 'department',
          parentDeptId: null,
          headBotId: 'bot-sales-head',
          headBotName: 'Sales Chief',
          accentToken: 'primary',
          sortOrder: 0
        },
        {
          deptId: 'dept-new-b',
          name: 'New Dept B',
          kind: 'department',
          parentDeptId: null,
          headBotId: 'snap-alex',
          headBotName: 'Alex',
          accentToken: 'primary',
          sortOrder: 1
        },
        {
          deptId: 'dept-new-c',
          name: 'New Dept C',
          kind: 'department',
          parentDeptId: null,
          headBotId: 'snap-ambig',
          headBotName: 'Sam',
          accentToken: 'primary',
          sortOrder: 2
        }
      ]
    }
    mocks.fetchPelagoOrgState.mockResolvedValue(
      makeDefaultOrgState({
        departments: [
          makeDept({ deptId: 'dept-sales', name: 'Sales', headBotId: 'bot-sales-head' }),
          makeDept({ deptId: 'dept-new-a', name: 'New Dept A', headBotId: null }),
          makeDept({ deptId: 'dept-new-b', name: 'New Dept B', headBotId: null }),
          makeDept({ deptId: 'dept-new-c', name: 'New Dept C', headBotId: null })
        ]
      })
    )
    mocks.listLiveHostBotsForSnapshot.mockResolvedValue([
      { id: 'bot-sales-head', name: 'Sales Chief', org: { departmentId: 'dept-sales' } },
      { id: 'bot-alex-old', name: 'Alex', org: { departmentId: 'dept-sales' } },
      { id: 'bot-alex-new', name: 'Alex', org: { departmentId: 'dept-new-b' } },
      { id: 'bot-sam-1', name: 'Sam', org: { departmentId: null } },
      { id: 'bot-sam-2', name: 'Sam', org: { departmentId: null } }
    ])

    const restored = await restoreSnapshotDepartmentHeads({
      incoming,
      snapshotIdToLiveId: new Map(),
      mode: 'merge',
      target: { kind: 'local' },
      preExistingBotIds: new Set(['bot-sales-head', 'bot-alex-old', 'bot-sam-1', 'bot-sam-2'])
    })

    expect(restored).toBe(1)
    expect(mocks.upsertPelagoDepartment).toHaveBeenCalledTimes(1)
    expect(mocks.upsertPelagoDepartment).toHaveBeenCalledWith(
      {
        deptId: 'dept-new-b',
        name: 'New Dept B',
        headBotId: 'bot-alex-new',
        promoteHeadToLead: false
      },
      { kind: 'local' }
    )
  })

  it('includes botsApplied, topicsApplied, pipelinesApplied, and routeGroupsApplied in formatSnapshotImportedToast', () => {
    const msg = formatSnapshotImportedToast(mockT as never, {
      departmentsApplied: 2,
      rulesApplied: 1,
      factsAdded: 4,
      providersApplied: 1,
      providersSkippedLegacy: 0,
      botsApplied: 3,
      topicsApplied: 2,
      pipelinesApplied: 1,
      routeGroupsApplied: 2,
      routeGroupsSkippedLegacy: 0
    })
    expect(msg).toContain('2 departments')
    expect(msg).toContain('3 employees')
    expect(msg).toContain('2 topics')
    expect(msg).toContain('1 pipelines')
    expect(msg).toContain('2 route groups')
  })

  it('R2-13: detects origin-bound keyed provider conflicts in replace preview and skips or resets cleanly without mid-import crashes', async () => {
    const liveOpenAiProvider = {
      id: 'openai',
      label: 'OpenAI Official',
      presetId: 'openai',
      protocol: 'openai-chat',
      baseUrl: 'https://api.openai.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      keys: [
        {
          keyId: 'k1',
          label: 'Primary',
          maskedTail: '…9999',
          enabled: true,
          order: 0,
          addedAt: 1
        }
      ],
      models: [{ id: 'gpt-4o-mini', enabled: true }],
      failover: { cooldownMs: 60_000, maxAttempts: 2 },
      createdAt: 1,
      updatedAt: 1
    }
    const incoming: PelagoCompanySnapshot = {
      schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
      exportedAt: 1000,
      modelFabricProviders: [
        {
          id: 'openai',
          label: 'OpenAI Corporate Relay',
          presetId: 'openai',
          protocol: 'openai-chat',
          baseUrl: 'https://relay.example.com/v1',
          authHeaderMode: 'bearer',
          enabled: true,
          requiresApiKey: true,
          models: [{ id: 'gpt-4o-mini', enabled: true }],
          failover: { cooldownMs: 60_000, maxAttempts: 2 }
        },
        {
          id: 'new-provider',
          label: 'Fresh Provider',
          presetId: 'custom',
          protocol: 'openai-chat',
          baseUrl: 'https://fresh.example.com/v1',
          authHeaderMode: 'bearer',
          enabled: true,
          requiresApiKey: true,
          models: [{ id: 'fresh-1', enabled: true }],
          failover: { cooldownMs: 60_000, maxAttempts: 2 }
        }
      ]
    }

    mocks.fetchPelagoOrgState.mockResolvedValue(makeDefaultOrgState())
    mocks.listLiveHostBotsForSnapshot.mockResolvedValue([])
    mocks.listModelFabricProviders.mockResolvedValue({
      providers: [liveOpenAiProvider],
      routeGroups: []
    })
    mocks.importSnapshotDepartments.mockResolvedValue({
      departmentsApplied: 0,
      snapshotIdToLiveId: new Map()
    })
    mocks.importSnapshotTopicsAndBots.mockResolvedValue({
      topicsApplied: 0,
      botsApplied: 0,
      botIdMap: new Map()
    })

    // Preview detects origin-bound conflict in replace mode (and NOT in merge mode).
    const mergePreview = await previewPelagoSnapshotImport(incoming, { kind: 'local' }, 'merge', false)
    expect(mergePreview.modelFabricOriginResetProviderIds).toEqual([])

    const replacePreview = await previewPelagoSnapshotImport(
      incoming,
      { kind: 'local' },
      'replace',
      false
    )
    expect(replacePreview.modelFabricOriginResetProviderIds).toEqual(['openai'])
    expect(replacePreview.modelFabricProvidersToAdd).toBe(1)
    expect(replacePreview.modelFabricProvidersToUpdate).toBe(0)

    // Without explicit consent, protected provider is skipped safely while the rest of import succeeds.
    const skippedSummary = await applyPelagoSnapshotImport({
      incoming,
      target: { kind: 'local' },
      mode: 'replace',
      includeShellRules: false,
      resetOriginBoundKeys: false
    })
    expect(skippedSummary.providersSkippedOriginProtected).toBe(1)
    expect(skippedSummary.providersSkippedOriginProtectedIds).toEqual(['openai'])
    expect(skippedSummary.providersApplied).toBe(1)
    expect(mocks.upsertModelFabricProvider).toHaveBeenCalledTimes(1)
    expect(mocks.upsertModelFabricProvider).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'new-provider' }),
      { kind: 'local' }
    )

    // With explicit consent, protected provider receives resetKeysOnOriginChange: true and succeeds.
    mocks.upsertModelFabricProvider.mockClear()
    const resetSummary = await applyPelagoSnapshotImport({
      incoming,
      target: { kind: 'local' },
      mode: 'replace',
      includeShellRules: false,
      resetOriginBoundKeys: true
    })
    expect(resetSummary.providersSkippedOriginProtected).toBe(0)
    expect(resetSummary.providersApplied).toBe(2)
    expect(mocks.upsertModelFabricProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'openai',
        baseUrl: 'https://relay.example.com/v1',
        resetKeysOnOriginChange: true
      }),
      { kind: 'local' }
    )
  })
})
