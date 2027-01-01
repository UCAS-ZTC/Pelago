// After a run: a short report for the chat the workflow was made in, put together from the run's own record.
import { lstat } from 'node:fs/promises'
import type {
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { CLAIMS_MARK_KEY, joinClaimsMarks, parseClaimsMark } from '../../../shared/ztc-bots/pelago-claims-mark'
import { filePathsNamedIn } from '../../../shared/ztc-bots/pelago-workflow-file-paths'
import {
  WORKFLOW_REPORT_MAX_FILES,
  WORKFLOW_REPORT_MAX_TOOLS,
  WORKFLOW_REPORT_RESULT_CHARS,
  type PelagoWorkflowRunReport
} from '../../../shared/ztc-bots/pelago-workflow-notice-rows'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { resolveHostDigestLocale } from '../pelago-org/pelago-operating-digest-labels'
import { extractPipelineStepWrittenFiles } from './pelago-pipeline-step-failure'
import { appendWorkflowReportRow } from './pelago-workflow-chat-rows'

const ENDED = ['completed', 'failed', 'canceled'] as const
const PROBLEM_CHARS = 400

const answerOf = (step: PelagoPipelineStepExecution): string => {
  const summary = step.output?.summary
  return typeof summary === 'string' ? summary.trim() : ''
}

async function filesNamedIn(texts: readonly string[]): Promise<string[]> {
  const named = [...new Set(texts.flatMap(filePathsNamedIn))].slice(0, 40)
  const there = await Promise.all(
    named.map((path) =>
      lstat(path).then(
        (stat) => stat.isFile(),
        () => false
      )
    )
  )
  return named.filter((_path, index) => there[index]).slice(0, WORKFLOW_REPORT_MAX_FILES)
}

function toolsUsedIn(
  steps: readonly PelagoPipelineStepExecution[]
): PelagoWorkflowRunReport['toolsUsed'] {
  const total = new Map<string, PelagoWorkflowRunReport['toolsUsed'][number]>()
  for (const { kind, name, operation, calls, failed } of steps.flatMap((s) => s.toolUses ?? [])) {
    const key = JSON.stringify([kind, name, operation])
    const known = total.get(key)
    total.set(key, {
      kind,
      name,
      operation,
      calls: (known?.calls ?? 0) + calls,
      failed: (known?.failed ?? 0) + failed
    })
  }
  // The owner's own tools first: they are what the report is asked for.
  return [...total.values()]
    .sort((a, b) => Number(a.kind === 'built_in') - Number(b.kind === 'built_in'))
    .slice(0, WORKFLOW_REPORT_MAX_TOOLS)
}

export async function workflowRunReport(
  run: PelagoPipelineRun,
  steps: readonly PelagoPipelineStepExecution[]
): Promise<PelagoWorkflowRunReport | null> {
  const outcome = ENDED.find((entry) => entry === run.status)
  if (!outcome) {
    return null
  }
  // A checker's verdict is about the work, not the work.
  const answers = steps
    .filter(
      (step) =>
        step.nodeKind === 'agent_step' &&
        step.status === 'completed' &&
        step.output?.passed === undefined
    )
    .map(answerOf)
    .filter(Boolean)
  const result = outcome === 'completed' ? (answers.at(-1) ?? null) : null
  const proseFiles = await filesNamedIn(answers)
  const stepWrittenFiles = extractPipelineStepWrittenFiles(steps)
  const files = [...new Set([...proseFiles, ...stepWrittenFiles])].slice(0, WORKFLOW_REPORT_MAX_FILES)
  // Of a step that was done again only its last round counts.
  const lastRounds = new Map(steps.filter(({ nodeKind }) => nodeKind === 'agent_step').map((step) => [step.nodeId, step]))
  const claimsMark = joinClaimsMarks([...lastRounds.values()].map(({ output }) => parseClaimsMark(output?.[CLAIMS_MARK_KEY])))
  return {
    runId: run.runId,
    pipelineId: run.pipelineId,
    name: run.pipelineName,
    outcome,
    trial: run.cursor.trialOfRevision !== undefined,
    result:
      result && result.length > WORKFLOW_REPORT_RESULT_CHARS
        ? `${result.slice(0, WORKFLOW_REPORT_RESULT_CHARS)}\u2026`
        : result,
    problem: outcome === 'completed' ? null : (run.errorMessage?.slice(0, PROBLEM_CHARS) ?? null),
    files,
    toolsUsed: toolsUsedIn(steps),
    ...(claimsMark ? { claimsMark } : {}),
    endedAt: run.settledAt ?? run.updatedAt
  }
}

/** Never fails the run it reports. */
export async function reportWorkflowRun(
  runtime: OrcaRuntimeService,
  run: PelagoPipelineRun
): Promise<void> {
  if (run.dryRunSinks || run.parentRunId !== null) {
    return
  }
  try {
    const store = runtime.pelagoPipelines.store()
    const given = (await store.getApprovalForRun(run.runId))?.approval
    if (!given?.reportInChat) {
      return
    }
    const report = await workflowRunReport(run, await store.listStepExecutions(run.runId))
    const chatIsThere = Boolean(
      given.sessionId && getStructuredAgentSessionHost()?.deps.store.getConversation(given.sessionId)
    )
    // The chat is gone: the employee's own chat is where the owner talks to them now.
    const chat = chatIsThere
      ? given.sessionId
      : (runtime.bots.list().find((bot) => bot.id === given.createdByBotId)?.chatSessionId ?? null)
    if (report && chat) {
      const locale = resolveHostDigestLocale(runtime)
      await appendWorkflowReportRow(chat, report, run.cursor.resumeGeneration ?? 0, locale)
    }
  } catch (error) {
    console.warn('[pelago-pipelines] could not report a run in its chat', error)
  }
}
