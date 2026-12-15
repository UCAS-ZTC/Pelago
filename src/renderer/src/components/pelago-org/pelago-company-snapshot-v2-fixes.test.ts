import { describe, expect, it } from 'vitest'
import {
  PELAGO_SNAPSHOT_SCHEMA_VERSION,
  computePelagoSnapshotDiff,
  countCrossHostPipelines,
  type PelagoCompanySnapshot
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import { DEFAULT_ZTC_SHARED_BOT_DEFAULTS } from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import {
  formatSnapshotExportToasts,
  pickDefaultsPatch,
  readDefinedDefaultKeys
} from './pelago-company-snapshot-patch'
import {
  remapSnapshotEventRule,
  remapSnapshotPipeline,
  type SnapshotIdRemapContext
} from './pelago-company-snapshot-remap'

const mockT = (_key: string, fallback: string, vars?: Record<string, string | number>) =>
  vars
    ? Object.entries(vars).reduce((acc, [k, v]) => acc.replaceAll(`{{${k}}}`, String(v)), fallback)
    : fallback

describe('Pelago Company Snapshot v2 fixes (merge defaults, remote preview, ID remapping, truncation)', () => {
  it('applies non-factory boolean sharedDefaults in merge mode on fresh hosts while preserving live customizations', () => {
    const freshLive = { ...DEFAULT_ZTC_SHARED_BOT_DEFAULTS }
    const definedFresh = readDefinedDefaultKeys(freshLive)
    for (const key of [
      'linkAllLocalProjects',
      'defaultGoogleEnabled',
      'defaultHostMcpEnabled',
      'defaultInheritSharedSoul',
      'defaultInheritSharedMemory',
      'defaultInheritSharedSkills',
      'injectTeamRoster'
    ]) {
      expect(definedFresh.has(key)).toBe(false)
    }

    const incoming = {
      linkAllLocalProjects: true,
      defaultGoogleEnabled: true, // matches factory default -> no-op
      injectTeamRoster: false // differs from factory default (true) -> should apply!
    }
    expect(pickDefaultsPatch(incoming, freshLive, 'merge')).toEqual({
      linkAllLocalProjects: true,
      injectTeamRoster: false
    })

    // Preview diff matches pickDefaultsPatch
    const snap: PelagoCompanySnapshot = {
      schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
      exportedAt: 1,
      sharedDefaults: incoming
    }
    const diffFresh = computePelagoSnapshotDiff(
      snap,
      {
        departmentIds: new Set(),
        departmentNamesLower: new Set(),
        ruleIds: new Set(),
        ruleNamesLower: new Set(),
        hasCustomSoul: false,
        hasMemoryFacts: false,
        hasCompanyPolicy: false,
        definedDefaultKeys: readDefinedDefaultKeys(freshLive)
      },
      'merge'
    )
    expect(diffFresh.willUpdateDefaults).toBe(true)

    // When live host already customized both keys, merge preserves live values
    const customizedLive = {
      ...DEFAULT_ZTC_SHARED_BOT_DEFAULTS,
      linkAllLocalProjects: true,
      injectTeamRoster: false
    }
    expect(pickDefaultsPatch(incoming, customizedLive, 'merge')).toEqual({})
  })

  it('accurately previews 0 A2A peers and skipped shell/write_file pipelines on remote hosts', () => {
    const snap: PelagoCompanySnapshot = {
      schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
      exportedAt: 1,
      a2aPeers: [
        {
          peerId: 'peer-1',
          name: 'Remote Analyst',
          cardUrl: 'https://peer.example.com/.well-known/agent.json',
          endpointUrl: 'https://peer.example.com/a2a',
          allowPrivateNetwork: true,
          authKind: 'none',
          enabled: true
        }
      ],
      pipelines: [
        {
          pipelineId: 'pipe-shell',
          name: 'Shell Deploy',
          ownerBotId: 'old-chief',
          rootNode: {
            id: 'root',
            kind: 'sequence',
            steps: [
              {
                id: 'g1',
                kind: 'gate_step',
                title: 'Test',
                gate: { kind: 'shell', command: 'echo ok' },
                onFail: 'fail'
              }
            ]
          }
        },
        {
          pipelineId: 'pipe-safe',
          name: 'Safe Brief',
          rootNode: {
            id: 'root',
            kind: 'sequence',
            steps: [
              {
                id: 's1',
                kind: 'agent_step',
                title: 'Summarize',
                botTarget: 'old-analyst',
                promptTemplate: 'Summarize'
              }
            ]
          }
        }
      ]
    }
    expect(countCrossHostPipelines(snap.pipelines)).toBe(2)

    // Even with includeShellRules=true, remote host MUST preview 0 A2A peers and skip shell/write_file pipelines!
    const remoteDiff = computePelagoSnapshotDiff(
      snap,
      {
        departmentIds: new Set(),
        departmentNamesLower: new Set(),
        ruleIds: new Set(),
        ruleNamesLower: new Set(),
        hasCustomSoul: false,
        hasMemoryFacts: false,
        hasCompanyPolicy: false,
        isRemoteHost: true
      },
      'merge',
      true
    )
    expect(remoteDiff.a2aPeersToAdd).toBe(0)
    expect(remoteDiff.a2aPeersPrivateNetworkCount).toBe(0)
    expect(remoteDiff.remoteSkippedA2aPeerCount).toBe(1)
    expect(remoteDiff.remoteSkippedPrivilegedPipelineCount).toBe(1)
    expect(remoteDiff.pipelinesToAdd).toBe(1)
    expect(remoteDiff.pipelinesToSkip).toBe(1)
    expect(remoteDiff.crossHostPipelineCount).toBe(2)
  })

  it('remaps botId / ownerBotId / deptId in eventRules and pipelines and counts unresolved cross-host refs', () => {
    const ctx: SnapshotIdRemapContext = {
      botIdMap: new Map([
        ['old-chief', 'live-chief'],
        ['old-eng', 'live-eng']
      ]),
      departmentIdMap: new Map([['old-dept-eng', 'live-dept-eng']]),
      liveBotIds: new Set(['live-chief', 'live-eng']),
      liveBotNamesLower: new Set(['chief', 'engineer']),
      liveDepartmentIds: new Set(['live-dept-eng'])
    }

    const remappedRule = remapSnapshotEventRule(
      {
        id: 'r-1',
        name: 'Remap test',
        eventTypes: ['worker.done'],
        routes: [
          {
            id: 'rt-1',
            name: 'Wake eng',
            action: { kind: 'wake_bot', botId: 'old-eng', promptTemplate: 'go' }
          },
          {
            id: 'rt-2',
            name: 'Wake dept',
            action: { kind: 'wake_bot', botId: 'dept:old-dept-eng', promptTemplate: 'go' }
          },
          {
            id: 'rt-3',
            name: 'Ghost card',
            action: {
              kind: 'upsert_card',
              cardId: 'c1',
              ownerBotId: 'ghost-bot',
              titleTemplate: 'T',
              markdownTemplate: 'M'
            }
          }
        ]
      },
      ctx
    )
    expect(remappedRule.rule.routes[0]?.action).toMatchObject({ botId: 'live-eng' })
    expect(remappedRule.rule.routes[1]?.action).toMatchObject({ botId: 'dept:live-dept-eng' })
    expect(remappedRule.unresolvedRefs).toBe(1)

    const remappedPipe = remapSnapshotPipeline(
      {
        pipelineId: 'p-1',
        name: 'Remap Pipe',
        ownerBotId: 'old-chief',
        rootNode: {
          id: 'root',
          kind: 'sequence',
          steps: [
            {
              id: 'loop-1',
              kind: 'loop',
              title: 'Loop',
              maxIterations: 2,
              onExhausted: 'escalate',
              escalateBotTarget: 'missing-escalate-bot',
              body: [
                {
                  id: 'step-1',
                  kind: 'agent_step',
                  title: 'Work',
                  botTarget: 'old-eng',
                  promptTemplate: 'do it',
                  sinks: [
                    {
                      kind: 'append_memory',
                      scope: 'department',
                      departmentId: 'old-dept-eng',
                      factTemplate: '{{output.text}}'
                    },
                    {
                      kind: 'append_memory',
                      scope: 'bot',
                      botId: 'old-chief',
                      factTemplate: '{{output.text}}'
                    }
                  ]
                }
              ]
            }
          ]
        }
      },
      ctx
    )
    expect(remappedPipe.pipeline.ownerBotId).toBe('live-chief')
    const loopNode = remappedPipe.pipeline.rootNode.steps[0]
    expect(
      loopNode?.kind === 'loop' && loopNode.body[0]?.kind === 'agent_step'
        ? loopNode.body[0].botTarget
        : null
    ).toBe('live-eng')
    expect(remappedPipe.unresolvedRefs).toBe(1)
  })

  it('surfaces explicit truncation warnings in formatSnapshotExportToasts', () => {
    const toasts = formatSnapshotExportToasts(mockT, false, 0, {
      truncatedBotsCount: 3,
      truncatedTopicsCount: 2,
      truncatedSkillsCount: 4
    })
    expect(toasts.warning).toContain('3 employee(s)')
    expect(toasts.warning).toContain('2 topic(s)')
    expect(toasts.warning).toContain('4 shared skill file(s)')
  })
})
