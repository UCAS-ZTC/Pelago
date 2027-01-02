// Pipeline discovery, governed execution, and status queries for Pelago Direct native collaboration tools.
import type { Bot } from '../../shared/bot-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { effectiveBotAuthority } from '../../shared/ztc-bots/pelago-org-authority'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { isPipelineAuthorizedForBot } from '../bots/pelago-pipelines/pelago-pipeline-bot-auth'
import { recordPipelineRunOriginSession } from '../bots/pelago-org/pelago-matter-request-grants'
import { mainSessionOf } from '../bots/pelago-model-routing/pelago-model-subrun-slots'
import { analyzePipelineSecurityScope } from '../bots/pelago-pipelines/pelago-pipeline-security-scope'
import { readZtcSharedDefaults } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { redactStepsForBotCaller } from '../runtime/rpc/methods/pelago-pipeline-run-redaction'

async function readFailClosedPolicy(): Promise<PelagoGovernancePolicy> {
  const defaults = await readZtcSharedDefaults().catch(() => null)
  return defaults?.governancePolicy ?? 'approval'
}

function isProtectedBotWorkspaceId(runtime: OrcaRuntimeService, worktreeId: string): boolean {
  const trimmed = worktreeId.trim()
  if (!trimmed) {
    return false
  }
  for (const bot of runtime.bots.list()) {
    if (
      bot.folderWorkspaceId === trimmed ||
      folderWorkspaceKey(bot.folderWorkspaceId) === trimmed
    ) {
      return true
    }
  }
  const fws = runtime.listFolderWorkspaces?.() ?? []
  const matched = fws.find((fw) => fw.id === trimmed || folderWorkspaceKey(fw.id) === trimmed)
  if (matched && (matched.isArchived || matched.orcadRetained)) {
    return true
  }
  return false
}

export async function listCollabPipelines(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  input: { enabledOnly?: boolean }
): Promise<Record<string, unknown>> {
  const [policy, allDefs, departments] = await Promise.all([
    readFailClosedPolicy(),
    runtime.pelagoPipelines.listDefinitions(false),
    runtime.pelagoOrg.listDepartments().catch(() => [])
  ])
  const auth = effectiveBotAuthority(callerBot, policy)
  const bots = runtime.bots.list()
  const filtered = allDefs
    .filter((d) => (input.enabledOnly !== false ? d.enabled : true))
    .filter((d) => {
      const scope = analyzePipelineSecurityScope(allDefs, d.rootNode, d.pipelineId)
      return isPipelineAuthorizedForBot({
        callerBot,
        def: d,
        scope,
        bots,
        departments,
        manageEventRules: auth.manageEventRules
      })
    })
  return {
    count: filtered.length,
    pipelines: filtered.slice(0, 30).map((d) => ({
      pipelineId: d.pipelineId,
      name: d.name,
      description: d.description,
      enabled: d.enabled,
      ...(auth.manageEventRules && d.defaultState ? { defaultStateKeys: Object.keys(d.defaultState) } : {})
    }))
  }
}

export async function runCollabPipeline(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: { pipelineId: string; input?: Record<string, unknown>; worktreeId?: string | null }
): Promise<Record<string, unknown>> {
  if (await runtime.pelagoPipelines.hasActivePipelinesForSession(sessionId)) {
    throw new Error(
      'Cannot start a new pipeline run from inside an active pipeline step; use a declarative subpipeline node instead.'
    )
  }
  const [policy, allDefs, departments] = await Promise.all([
    readFailClosedPolicy(),
    runtime.pelagoPipelines.listDefinitions(false),
    runtime.pelagoOrg.listDepartments().catch(() => [])
  ])
  const def = allDefs.find((d) => d.pipelineId === input.pipelineId) ?? null
  if (!def) {
    throw new Error(`Pipeline not found: ${input.pipelineId}`)
  }
  if (!def.enabled) {
    throw new Error(`Pipeline "${def.name}" is disabled and cannot be started.`)
  }
  if (input.worktreeId && isProtectedBotWorkspaceId(runtime, input.worktreeId)) {
    throw new Error('Pipeline worktree_id cannot target a protected bot home or archived workspace.')
  }
  const auth = effectiveBotAuthority(callerBot, policy)
  const scope = analyzePipelineSecurityScope(allDefs, def.rootNode, def.pipelineId)
  if (
    !isPipelineAuthorizedForBot({
      callerBot,
      def,
      scope,
      bots: runtime.bots.list(),
      departments,
      manageEventRules: auth.manageEventRules
    })
  ) {
    throw new Error(
      'Not authorized to run pipelines targeting bots outside your reporting subtree or nested subpipelines.'
    )
  }
  const hasPrivilegedSinkOrGate =
    scope.hasShell ||
    scope.hasWriteFile ||
    scope.hasIm ||
    scope.hasSharedSink ||
    scope.hasRemote ||
    scope.unresolvedChildIds.length > 0
  if (hasPrivilegedSinkOrGate) {
    // A team lead may start the workflow they made for the owner, which puts its result on Home.
    const isOwnWithCard =
      def.ownerBotId === callerBot.id &&
      !scope.hasShell &&
      !scope.hasWriteFile &&
      !scope.hasIm &&
      !scope.hasRemote &&
      scope.unresolvedChildIds.length === 0
    if (!auth.manageEventRules && !isOwnWithCard) {
      throw new Error(
        'Pipelines with shell gates, write_file/IM/shared sinks, or remote A2A steps require elevated governance authority.'
      )
    }
    if (policy === 'approval') {
      throw new Error(
        'Owner approval governance policy (Mode C) is active: privileged pipelines with shell, file, IM, shared, or remote steps must be triggered by the owner.'
      )
    }
    if (
      (scope.hasShell || scope.hasWriteFile || scope.hasRemote) &&
      auth.requiresOwnerApprovalForShellRules
    ) {
      throw new Error(
        'Balanced governance policy requires owner execution/approval for pipelines containing shell gates, write_file sinks, or remote A2A steps.'
      )
    }
  }
  const run = await runtime.pelagoPipelines.engine.startRun({
    pipelineId: input.pipelineId,
    input: input.input ?? {},
    worktreeId:
      input.worktreeId !== undefined
        ? input.worktreeId
        : auth.manageEventRules
          ? (def.defaultWorktreeId ?? null)
          : null,
    triggerKind: 'bot',
    provenance: 'owner',
    actsForOwner: true,
    initiatedByBotId: callerBot.id,
    originSessionId: mainSessionOf(sessionId),
    dryRunSinks: false,
    modelOverrides: []
  })
  recordPipelineRunOriginSession(run.runId, sessionId)
  return {
    ok: true,
    runId: run.runId,
    pipelineId: run.pipelineId,
    status: run.status
  }
}

const STILL_RUNNING: ReadonlySet<string> = new Set(['submitted', 'working'])
const RUN_LOOK_MS = 1_500
/** Enough for a short article; the whole of a longer one is on Home and in the run's own page. */
const RESULT_CHARS = 6_000

/** The run once it has ended or waits for somebody, or as it is when the time is up. */
async function settledRun(
  host: OrcaRuntimeService['pelagoPipelines'],
  runId: string,
  waitSeconds: number
): ReturnType<OrcaRuntimeService['pelagoPipelines']['getRun']> {
  const until = Date.now() + waitSeconds * 1_000
  for (;;) {
    const run = await host.getRun(runId)
    if (!run || !STILL_RUNNING.has(run.status) || Date.now() + RUN_LOOK_MS > until) {
      return run
    }
    await new Promise((resolve) => setTimeout(resolve, RUN_LOOK_MS))
  }
}

function lastResultText(steps: readonly { status: string; output?: unknown }[]): string | null {
  const texts = steps.flatMap(({ status, output }) => {
    const text = (output as { summary?: unknown } | null | undefined)?.summary
    return status === 'completed' && typeof text === 'string' && text.trim() ? [text] : []
  })
  return texts.at(-1)?.slice(0, RESULT_CHARS) ?? null
}

export async function getCollabPipelineRunStatus(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: { runId?: string; pipelineId?: string; limit?: number; waitSeconds?: number }
): Promise<Record<string, unknown>> {
  const host = runtime.pelagoPipelines
  if (input.runId?.trim()) {
    const run = await settledRun(host, input.runId.trim(), input.waitSeconds ?? 0)
    if (!run) {
      return { run: null }
    }
    if (run.initiatedByBotId !== callerBot.id) {
      const activeInRun = await host.isSessionActiveInPipelineRun(sessionId, run.runId)
      if (!activeInRun) {
        return { run: null }
      }
    }
    const [policy, rawSteps] = await Promise.all([
      readFailClosedPolicy(),
      host.listStepExecutions(run.runId)
    ])
    const canSeeAll = effectiveBotAuthority(callerBot, policy).manageEventRules
    const steps = redactStepsForBotCaller(rawSteps, callerBot.id, canSeeAll)
    return {
      run: {
        runId: run.runId,
        pipelineId: run.pipelineId,
        status: run.status,
        startedAt: run.startedAt,
        settledAt: run.settledAt,
        errorMessage: run.errorMessage
      },
      steps: steps.slice(-20).map((s) => ({
        stepExecId: s.stepExecId,
        nodeId: s.nodeId,
        nodeTitle: s.nodeTitle,
        status: s.status,
        errorMessage: s.errorMessage,
        outputPreview: s.output ? JSON.stringify(s.output).slice(0, 300) : null
      })),
      result: run.status === 'completed' ? lastResultText(steps) : null
    }
  }
  const limit = Math.max(1, Math.min(25, input.limit ?? 10))
  const runs = await host.listRuns({ pipelineId: input.pipelineId, limit: Math.max(limit, 50) })
  const activeStep = await host.findActiveStepBySession(sessionId)
  const scoped = runs
    .filter((r) => r.initiatedByBotId === callerBot.id || r.runId === activeStep?.runId)
    .slice(0, limit)
  return {
    count: scoped.length,
    runs: scoped.map((r) => ({
      runId: r.runId,
      pipelineId: r.pipelineId,
      status: r.status,
      startedAt: r.startedAt,
      settledAt: r.settledAt
    }))
  }
}
