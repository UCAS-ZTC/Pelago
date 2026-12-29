import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../../shared/automations/automation-definition'
import { EVENT_ONLY_SCHEDULE } from '../../../shared/automation-event-triggers'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { ZtcEventRule } from '../../../shared/ztc-events/ztc-event-types'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import * as profilePaths from '../../orca-profiles/profile-storage-paths'
import * as botHome from '../bot-home'
import { PelagoOrgStore } from '../pelago-org/pelago-org-store'
import {
  DEFAULT_RESTART_CHECK_DELAY_MS,
  PelagoRestartCheckService,
  type PelagoRestartCheckDeps
} from './pelago-restart-check-service'
import { restartCheckDismissedFilePath } from './pelago-restart-check-dismissals'
import {
  disposePelagoRestartCheck,
  getCachedPelagoRestartCheckReport,
  getPelagoRestartCheckReport
} from './pelago-restart-check-host-api'

const tempDirs: string[] = []
function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-restart-check-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.useRealTimers()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeBot(id: string, name: string, extra: Partial<Bot> = {}): Bot {
  return {
    id,
    name,
    agent: 'pelago-direct',
    homeWorkspaceId: `ws-${id}`,
    chatSessionId: `chat-${id}`,
    members: [],
    github: null,
    createdAt: 1_000,
    ...extra
  } as Bot
}

function makeDept(deptId: string, name: string, extra: Partial<PelagoDepartmentRecord> = {}): PelagoDepartmentRecord {
  return {
    deptId,
    name,
    kind: 'department',
    kindLabel: null,
    parentDeptId: null,
    headBotId: null,
    linkedGroupId: null,
    autoSyncChannel: false,
    charter: null,
    accentToken: 'primary',
    sortOrder: 0,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...extra
  }
}

function makeAutomation(id: string, name: string, botId: string, scheduled: boolean, enabled = true): Automation {
  return {
    id,
    name,
    prompt: 'check status',
    precheck: null,
    agentId: 'claude',
    bot: { botId },
    projectId: '',
    executionTargetType: 'local',
    executionTargetId: 'local',
    schedulerOwner: 'local_host_service',
    workspaceMode: 'existing',
    workspaceId: null,
    baseBranch: null,
    reuseSession: false,
    timezone: 'UTC',
    rrule: scheduled ? 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0' : EVENT_ONLY_SCHEDULE.rrule,
    dtstart: scheduled ? 1_700_000_000_000 : EVENT_ONLY_SCHEDULE.dtstart,
    enabled,
    nextRunAt: 1_700_000_060_000,
    missedRunPolicy: 'run_once_within_grace',
    missedRunGraceMinutes: 60,
    createdAt: 1_000,
    updatedAt: 1_000
  } as Automation
}

function makePipeline(
  pipelineId: string,
  name: string,
  steps: PelagoPipelineDefinition['rootNode']['steps'],
  extra: Partial<PelagoPipelineDefinition> = {}
): PelagoPipelineDefinition {
  return {
    pipelineId,
    name,
    description: null,
    version: 1,
    enabled: true,
    rootNode: { id: 'root', kind: 'sequence', steps },
    defaultState: {},
    maxTotalCostUsd: null,
    maxDurationMs: null,
    maxConcurrentRuns: 2,
    cooldownMs: 0,
    ownerBotId: null,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...extra
  }
}

function makePipelineRun(
  runId: string,
  pipelineId: string,
  status: PelagoPipelineRun['status'],
  extra: Partial<PelagoPipelineRun> = {}
): PelagoPipelineRun {
  return {
    runId,
    pipelineId,
    pipelineVersion: 1,
    pipelineName: `Pipeline ${pipelineId}`,
    status,
    pausedReason: null,
    pauseRequested: false,
    triggerKind: 'owner',
    provenance: 'owner',
    actsForOwner: true,
    initiatedByBotId: null,
    correlationId: `corr-${runId}`,
    parentRunId: null,
    pipelineDepth: 0,
    dryRunSinks: false,
    modelOverrides: [],
    worktreeId: null,
    input: {},
    state: {},
    cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 0 },
    artifactIds: [],
    output: null,
    errorMessage: null,
    totalCostUsd: 0,
    startedAt: 1_000,
    updatedAt: 2_000,
    settledAt: null,
    createdAt: 1_000,
    ...extra
  }
}

function makeRule(id: string, name: string, routes: ZtcEventRule['routes'], enabled = true): ZtcEventRule {
  return {
    id,
    name,
    enabled,
    eventTypes: ['bot.custom'],
    matchMode: 'all',
    maxDepth: 6,
    cooldownMs: 30_000,
    routes,
    failureCount: 0,
    circuitBroken: false,
    createdAt: 1_000,
    updatedAt: 1_000
  }
}

function createDeps(dir: string, overrides: Partial<PelagoRestartCheckDeps> = {}): PelagoRestartCheckDeps {
  return {
    dismissedFilePath: () => restartCheckDismissedFilePath(dir),
    listBots: () => [],
    listDepartments: async () => [],
    listEventRules: async () => [],
    listAutomations: () => [],
    listPipelines: async () => [],
    listDelegations: async () => [],
    listPipelineRuns: async () => [],
    listPendingProposals: async () => [],
    getPipelineRun: async () => null,
    sessionExists: async () => true,
    isPipelineRunActive: () => false,
    hasPendingExecutionWaiter: () => false,
    closeNoEffectProposal: async () => null,
    recordAudit: async () => null,
    discoverDatabases: async () => [],
    checkDatabase: async (entry) => ({
      path: entry.path,
      name: entry.name,
      category: entry.category,
      bytes: 4096,
      elapsedMs: 1,
      timedOut: false,
      skippedReason: null,
      storedUserVersion: 1,
      knownSchemaVersion: 1,
      schemaNewer: false,
      integrityErrors: [],
      foreignKeyViolations: []
    }),
    notifyChanged: vi.fn(),
    logWarn: vi.fn(),
    now: () => 50_000,
    startupAt: 40_000,
    ...overrides
  }
}

describe('PelagoRestartCheckService — broken references (each kind: broken reports, healthy stays silent)', () => {
  it('detects broken event rules, automations, scheduled tasks, workflow steps, department heads, and reporting lines', async () => {
    const dir = makeDir()
    const liveBot = makeBot('bot-1', 'Alice', {
      org: { role: 'member', managerBotId: 'ghost-mgr', departmentId: 'ghost-dept' }
    })
    const liveDept = makeDept('dept-1', 'Engineering', {
      headBotId: 'ghost-head',
      parentDeptId: 'ghost-parent'
    })
    const rule = makeRule('rule-1', 'Broken Triage', [
      { id: 'r1', name: 'wake', action: { kind: 'wake_bot', botId: 'ghost-bot', promptTemplate: 'hi' } },
      { id: 'r2', name: 'dept', action: { kind: 'wake_bot', botId: 'dept:no-such-dept', promptTemplate: 'hi' } },
      { id: 'r3', name: 'pipe', action: { kind: 'run_pipeline', pipelineId: 'ghost-pipe' } },
      { id: 'r4', name: 'auto', action: { kind: 'run_automation', automationId: 'ghost-auto' } }
    ])
    const autoEvent = makeAutomation('auto-1', 'PR Auto', 'ghost-bot', false)
    const autoSched = makeAutomation('sched-1', 'Daily Report', 'ghost-bot', true)
    const pipe = makePipeline(
      'pipe-1',
      'Release Flow',
      [
        { id: 's1', kind: 'agent_step', title: 'Draft', botTarget: 'ghost-worker', promptTemplate: 'go' },
        { id: 's2', kind: 'agent_step', title: 'Review', botTarget: 'dept:missing-dept', promptTemplate: 'go' },
        { id: 's3', kind: 'subpipeline', title: 'Sub', pipelineId: 'missing-sub' }
      ],
      { ownerBotId: 'ghost-owner' }
    )

    const svc = new PelagoRestartCheckService(
      createDeps(dir, {
        listBots: () => [liveBot],
        listDepartments: async () => [liveDept],
        listEventRules: async () => [rule],
        listAutomations: () => [autoEvent, autoSched],
        listPipelines: async () => [pipe]
      })
    )

    const report = await svc.runCheck()
    expect(report.status).toBe('issues')
    const kinds = report.findings.map((f) => f.kind)
    expect(kinds).toContain('event_rule_missing_employee')
    expect(kinds).toContain('event_rule_missing_department')
    expect(kinds).toContain('event_rule_missing_workflow')
    expect(kinds).toContain('event_rule_missing_automation')
    expect(kinds).toContain('automation_missing_employee')
    expect(kinds).toContain('scheduled_task_missing_employee')
    expect(kinds).toContain('workflow_step_missing_employee')
    expect(kinds).toContain('workflow_step_missing_department')
    expect(kinds).toContain('workflow_step_missing_workflow')
    expect(kinds).toContain('workflow_owner_missing_employee')
    expect(kinds).toContain('department_missing_head')
    expect(kinds).toContain('department_missing_parent')
    expect(kinds).toContain('reporting_missing_manager')
    expect(kinds).toContain('reporting_missing_department')
    expect(report.counts.brokenReferences).toBe(14)
  })

  it('reports zero findings when all references resolve cleanly (including dynamic $manager/$dept_head and disabled entries)', async () => {
    const dir = makeDir()
    const chief = makeBot('bot-chief', 'Chief', { org: { role: 'chief' } })
    const dev = makeBot('bot-dev', 'Dev', {
      org: { role: 'member', managerBotId: 'bot-chief', departmentId: 'dept-eng' }
    })
    const parentDept = makeDept('dept-hq', 'HQ', { headBotId: 'bot-chief' })
    const engDept = makeDept('dept-eng', 'Engineering', {
      headBotId: 'bot-chief',
      parentDeptId: 'dept-hq'
    })
    const auto = makeAutomation('auto-ok', 'Daily Digest', 'bot-dev', true)
    const disabledBrokenAuto = makeAutomation('auto-off', 'Old Task', 'deleted-bot', true, false)
    const subPipe = makePipeline('pipe-sub', 'Sub', [
      { id: 'sub1', kind: 'agent_step', title: 'Check', botTarget: 'bot-dev', promptTemplate: 'go' }
    ])
    const mainPipe = makePipeline(
      'pipe-main',
      'Main',
      [
        { id: 'm1', kind: 'agent_step', title: 'Lead', botTarget: '$chief', promptTemplate: 'go' },
        { id: 'm2', kind: 'agent_step', title: 'Dept', botTarget: 'dept:dept-eng', promptTemplate: 'go' },
        { id: 'm3', kind: 'subpipeline', title: 'Call Sub', pipelineId: 'pipe-sub' }
      ],
      { ownerBotId: 'bot-chief' }
    )
    const healthyRule = makeRule('rule-ok', 'Healthy', [
      { id: 'r1', name: 'mgr', action: { kind: 'wake_bot', botId: '$manager', promptTemplate: 'go' } },
      { id: 'r2', name: 'dh', action: { kind: 'wake_bot', botId: '$dept_head', promptTemplate: 'go' } },
      { id: 'r3', name: 'dept', action: { kind: 'wake_bot', botId: 'dept:Engineering', promptTemplate: 'go' } },
      { id: 'r4', name: 'pipe', action: { kind: 'run_pipeline', pipelineId: 'pipe-main' } },
      { id: 'r5', name: 'auto', action: { kind: 'run_automation', automationId: 'auto-ok' } }
    ])
    const disabledRule = makeRule(
      'rule-off',
      'Disabled Broken',
      [{ id: 'rx', name: 'x', action: { kind: 'wake_bot', botId: 'ghost', promptTemplate: 'go' } }],
      false
    )

    const svc = new PelagoRestartCheckService(
      createDeps(dir, {
        listBots: () => [chief, dev],
        listDepartments: async () => [parentDept, engDept],
        listEventRules: async () => [healthyRule, disabledRule],
        listAutomations: () => [auto, disabledBrokenAuto],
        listPipelines: async () => [subPipe, mainPipe]
      })
    )

    const report = await svc.runCheck()
    expect(report.status).toBe('clean')
    expect(report.findings).toEqual([])
  })
})

describe('PelagoRestartCheckService — stuck delegations, workflow runs & auto-closed approvals', () => {
  it('reports stuck delegations (missing session, deleted employee, paused employee) and ignores healthy/settled ones', async () => {
    const dir = makeDir()
    const store = PelagoOrgStore.open(join(dir, 'pelago-org.sqlite'))
    try {
      const alive = makeBot('bot-alive', 'Alice')
      const paused = makeBot('bot-paused', 'Bob', { paused: true })

      const dMissingSession = store.createDelegation({
        assigneeBotId: 'bot-alive',
        assigneeSessionId: 'sess-gone',
        title: 'Task missing session',
        body: 'work'
      }, 10_000)
      store.updateDelegation(dMissingSession.delegationId, { status: 'in_progress' }, 11_000)

      const dDeletedBot = store.createDelegation({
        assigneeBotId: 'bot-deleted',
        assigneeSessionId: 'sess-ok',
        title: 'Task deleted bot',
        body: 'work'
      }, 10_000)
      store.updateDelegation(dDeletedBot.delegationId, { status: 'in_progress' }, 11_000)

      const dPausedBot = store.createDelegation({
        assigneeBotId: 'bot-paused',
        assigneeSessionId: 'sess-ok',
        title: 'Task paused bot',
        body: 'work'
      }, 10_000)
      store.updateDelegation(dPausedBot.delegationId, { status: 'in_progress' }, 11_000)

      const dHealthy = store.createDelegation({
        assigneeBotId: 'bot-alive',
        assigneeSessionId: 'sess-ok',
        title: 'Healthy running task',
        body: 'work'
      }, 10_000)
      store.updateDelegation(dHealthy.delegationId, { status: 'in_progress' }, 11_000)

      const dStalledAlready = store.createDelegation({
        assigneeBotId: 'bot-deleted',
        assigneeSessionId: 'sess-gone',
        title: 'Already stalled task',
        body: 'work'
      }, 10_000)
      store.updateDelegation(dStalledAlready.delegationId, { status: 'stalled' }, 11_000)

      const svc = new PelagoRestartCheckService(
        createDeps(dir, {
          listBots: () => [alive, paused],
          listDelegations: async () => store.listDelegations({ activeOnly: true, limit: 200 }),
          sessionExists: async (sid) => sid === 'sess-ok'
        })
      )

      const report = await svc.runCheck()
      expect(report.findings.map((f) => [f.kind, f.subjectName])).toEqual([
        ['stuck_delegation_missing_employee', 'Task deleted bot'],
        ['stuck_delegation_missing_session', 'Task missing session'],
        ['stuck_delegation_paused_employee', 'Task paused bot']
      ])
    } finally {
      store.dispose()
    }
  })

  it('reports stuck workflow runs not actively driven, while ignoring actively running and already-recovered paused runs', async () => {
    const dir = makeDir()
    const stuckRun = makePipelineRun('run-stuck', 'pipe-1', 'working')
    const liveRun = makePipelineRun('run-live', 'pipe-1', 'working')
    const recoveredPausedRun = makePipelineRun('run-paused', 'pipe-1', 'input-required', {
      pausedReason: 'interrupted'
    })
    const completedRun = makePipelineRun('run-done', 'pipe-1', 'completed')

    const svc = new PelagoRestartCheckService(
      createDeps(dir, {
        listPipelineRuns: async () => [stuckRun, liveRun, recoveredPausedRun, completedRun],
        isPipelineRunActive: (runId) => runId === 'run-live'
      })
    )

    const report = await svc.runCheck()
    expect(report.findings).toHaveLength(1)
    expect(report.findings[0]).toMatchObject({
      kind: 'stuck_workflow_run',
      actionTarget: { kind: 'workflow', pipelineId: 'pipe-1', runId: 'run-stuck' }
    })
  })

  it('auto-closes no-effect approvals with audit records while preserving company_tool.save, active pipeline gates, and declarative proposals', async () => {
    const dir = makeDir()
    const store = PelagoOrgStore.open(join(dir, 'pelago-org.sqlite'))
    try {
      const deadExec = store.createProposal({
        actorBotId: 'bot-1',
        actorBotName: 'Alice',
        action: 'exec.shell',
        targetId: 'rm -rf tmp',
        summary: 'Run shell command',
        payloadJson: JSON.stringify({ kind: 'exec_approval', command: 'echo hi' })
      })
      const deadGate = store.createProposal({
        actorBotId: 'bot-1',
        actorBotName: 'Alice',
        action: 'pipeline.gate_approval',
        targetId: 'run-finished',
        summary: 'Approve finished workflow gate',
        payloadJson: JSON.stringify({ runId: 'run-finished', expectedStepExecId: 'step-1' })
      })
      const liveGate = store.createProposal({
        actorBotId: 'bot-1',
        actorBotName: 'Alice',
        action: 'pipeline.gate_approval',
        targetId: 'run-waiting',
        summary: 'Approve waiting workflow gate',
        payloadJson: JSON.stringify({ runId: 'run-waiting', expectedStepExecId: 'step-wait' })
      })
      const companyTool = store.createProposal({
        actorBotId: 'bot-1',
        actorBotName: 'Alice',
        action: 'company_tool.save',
        targetId: 'tool-1',
        summary: 'Add build tool for the company',
        payloadJson: JSON.stringify({ draft: { kind: 'web_service', name: 'Docs' } })
      })
      const sharedSoul = store.createProposal({
        actorBotId: 'bot-1',
        actorBotName: 'Alice',
        action: 'shared_soul.set',
        targetId: 'global',
        summary: 'Update shared instructions',
        payloadJson: JSON.stringify({ text: '# Rules' })
      })

      const waitingRun = makePipelineRun('run-waiting', 'pipe-1', 'input-required', {
        pausedReason: 'human_approval',
        cursor: {
          completedNodeIds: [],
          loopIterations: {},
          totalStepExecutions: 1,
          pendingGateStepExecId: 'step-wait',
          pendingApprovalProposalId: liveGate.proposalId
        }
      })
      const finishedRun = makePipelineRun('run-finished', 'pipe-1', 'completed')

      const svc = new PelagoRestartCheckService(
        createDeps(dir, {
          listPendingProposals: async () => store.listProposals('pending', 200),
          getPipelineRun: async (id) =>
            id === 'run-waiting' ? waitingRun : id === 'run-finished' ? finishedRun : null,
          hasPendingExecutionWaiter: () => false,
          closeNoEffectProposal: async (id, reason) => store.decideProposal(id, 'rejected', reason),
          recordAudit: async (input) => store.appendAudit(input)
        })
      )

      const report = await svc.runCheck()
      // Auto-closed items are cleaned up safely and do NOT clutter active user findings.
      expect(report.status).toBe('clean')
      expect(report.findings).toEqual([])
      expect(report.autoActions).toHaveLength(2)
      expect(report.autoActions.map((a) => a.targetId).sort()).toEqual(
        [deadExec.proposalId, deadGate.proposalId].sort()
      )

      // Dead proposals are closed with clear reasons, and every closure has a governance audit entry.
      expect(store.getProposal(deadExec.proposalId)?.status).toBe('rejected')
      expect(store.getProposal(deadGate.proposalId)?.status).toBe('rejected')
      const audits = store.listAudits(20)
      expect(audits).toHaveLength(2)
      expect(audits.every((a) => a.summary.includes('Restart check auto-closed') && Boolean(a.reason))).toBe(true)

      // Still-valid approvals after restart remain untouched as pending.
      expect(store.getProposal(companyTool.proposalId)?.status).toBe('pending')
      expect(store.getProposal(liveGate.proposalId)?.status).toBe('pending')
      expect(store.getProposal(sharedSoul.proposalId)?.status).toBe('pending')
    } finally {
      store.dispose()
    }
  })
})

describe('PelagoRestartCheckService — database issues, timeout handling, dismissals & Chief host API', () => {
  it('reports DB integrity/FK/newer-schema findings while logging and skipping timed-out DBs without error', async () => {
    const dir = makeDir()
    const logWarn = vi.fn()
    const svc = new PelagoRestartCheckService(
      createDeps(dir, {
        logWarn,
        discoverDatabases: async () => [
          { path: '/tmp/a.sqlite', name: 'pelago-org.sqlite', category: 'company-org' },
          { path: '/tmp/b.sqlite', name: 'bot-pipelines.sqlite', category: 'pipelines' },
          { path: '/tmp/c.sqlite', name: 'bot-cards.sqlite', category: 'cards' },
          { path: '/tmp/d.sqlite', name: 'agent-session-domain.db', category: 'session-journal' }
        ],
        checkDatabase: async (entry) => {
          if (entry.name === 'pelago-org.sqlite') {
            return {
              path: entry.path, name: entry.name, category: entry.category, bytes: 1024, elapsedMs: 5,
              timedOut: false, skippedReason: null, storedUserVersion: 9, knownSchemaVersion: 3,
              schemaNewer: true, integrityErrors: [], foreignKeyViolations: []
            }
          }
          if (entry.name === 'bot-pipelines.sqlite') {
            return {
              path: entry.path, name: entry.name, category: entry.category, bytes: 1024, elapsedMs: 5,
              timedOut: false, skippedReason: null, storedUserVersion: 1, knownSchemaVersion: 1,
              schemaNewer: false, integrityErrors: ['page 4 is malformed'], foreignKeyViolations: []
            }
          }
          if (entry.name === 'bot-cards.sqlite') {
            return {
              path: entry.path, name: entry.name, category: entry.category, bytes: 1024, elapsedMs: 5,
              timedOut: false, skippedReason: null, storedUserVersion: 1, knownSchemaVersion: 1,
              schemaNewer: false, integrityErrors: [], foreignKeyViolations: ['cards#1->owners']
            }
          }
          return {
            path: entry.path, name: entry.name, category: entry.category, bytes: 99_000_000, elapsedMs: 2501,
            timedOut: true, skippedReason: 'timeout', storedUserVersion: 2, knownSchemaVersion: 2,
            schemaNewer: false, integrityErrors: [], foreignKeyViolations: []
          }
        }
      })
    )

    const report = await svc.runCheck()
    expect(report.findings.map((f) => f.kind).sort()).toEqual([
      'db_foreign_key_failed',
      'db_integrity_failed',
      'db_schema_newer'
    ])
    expect(report.skippedDatabases).toEqual([
      { name: 'agent-session-domain.db', dbArea: 'session-journal', reason: 'timeout', elapsedMs: 2501 }
    ])
    expect(logWarn).toHaveBeenCalledTimes(1)
  })

  it('suppresses dismissed ("Got it") finding across restarts, re-alerts if situation changes, and auto-clears when fixed', async () => {
    const dir = makeDir()
    let missingBotId = 'ghost-1'
    let bots: Bot[] = []

    const makeSvc = () =>
      new PelagoRestartCheckService(
        createDeps(dir, {
          listBots: () => bots,
          listEventRules: async () => [
            makeRule('rule-1', 'Triage', [
              { id: 'r1', name: 'wake', action: { kind: 'wake_bot', botId: missingBotId, promptTemplate: 'hi' } }
            ])
          ]
        })
      )

    // 1. First restart detects the issue.
    const svc1 = makeSvc()
    const r1 = await svc1.runCheck()
    expect(r1.findings).toHaveLength(1)
    const finding = r1.findings[0]!

    // 2. Owner marks it "Got it".
    const afterDismiss = await svc1.dismissFinding(finding.id, finding.fingerprint)
    expect(afterDismiss.status).toBe('clean')
    expect(afterDismiss.findings).toEqual([])
    expect(afterDismiss.counts.dismissed).toBe(1)

    // 3. Second restart with the exact same problem -> still suppressed!
    const svc2 = makeSvc()
    const r2 = await svc2.runCheck()
    expect(r2.status).toBe('clean')
    expect(r2.findings).toEqual([])
    expect(r2.counts.dismissed).toBe(1)

    // 4. Situation changes (rule now points to a different missing employee) -> alerts again!
    missingBotId = 'ghost-2'
    const svc3 = makeSvc()
    const r3 = await svc3.runCheck()
    expect(r3.status).toBe('issues')
    expect(r3.findings).toHaveLength(1)
    expect(r3.findings[0]!.fingerprint).not.toBe(finding.fingerprint)

    // 5. Problem is fixed -> disappears automatically!
    bots = [makeBot('ghost-2', 'Restored')]
    const svc4 = makeSvc()
    const r4 = await svc4.runCheck()
    expect(r4.status).toBe('clean')
    expect(r4.findings).toEqual([])
    expect(r4.allFindings).toEqual([])
  })

  it('delays startup check by ~15 seconds and runs strictly once per startup', async () => {
    vi.useFakeTimers()
    const dir = makeDir()
    const listDepartments = vi.fn(async () => [])
    const svc = new PelagoRestartCheckService(createDeps(dir, { listDepartments }))

    svc.scheduleAfterWindowReady()
    svc.scheduleAfterWindowReady()
    expect(listDepartments).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(DEFAULT_RESTART_CHECK_DELAY_MS - 1_000)
    expect(listDepartments).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1_000)
    expect(listDepartments).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(listDepartments).toHaveBeenCalledTimes(1)
    svc.dispose()
  })

  it('exposes the exact same report through getPelagoRestartCheckReport for Chief / Morning Checkup', async () => {
    const dir = makeDir()
    const userDataSpy = vi.spyOn(profilePaths, 'getProfileUserDataPath').mockReturnValue(dir)
    const botsRootSpy = vi.spyOn(botHome, 'botsRootFolder').mockReturnValue(join(dir, 'bots'))
    const fakeRuntime = {
      bots: { enabled: () => true, list: () => [makeBot('bot-1', 'Alice', { org: { managerBotId: 'ghost-mgr' } })] },
      listAutomations: () => [],
      pelagoOrg: {
        listDepartments: async () => [],
        listDelegations: async () => [],
        listProposals: async () => [],
        decideProposal: async () => null,
        recordAudit: async () => null
      },
      ztcEvents: { engine: { listRules: async () => [] } },
      pelagoPipelines: {
        listDefinitions: async () => [],
        listRuns: async () => [],
        getRun: async () => null,
        engine: { hasActiveRun: () => false }
      },
      pelagoStorage: {
        healthCheck: async (entry: { path: string; name: string; category: 'other' }) => ({
          path: entry.path, name: entry.name, category: entry.category, bytes: 0, elapsedMs: 0,
          timedOut: false, skippedReason: null, storedUserVersion: null, knownSchemaVersion: null,
          schemaNewer: false, integrityErrors: [], foreignKeyViolations: []
        })
      },
      notifyBotsChanged: vi.fn()
    } as unknown as OrcaRuntimeService

    // Also verify a clean runtime returns clean status identically.
    const cleanRuntime = {
      ...fakeRuntime,
      bots: { enabled: () => true, list: () => [makeBot('bot-1', 'Alice')] }
    } as unknown as OrcaRuntimeService

    try {
      const report = await getPelagoRestartCheckReport(fakeRuntime)
      expect(report.status).toBe('issues')
      expect(report.findings.some((f) => f.kind === 'reporting_missing_manager')).toBe(true)
      // Cached snapshot served to the Home inbox matches the Chief's report identically.
      expect(getCachedPelagoRestartCheckReport(fakeRuntime)).toEqual(report)

      const cleanReport = await getPelagoRestartCheckReport(cleanRuntime)
      expect(cleanReport.status).toBe('clean')
      expect(cleanReport.findings).toEqual([])
    } finally {
      disposePelagoRestartCheck(fakeRuntime)
      disposePelagoRestartCheck(cleanRuntime)
      userDataSpy.mockRestore()
      botsRootSpy.mockRestore()
    }
  })
})
