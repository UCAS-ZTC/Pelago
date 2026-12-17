// Regression tests for v0.1.19 Event Rules -> run_pipeline authority, webhook payload spreading, and dead preset cleanup.
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  ZtcEventEnvelope,
  ZtcEventRoute,
  ZtcEventRule
} from '../../../shared/ztc-events/ztc-event-types'
import { botsRootFolder } from '../bot-home'
import { resolvePipelineShellCwdRoots } from '../pelago-pipelines/pelago-pipeline-host-wiring'
import { resolveEventCommandCwd } from './ztc-event-command-runner'
import { executeZtcEventRoute } from './ztc-event-route-runner'
import { ZtcEventsHost } from './ztc-event-runtime-wiring'
import { inProcessZtcEvents } from './ztc-events-ops'
import { ZtcEventsStore } from './ztc-events-store'
import { ZTC_EVENT_RULE_METHODS } from '../../runtime/rpc/methods/ztc-events-rule-methods'
import { attachBotCliAuthToContext } from '../../runtime/rpc/server/bot-cli-auth-tokens'
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'

const stores: ZtcEventsStore[] = []
const tempDirs: string[] = []
afterEach(async () => {
  while (stores.length > 0) {
    stores.pop()?.dispose()
  }
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => undefined)
  }
})

function makeWebhookEvent(result: Record<string, unknown>): ZtcEventEnvelope {
  return {
    eventId: 'ev_wh_1',
    type: 'local.webhook',
    source: 'local.webhook',
    occurredAt: Date.now(),
    correlationId: 'corr_wh_1',
    rootKey: 'root_wh_1',
    depth: 0,
    subject: 'nightly-brief',
    payload: { topic: 'nightly-brief' },
    result
  }
}

describe('v0.1.19 Event Rules -> run_pipeline & Preset Fixes', () => {
  it('spreads top-level safe event.result keys into run_pipeline input when inputTemplate is omitted and passes ruleId', async () => {
    const captured: { pipelineId: string; input: Record<string, unknown>; ruleId?: string }[] = []
    const route: ZtcEventRoute = {
      id: 'route_pipe_1',
      name: 'Run Brief',
      action: { kind: 'run_pipeline', pipelineId: 'pipe-brief', worktreeId: 'wt-1' }
    }
    const rule: ZtcEventRule = {
      id: 'rule_webhook_brief',
      name: 'Webhook -> Brief',
      enabled: true,
      eventTypes: ['local.webhook'],
      matchMode: 'all',
      routes: [route],
      cooldownMs: 0,
      maxDepth: 3,
      failureCount: 0,
      circuitBroken: false,
      createdAt: 1,
      updatedAt: 1
    }
    const unsafeResult = JSON.parse(
      '{"topic":"Q4 Forecast","region":"APAC","__proto__":{"polluted":true}}'
    ) as Record<string, unknown>
    const res = await executeZtcEventRoute(
      {
        botCards: { upsert: async () => ({}) as never, patchPoint: async () => ({}) as never },
        resolveBotId: (id) => id,
        wakeBot: async () => 'ok',
        runAutomation: async () => 'ok',
        runCommand: async () => ({ exitCode: 0, stdout: '', stderr: '', timedOut: false }),
        emitChained: async () => undefined,
        runPipeline: async (args) => {
          captured.push({ pipelineId: args.pipelineId, input: args.input, ruleId: args.ruleId })
          return 'Started'
        }
      },
      rule,
      route,
      makeWebhookEvent(unsafeResult)
    )

    expect(res.status).toBe('ok')
    expect(captured).toHaveLength(1)
    expect(captured[0]?.ruleId).toBe('rule_webhook_brief')
    expect(captured[0]?.input.topic).toBe('Q4 Forecast')
    expect(captured[0]?.input.region).toBe('APAC')
    expect(Object.hasOwn(captured[0]!.input, '__proto__')).toBe(false)
  })

  it('honors owner authorization for stored Event Rules calling run_pipeline while keeping triggerKind=event', async () => {
    const startRun = vi.fn(async (req: Record<string, unknown>) => ({ runId: 'prun_event_1', ...req }))
    const rawStore = ZtcEventsStore.open(':memory:')
    stores.push(rawStore)
    const remoteStore = inProcessZtcEvents(() => rawStore)
    await remoteStore.upsertRule({
      id: 'rule_owner_saved',
      name: 'Local Webhook Pipeline',
      enabled: true,
      eventTypes: ['local.webhook'],
      matchMode: 'all',
      routes: [
        {
          id: 'r1',
          name: 'Trigger Audit',
          action: { kind: 'run_pipeline', pipelineId: 'pipe-audit' }
        }
      ],
      cooldownMs: 0,
      maxDepth: 3
    })

    const host = new ZtcEventsHost({
      db: { events: () => remoteStore },
      botCards: { setActionEventListener: () => undefined } as never,
      runtime: () =>
        ({
          bots: { list: () => [] },
          pelagoOrg: { listDepartmentsCached: () => [] },
          pelagoPipelines: { engine: { startRun } }
        }) as never,
      notify: () => undefined
    })

    await host.engine.emit({
      type: 'local.webhook',
      source: 'local.webhook',
      subject: 'finance-alert',
      payload: {},
      result: { topic: 'Q4 Audit' }
    })

    expect(startRun).toHaveBeenCalledTimes(1)
    expect(startRun).toHaveBeenCalledWith(
      expect.objectContaining({
        pipelineId: 'pipe-audit',
        triggerKind: 'event',
        provenance: 'owner',
        actsForOwner: true,
        input: expect.objectContaining({ topic: 'Q4 Audit' })
      })
    )
    await host.dispose()
  })

  it('transitively inspects subpipelines for shell, write_file, remote_agent, and unresolved children in events.rules.upsert', async () => {
    const upsertMethod = ZTC_EVENT_RULE_METHODS.find((m) => m.name === 'events.rules.upsert')!
    const chiefBot = {
      id: 'chief-1',
      name: 'Chief',
      hostId: 'local',
      folder: 'chief-1',
      folderWorkspaceId: 'fw-chief-1',
      agent: 'pelago-direct',
      chatSessionId: 'sess-chief-1',
      paused: false,
      members: [],
      org: {
        role: 'chief',
        managerBotId: null,
        authority: { manageEventRules: true, requiresOwnerApprovalForShellRules: true }
      }
    }

    const makeDef = (
      pipelineId: string,
      rootNode: PelagoPipelineDefinition['rootNode']
    ): PelagoPipelineDefinition => ({
      pipelineId,
      name: pipelineId,
      description: '',
      version: 1,
      enabled: true,
      rootNode,
      defaultState: {},
      maxTotalCostUsd: null,
      maxDurationMs: null,
      maxConcurrentRuns: 1,
      cooldownMs: 0,
      ownerBotId: null,
      createdAt: 1,
      updatedAt: 1
    })

    const defs: PelagoPipelineDefinition[] = [
      makeDef('pipe-wrapper-shell', {
        id: 'root-ws',
        kind: 'sequence',
        steps: [
          { id: 's1', kind: 'subpipeline', title: 'Child Shell', pipelineId: 'pipe-child-shell' }
        ]
      }),
      makeDef('pipe-child-shell', {
        id: 'root-cs',
        kind: 'sequence',
        steps: [
          {
            id: 'g1',
            kind: 'gate_step',
            title: 'Shell Gate',
            gate: { kind: 'shell', command: 'echo hi' },
            onFail: 'fail'
          }
        ]
      }),
      makeDef('pipe-wrapper-write', {
        id: 'root-ww',
        kind: 'sequence',
        steps: [
          { id: 's1', kind: 'subpipeline', title: 'Child Write', pipelineId: 'pipe-child-write' }
        ]
      }),
      makeDef('pipe-child-write', {
        id: 'root-cw',
        kind: 'sequence',
        steps: [
          {
            id: 'a1',
            kind: 'agent_step',
            title: 'Write Step',
            botTarget: 'chief-1',
            promptTemplate: 'go',
            sinks: [{ kind: 'write_file', pathTemplate: 'out.md', contentTemplate: '{{prev.text}}' }]
          }
        ]
      }),
      makeDef('pipe-wrapper-remote', {
        id: 'root-wr',
        kind: 'sequence',
        steps: [
          { id: 's1', kind: 'subpipeline', title: 'Child Remote', pipelineId: 'pipe-child-remote' }
        ]
      }),
      makeDef('pipe-child-remote', {
        id: 'root-cr',
        kind: 'sequence',
        steps: [
          {
            id: 'r1',
            kind: 'remote_agent_step',
            title: 'Remote Step',
            peerId: 'ep-1',
            promptTemplate: 'hi'
          }
        ]
      }),
      makeDef('pipe-unresolved', {
        id: 'root-ur',
        kind: 'sequence',
        steps: [
          { id: 's1', kind: 'subpipeline', title: 'Missing Child', pipelineId: 'pipe-does-not-exist' }
        ]
      })
    ]

    const createProposal = vi.fn(async (input: Record<string, unknown>) => ({
      proposalId: 'P-ev-1',
      ...input
    }))
    const upsertRule = vi.fn(async (r: Record<string, unknown>) => ({ id: 'rule-1', ...r }))
    const runtime = {
      bots: { enabled: () => true, list: () => [chiefBot] },
      lookAround: { botOfLook: () => null },
      getSessionTabBySessionId: () => undefined,
      getSession: () => undefined,
      ztcEvents: {
        engine: {
          listRules: async () => [],
          upsertRule
        }
      },
      pelagoPipelines: {
        listDefinitions: async () => defs
      },
      pelagoOrg: {
        listDepartments: async () => [],
        findActiveDelegationForSession: async () => null,
        createProposal,
        recordAudit: vi.fn(async () => ({}))
      }
    }

    // Even a bot with `manageEventRules` is forced to propose (or denied if no verified owner turn)
    // whenever the target pipeline transitively reaches shell, write_file, remote_agent, or an unresolved child.
    for (const pipelineId of [
      'pipe-wrapper-shell',
      'pipe-wrapper-write',
      'pipe-wrapper-remote',
      'pipe-unresolved',
      'pipe-missing-root'
    ]) {
      const ctx = { runtime, caller: { kind: 'local-cli' as const } }
      attachBotCliAuthToContext(ctx, { kind: 'session', sessionId: 'sess-chief-1' })
      await expect(
        upsertMethod.handler(
          {
            name: `Rule for ${pipelineId}`,
            enabled: true,
            eventTypes: ['local.webhook'],
            routes: [
              {
                id: 'r1',
                name: 'Trigger',
                action: { kind: 'run_pipeline', pipelineId }
              }
            ]
          } as never,
          ctx as never
        )
      ).rejects.toThrow()
      expect(upsertRule).not.toHaveBeenCalled()
    }
  })

  it('excludes hidden bot home workspaces and botsRootFolder paths from event run_command and event-triggered pipeline CWD roots', async () => {
    const tmpRoot = await mkdtemp(join(tmpdir(), 'ztc-ev-cwd-'))
    tempDirs.push(tmpRoot)
    const userProject = join(tmpRoot, 'real-project')
    const botExternalLikeFolder = join(tmpRoot, 'bot-owned-folder')
    const botHomeUnderBotsRoot = join(botsRootFolder(), `ev-cwd-test-${Date.now()}`)
    await Promise.all([
      mkdir(userProject, { recursive: true }),
      mkdir(botExternalLikeFolder, { recursive: true }),
      mkdir(botHomeUnderBotsRoot, { recursive: true })
    ])
    tempDirs.push(botHomeUnderBotsRoot)

    const bot = {
      id: 'bot-hidden-1',
      folder: 'bot-hidden-1',
      folderWorkspaceId: 'fw-bot-hidden-1'
    }

    // 1. Only hidden bot homes exist (even if listVisibleFolderWorkspaces returns them) -> must reject!
    const onlyBotHomesRuntime = {
      bots: { list: () => [bot] },
      listVisibleFolderWorkspaces: () => [
        { id: 'fw-bot-hidden-1', folderPath: botExternalLikeFolder },
        { id: 'fw-under-bots-root', folderPath: botHomeUnderBotsRoot }
      ],
      listFolderWorkspaces: () => [
        { id: 'fw-bot-hidden-1', folderPath: botExternalLikeFolder },
        { id: 'fw-under-bots-root', folderPath: botHomeUnderBotsRoot }
      ],
      listManagedWorktrees: async () => ({ worktrees: [] })
    } as never

    await expect(resolveEventCommandCwd(onlyBotHomesRuntime)).rejects.toThrow(
      /requires a registered workspace/i
    )
    await expect(
      resolvePipelineShellCwdRoots(onlyBotHomesRuntime, 'folder:fw-bot-hidden-1', 'event')
    ).rejects.toThrow(/cannot access _shared or bot home/i)
    await expect(
      resolvePipelineShellCwdRoots(onlyBotHomesRuntime, 'folder:fw-under-bots-root', 'event')
    ).rejects.toThrow(/cannot access _shared or bot home/i)

    // 2. When listVisibleFolderWorkspaces omits hidden entries while listFolderWorkspaces keeps them,
    //    prefer listVisibleFolderWorkspaces and select only the real user workspace.
    const mixedRuntime = {
      bots: { list: () => [bot] },
      listVisibleFolderWorkspaces: () => [
        { id: 'fw-bot-hidden-1', folderPath: botExternalLikeFolder },
        { id: 'fw-user-proj', folderPath: userProject }
      ],
      listFolderWorkspaces: () => [
        { id: 'fw-bot-hidden-1', folderPath: botExternalLikeFolder },
        { id: 'fw-under-bots-root', folderPath: botHomeUnderBotsRoot },
        { id: 'fw-user-proj', folderPath: userProject }
      ],
      listManagedWorktrees: async () => ({ worktrees: [] })
    } as never

    const resolvedDefault = await resolveEventCommandCwd(mixedRuntime)
    expect(await realpath(resolvedDefault)).toBe(await realpath(userProject))

    const resolvedScoped = await resolvePipelineShellCwdRoots(
      mixedRuntime,
      'folder:fw-user-proj',
      'event'
    )
    expect(resolvedScoped.fallbackCwd).toBe(userProject)
    expect(resolvedScoped.allowedRoots).toEqual([userProject])
  })
})
