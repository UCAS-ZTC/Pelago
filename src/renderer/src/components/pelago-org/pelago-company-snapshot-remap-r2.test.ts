// Unit tests for R2 snapshot pipeline/rule remapping, child-before-parent ordering, countCrossHostRules, and governance diff alignment.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PELAGO_SNAPSHOT_SCHEMA_VERSION,
  computePelagoSnapshotDiff,
  countCrossHostRules,
  type PelagoCompanySnapshot
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import {
  remapSnapshotEventRule,
  remapSnapshotPipeline,
  sortSnapshotPipelinesChildrenFirst,
  type SnapshotIdRemapContext
} from './pelago-company-snapshot-remap'

const mocks = vi.hoisted(() => ({
  fetchLiveSnapshotState: vi.fn(),
  importSnapshotDepartments: vi.fn(),
  importSnapshotSharedSkills: vi.fn(),
  importSnapshotTopicsAndBots: vi.fn(),
  listLiveHostBotsForSnapshot: vi.fn(),
  importSnapshotPipelinesToHost: vi.fn(),
  listPelagoPipelines: vi.fn(),
  upsertZtcEventRule: vi.fn()
}))

vi.mock('./pelago-company-snapshot-live-state', () => ({
  fetchLiveSnapshotState: (...args: unknown[]) => mocks.fetchLiveSnapshotState(...args)
}))
vi.mock('./pelago-company-snapshot-departments', () => ({
  importSnapshotDepartments: (...args: unknown[]) => mocks.importSnapshotDepartments(...args)
}))
vi.mock('./pelago-company-snapshot-skills', () => ({
  importSnapshotSharedSkills: (...args: unknown[]) => mocks.importSnapshotSharedSkills(...args)
}))
vi.mock('./pelago-company-snapshot-bots-topics', () => ({
  importSnapshotTopicsAndBots: (...args: unknown[]) => mocks.importSnapshotTopicsAndBots(...args),
  listLiveHostBotsForSnapshot: (...args: unknown[]) => mocks.listLiveHostBotsForSnapshot(...args)
}))
vi.mock('./pelago-company-snapshot-pipelines', () => ({
  importSnapshotPipelinesToHost: (...args: unknown[]) => mocks.importSnapshotPipelinesToHost(...args)
}))
vi.mock('./pelago-company-snapshot-patch', () => ({
  applySharedMemoryImport: vi.fn().mockResolvedValue(0),
  importSnapshotModelFabricProviders: vi.fn().mockResolvedValue({ applied: 0, skippedLegacy: 0, appliedIds: [] }),
  importSnapshotModelFabricRouteGroups: vi.fn().mockResolvedValue({ applied: 0, skippedLegacy: 0, appliedIds: [] }),
  importSnapshotModelRegistry: vi.fn().mockResolvedValue(undefined),
  pickDefaultsPatch: vi.fn().mockReturnValue({}),
  readDefinedDefaultKeys: vi.fn().mockReturnValue(new Set()),
  isLegacySnapshotRpcError: () => false
}))
vi.mock('./pelago-company-snapshot-merge-helpers', () => ({
  buildSnapshotGovernancePatch: vi.fn().mockReturnValue({}),
  detectAutonomousGovernanceEscalation: vi.fn().mockReturnValue(null),
  isFactoryDefaultOrgTerminology: () => true,
  restoreSnapshotDepartmentHeads: vi.fn().mockResolvedValue(0)
}))
vi.mock('@/components/pelago-pipelines/pelago-pipelines-client', () => ({
  listPelagoPipelines: (...args: unknown[]) => mocks.listPelagoPipelines(...args)
}))
vi.mock('@/components/ztc-events/ztc-events-client', () => ({
  upsertZtcEventRule: (...args: unknown[]) => mocks.upsertZtcEventRule(...args)
}))

import { applyPelagoSnapshotImport } from './pelago-company-snapshot-import'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('Pelago Company Snapshot R2 pipeline remapping & diff alignment', () => {
  it('orders subpipelines children-before-parents and remaps subpipeline + run_pipeline IDs', () => {
    const parent = {
      pipelineId: 'old-parent',
      name: 'Parent Flow',
      rootNode: {
        id: 'root',
        kind: 'sequence' as const,
        steps: [
          { id: 'sub-1', kind: 'subpipeline' as const, title: 'Call Child', pipelineId: 'old-child' },
          { id: 'sub-missing', kind: 'subpipeline' as const, title: 'Missing', pipelineId: 'ghost-pipe' }
        ]
      }
    }
    const child = {
      pipelineId: 'old-child',
      name: 'Child Flow',
      rootNode: {
        id: 'root',
        kind: 'sequence' as const,
        steps: [
          { id: 'sub-2', kind: 'subpipeline' as const, title: 'Grandchild', pipelineId: 'old-grand' }
        ]
      }
    }
    const grand = {
      pipelineId: 'old-grand',
      name: 'Grandchild Flow',
      rootNode: { id: 'root', kind: 'sequence' as const, steps: [] }
    }

    const ordered = sortSnapshotPipelinesChildrenFirst([parent, child, grand])
    expect(ordered.map((p) => p.pipelineId)).toEqual(['old-grand', 'old-child', 'old-parent'])

    const ctx: SnapshotIdRemapContext = {
      botIdMap: new Map(),
      departmentIdMap: new Map(),
      liveBotIds: new Set(),
      liveBotNamesLower: new Set(),
      liveDepartmentIds: new Set(),
      pipelineIdMap: new Map([['old-child', 'live-child']]),
      livePipelineIds: new Set(['live-child', 'old-parent'])
    }
    const remappedParent = remapSnapshotPipeline(parent, ctx)
    expect(remappedParent.pipeline.rootNode.steps[0]).toMatchObject({ pipelineId: 'live-child' })
    expect(remappedParent.unresolvedRefs).toBe(1)

    const remappedRule = remapSnapshotEventRule(
      {
        id: 'r1',
        name: 'Trigger Child',
        eventTypes: ['local.webhook'],
        routes: [
          { id: 'rt1', name: 'Run', action: { kind: 'run_pipeline', pipelineId: 'old-child' } },
          { id: 'rt2', name: 'Ghost', action: { kind: 'run_pipeline', pipelineId: 'ghost-pipe' } }
        ]
      },
      ctx
    )
    expect(remappedRule.rule.routes[0]?.action).toMatchObject({ pipelineId: 'live-child' })
    expect(remappedRule.unresolvedRefs).toBe(1)
  })

  it('counts run_pipeline rules in countCrossHostRules and aligns willUpdateGovernance in computePelagoSnapshotDiff', () => {
    expect(
      countCrossHostRules([
        {
          id: 'r-pipe',
          name: 'Pipe Rule',
          eventTypes: ['local.webhook'],
          routes: [{ id: 'rt1', name: 'Run', action: { kind: 'run_pipeline', pipelineId: 'p1' } }]
        }
      ])
    ).toBe(1)

    const baseLive = {
      departmentIds: new Set<string>(),
      departmentNamesLower: new Set<string>(),
      ruleIds: new Set<string>(),
      ruleNamesLower: new Set<string>(),
      hasCustomSoul: false,
      hasMemoryFacts: false,
      hasCompanyPolicy: false,
      hasCustomTerminology: true,
      liveGovernancePolicy: 'balanced' as const,
      liveDefaultDelegationTimeoutMinutes: 15,
      liveChiefGroupTriage: true
    }
    const mkSnap = (patch: Partial<PelagoCompanySnapshot>): PelagoCompanySnapshot => ({
      schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
      exportedAt: 1,
      ...patch
    })
    expect(computePelagoSnapshotDiff(mkSnap({ governancePolicy: 'approval' }), baseLive, 'merge').willUpdateGovernance).toBe(true)
    expect(computePelagoSnapshotDiff(mkSnap({ governancePolicy: 'autonomous' }), baseLive, 'merge').willUpdateGovernance).toBe(false)
    expect(computePelagoSnapshotDiff(mkSnap({ defaultDelegationTimeoutMinutes: 45 }), baseLive, 'merge').willUpdateGovernance).toBe(true)
    expect(computePelagoSnapshotDiff(mkSnap({ chiefGroupTriage: false }), baseLive, 'merge').willUpdateGovernance).toBe(true)
    expect(computePelagoSnapshotDiff(mkSnap({ governancePolicy: 'balanced', defaultDelegationTimeoutMinutes: 15, chiefGroupTriage: true }), baseLive, 'merge').willUpdateGovernance).toBe(false)
  })

  it('imports pipelines (children before parents) BEFORE eventRules and remaps run_pipeline onto live pipeline IDs', async () => {
    const callOrder: string[] = []
    mocks.fetchLiveSnapshotState.mockResolvedValue({
      orgState: {
        departments: [],
        governancePolicy: 'balanced',
        defaultDelegationTimeoutMinutes: 15,
        chiefGroupTriage: true,
        orgTerminology: { preset: 'pragmatic' }
      },
      sharedHub: { soul: '', memory: '', topics: [], defaults: {} },
      modelCatalog: null,
      rulesRes: { rules: [] },
      modelFabricRes: { providers: [], routeGroups: [] },
      pipelinesRes: {
        pipelines: [{ pipelineId: 'live-child-id', name: 'Child Pipe' }]
      },
      a2aRes: { peers: [] },
      liveBots: [],
      liveSharedSkills: []
    })
    mocks.importSnapshotDepartments.mockResolvedValue({
      departmentsApplied: 0,
      snapshotIdToLiveId: new Map()
    })
    mocks.importSnapshotSharedSkills.mockResolvedValue(0)
    mocks.importSnapshotTopicsAndBots.mockResolvedValue({
      topicsApplied: 0,
      botsApplied: 0,
      botIdMap: new Map()
    })
    mocks.listLiveHostBotsForSnapshot.mockResolvedValue([])
    mocks.importSnapshotPipelinesToHost.mockImplementation(async (args: { incoming: PelagoCompanySnapshot }) => {
      callOrder.push(`pipelines:${(args.incoming.pipelines ?? []).map((p) => p.pipelineId).join(',')}`)
      return { pipelinesApplied: 1, unresolvedPipelineRefs: 0 }
    })
    mocks.listPelagoPipelines.mockResolvedValue({
      pipelines: [
        { pipelineId: 'live-child-id', name: 'Child Pipe' },
        { pipelineId: 'live-parent-id', name: 'Parent Pipe' }
      ]
    })
    mocks.upsertZtcEventRule.mockImplementation(async (rule: { routes: { action: { pipelineId?: string } }[] }) => {
      callOrder.push(`rule:${rule.routes[0]?.action.pipelineId ?? ''}`)
      return rule
    })

    await applyPelagoSnapshotImport({
      incoming: {
        schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
        exportedAt: 1,
        pipelines: [
          {
            pipelineId: 'snap-parent-id',
            name: 'Parent Pipe',
            rootNode: {
              id: 'root',
              kind: 'sequence',
              steps: [{ id: 's1', kind: 'subpipeline', title: 'Sub', pipelineId: 'snap-child-id' }]
            }
          },
          {
            pipelineId: 'snap-child-id',
            name: 'Child Pipe',
            rootNode: { id: 'root', kind: 'sequence', steps: [] }
          }
        ],
        eventRules: [
          {
            id: 'r-parent',
            name: 'Run Parent',
            eventTypes: ['local.webhook'],
            routes: [{ id: 'rt1', name: 'Run', action: { kind: 'run_pipeline', pipelineId: 'snap-parent-id' } }]
          }
        ]
      },
      target: { kind: 'local' },
      mode: 'merge',
      includeShellRules: false
    })

    expect(callOrder).toEqual(['pipelines:snap-child-id,snap-parent-id', 'rule:live-parent-id'])
  })
})
