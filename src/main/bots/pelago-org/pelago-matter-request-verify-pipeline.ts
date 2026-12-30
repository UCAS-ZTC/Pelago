// Session-bound pipeline run resolution & currently-blocking gate verification for `approval_request`.
import type {
  PelagoPipelineGateSpec,
  PelagoPipelineNode,
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { stepOfSession } from '../pelago-pipelines/pelago-pipeline-tool-record'
import {
  getSessionGateBlock,
  listPipelineRunIdsForOriginSession
} from './pelago-matter-request-grants'
import type {
  UnverifiedMatterRequestTarget,
  VerifiedMatterRequestTarget
} from './pelago-matter-request-verify'

export const GROUNDING_SYNONYMS = new Set([
  'grounding',
  'fact-check',
  'fact_check',
  'factcheck',
  'presentation_grounding',
  'presentation-grounding',
  '\u4e8b\u5b9e\u6838\u5bf9',
  '\u4e8b\u5be6\u6838\u5c0d'
])

const HUMAN_APPROVAL_SYNONYMS = new Set([
  'human_approval',
  'human-approval',
  'human approval',
  'manual_approval',
  'manual-approval',
  '\u4eba\u5de5\u5ba1\u6279',
  '\u4eba\u5de5\u5ba1\u6838'
])

const MUST_USE_SYNONYMS = new Set([
  'must_use_tools',
  'must-use-tools',
  'required_tool',
  'required-tool',
  '\u5fc5\u7528\u5de5\u5177'
])

function collectPipelineNodes(
  node: PelagoPipelineNode,
  out: PelagoPipelineNode[] = []
): PelagoPipelineNode[] {
  out.push(node)
  if (node.kind === 'sequence') {
    for (const child of node.steps) {
      collectPipelineNodes(child, out)
    }
  } else if (node.kind === 'parallel') {
    for (const child of node.branches) {
      collectPipelineNodes(child, out)
    }
  } else if (node.kind === 'loop') {
    for (const child of node.body) {
      collectPipelineNodes(child, out)
    }
  } else if (node.kind === 'branch') {
    for (const child of node.thenSteps) {
      collectPipelineNodes(child, out)
    }
    for (const child of node.elseSteps ?? []) {
      collectPipelineNodes(child, out)
    }
  }
  return out
}

function missedCheckTextForGate(kind: PelagoPipelineGateSpec['kind']): string {
  if (kind === 'human_approval') {
    return 'Skips the manual review checkpoint in this workflow before continuing.'
  }
  if (kind === 'grounding') {
    return 'Skips the fact and source verification check in this workflow; unverified numbers or claims will not be blocked.'
  }
  return 'Skips this automated check in the workflow; output moves forward without passing it.'
}

function isRunActive(status: PelagoPipelineRun['status']): boolean {
  return status === 'working' || status === 'input-required' || status === 'submitted'
}

async function resolveSessionPipelineContext(
  runtime: OrcaRuntimeService,
  mainSessionId: string
): Promise<{
  runs: PelagoPipelineRun[]
  sessionNodeIdsByRun: Map<string, Set<string>>
}> {
  const pipelines = runtime.pelagoPipelines
  if (!pipelines) {
    return { runs: [], sessionNodeIdsByRun: new Map() }
  }
  const runIds = new Set<string>()
  const sessionNodeIdsByRun = new Map<string, Set<string>>()
  const track = (runId: string | null | undefined, nodeId?: string | null): void => {
    if (!runId) {
      return
    }
    runIds.add(runId)
    if (nodeId) {
      const set = sessionNodeIdsByRun.get(runId) ?? new Set<string>()
      set.add(nodeId)
      sessionNodeIdsByRun.set(runId, set)
    }
  }

  const liveStep = stepOfSession(mainSessionId)
  if (liveStep) {
    track(liveStep.runId, liveStep.nodeId)
  }

  const activeStep = await pipelines.findActiveStepBySession?.(mainSessionId).catch(() => null)
  if (activeStep) {
    track(activeStep.runId, activeStep.nodeId)
  }
  const latestLookup = await pipelines.findLatestStepBySession?.(mainSessionId).catch(() => null)
  const latestStep =
    latestLookup && 'step' in latestLookup
      ? latestLookup.step
      : (latestLookup as PelagoPipelineStepExecution | null)
  if (latestStep) {
    track(latestStep.runId, latestStep.nodeId)
  }

  for (const originRunId of listPipelineRunIdsForOriginSession(mainSessionId)) {
    track(originRunId)
  }

  const runs: PelagoPipelineRun[] = []
  for (const runId of runIds) {
    const run =
      (await pipelines.getRun?.(runId).catch(() => null)) ??
      (await pipelines.store?.().getRun?.(runId).catch(() => null)) ??
      null
    if (run && isRunActive(run.status)) {
      runs.push(run)
    }
  }
  return { runs, sessionNodeIdsByRun }
}

/** A step or check that blocks this session right now, with the name an employee can ask for it by. */
export type BlockingSkipCandidate = { requestName: string; target: VerifiedMatterRequestTarget }

/** `blocking` collects everything that blocks this session now, whether or not it was the one named. */
export async function verifyBlockingPipelineSkipTarget(
  runtime: OrcaRuntimeService,
  mainSessionId: string,
  lower: string,
  delegationId: string | null,
  blocking: BlockingSkipCandidate[] = []
): Promise<VerifiedMatterRequestTarget | UnverifiedMatterRequestTarget | null> {
  const { runs: sessionRuns, sessionNodeIdsByRun } = await resolveSessionPipelineContext(
    runtime,
    mainSessionId
  )
  const recentGateBlock = getSessionGateBlock(mainSessionId, 'pipeline_gate')
  const recentMustUseBlock = getSessionGateBlock(mainSessionId, 'pipeline_must_use_tools')
  let futureStepTitle: string | null = null

  for (const run of sessionRuns) {
    const def = await runtime.pelagoPipelines.getDefinitionForRun(run.runId).catch(() => null)
    if (!def) {
      continue
    }
    const stepExecs =
      (await runtime.pelagoPipelines.listStepExecutions?.(run.runId).catch(() => null)) ??
      (await runtime.pelagoPipelines.store?.().listStepExecutions?.(run.runId).catch(() => null)) ??
      []
    const latestExecByNode = new Map<string, PelagoPipelineStepExecution>()
    for (const exec of stepExecs) {
      const prev = latestExecByNode.get(exec.nodeId)
      if (!prev || (exec.updatedAt ?? 0) >= (prev.updatedAt ?? 0)) {
        latestExecByNode.set(exec.nodeId, exec)
      }
    }
    const nodes = collectPipelineNodes(def.rootNode)
    const completed = new Set(run.cursor.completedNodeIds)
    const activeNodesForSession = sessionNodeIdsByRun.get(run.runId) ?? new Set<string>()

    for (const node of nodes) {
      if (completed.has(node.id)) {
        continue
      }
      if (node.kind === 'gate_step') {
        const matchesGate =
          node.id.toLowerCase() === lower ||
          node.title.toLowerCase() === lower ||
          node.gate.kind.toLowerCase() === lower ||
          (node.gate.kind === 'grounding' && GROUNDING_SYNONYMS.has(lower)) ||
          (node.gate.kind === 'human_approval' && HUMAN_APPROVAL_SYNONYMS.has(lower))
        const canonical = `${run.runId}:${node.id}`
        const latestExec = latestExecByNode.get(node.id)
        const isBlockingNow =
          run.cursor.activeNodeId === node.id ||
          run.cursor.pendingGateNodeId === node.id ||
          recentGateBlock?.canonicalTarget === canonical ||
          latestExec?.status === 'input-required' ||
          latestExec?.status === 'failed'
        if (!isBlockingNow) {
          futureStepTitle = futureStepTitle ?? (matchesGate ? node.title : null)
          continue
        }
        // Owner-configured workflow review gates (human_approval, grounding fact-check) are owner-only.
        const ownerOnlyApproval =
          node.gate.kind === 'human_approval' || node.gate.kind === 'grounding'
        const target: VerifiedMatterRequestTarget = {
          ok: true,
          boundary: 'skip_step',
          targetKind: 'pipeline_gate',
          canonicalTarget: canonical,
          displayTarget: `Workflow gate "${node.title}" (${node.gate.kind})`,
          delegationId,
          pipelineRunId: run.runId,
          gateKind: node.gate.kind,
          missedCheck: missedCheckTextForGate(node.gate.kind),
          workflowName: def.name,
          ownerOnlyApproval
        }
        if (matchesGate) {
          return target
        }
        blocking.push({ requestName: node.title, target })
      }
      if (node.kind === 'agent_step' && (node.mustUseTools?.length ?? 0) > 0) {
        const matchesMustUse =
          MUST_USE_SYNONYMS.has(lower) ||
          node.id.toLowerCase() === lower ||
          node.title.toLowerCase() === lower ||
          node.mustUseTools!.some((tool) => tool.name.toLowerCase() === lower)
        const canonical = `${run.runId}:${node.id}`
        const isBlockingNow =
          activeNodesForSession.has(node.id) ||
          run.cursor.activeNodeId === node.id ||
          recentMustUseBlock?.canonicalTarget === canonical
        if (!isBlockingNow) {
          futureStepTitle = futureStepTitle ?? (matchesMustUse ? node.title : null)
          continue
        }
        const target: VerifiedMatterRequestTarget = {
          ok: true,
          boundary: 'skip_step',
          targetKind: 'pipeline_must_use_tools',
          canonicalTarget: canonical,
          displayTarget: `Required tool check on step "${node.title}"`,
          delegationId,
          pipelineRunId: run.runId,
          workflowName: def.name,
          stepInstructions: node.promptTemplate,
          missedCheck:
            'Skips verifying that the required tool was actually called before finishing this step.'
        }
        if (matchesMustUse) {
          return target
        }
        blocking.push({ requestName: node.mustUseTools![0]!.name, target })
      }
    }
  }

  if (futureStepTitle) {
    return {
      ok: false,
      message: `The step "${futureStepTitle}" is not blocking you right now (it has not been reached or bounced yet), so no approval sheet was created.`
    }
  }
  return null
}
