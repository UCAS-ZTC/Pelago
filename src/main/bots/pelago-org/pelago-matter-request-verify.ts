// Verifies that the step or tool named in `approval_request` actually exists and actually blocks this employee.
// Non-existent or already-allowed targets are explained directly without creating an approval sheet.
import type { Bot } from '../../../shared/bot-types'
import type {
  PelagoMatterRequestBoundary,
  PelagoMatterRequestKind,
  PelagoMatterRequestTargetKind
} from '../../../shared/ztc-bots/pelago-matter-request-contract'
import type { PelagoPipelineNode } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { getSessionGateBlock } from './pelago-matter-request-grants'
import { verifyUseToolTarget } from './pelago-matter-request-verify-tools'

export type VerifiedMatterRequestTarget = {
  ok: true
  boundary: PelagoMatterRequestBoundary
  targetKind: PelagoMatterRequestTargetKind
  canonicalTarget: string
  displayTarget: string
  delegationId: string | null
  pipelineRunId: string | null
  ownerOnlyApproval?: boolean
}

export type UnverifiedMatterRequestTarget = {
  ok: false
  message: string
}

const GROUNDING_SYNONYMS = new Set([
  'grounding',
  'fact-check',
  'fact_check',
  'factcheck',
  'presentation_grounding',
  'presentation-grounding',
  '\u4e8b\u5b9e\u6838\u5bf9',
  '\u4e8b\u5be6\u6838\u5c0d'
])

const DELEGATION_REVIEW_SYNONYMS = new Set([
  'delegation_review',
  'delegation-review',
  'delegation review',
  'review',
  'superior_review',
  'superior-review',
  '\u4e0a\u7ea7\u9a8c\u6536',
  '\u59d4\u6d3e\u9a8c\u6536',
  '\u4ea4\u4ed8\u524d\u590d\u6838',
  '\u590d\u6838'
])

const MUST_USE_SYNONYMS = new Set([
  'must_use_tools',
  'must-use-tools',
  'required_tool',
  'required-tool',
  '\u5fc5\u7528\u5de5\u5177'
])

function collectPipelineNodes(node: PelagoPipelineNode, out: PelagoPipelineNode[] = []): PelagoPipelineNode[] {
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

async function verifySkipStepTarget(
  runtime: OrcaRuntimeService,
  bot: Bot,
  mainSessionId: string,
  rawWhat: string
): Promise<VerifiedMatterRequestTarget | UnverifiedMatterRequestTarget> {
  const what = rawWhat.trim()
  const lower = what.toLowerCase()
  const activeDelegation = await runtime.pelagoOrg
    .findActiveDelegationForSession(mainSessionId)
    .catch(() => null)
  const ownDelegation =
    activeDelegation && activeDelegation.assigneeBotId === bot.id ? activeDelegation : null

  // 1. Active SOP pipeline gates (`grounding`, `json_path`, `shell`) and `mustUseTools` steps.
  const activeRuns = await runtime.pelagoPipelines
    ?.store?.()
    .listRuns({ limit: 30 })
    .catch(() => [])
  const liveRuns = (activeRuns ?? []).filter(
    (run) =>
      (run.status === 'working' || run.status === 'input-required' || run.status === 'submitted') &&
      (run.initiatedByBotId === bot.id || Boolean(ownDelegation))
  )
  for (const run of liveRuns) {
    const def = await runtime.pelagoPipelines.getDefinitionForRun(run.runId).catch(() => null)
    if (!def) {
      continue
    }
    const nodes = collectPipelineNodes(def.rootNode)
    const completed = new Set(run.cursor.completedNodeIds)
    for (const node of nodes) {
      if (completed.has(node.id)) {
        continue
      }
      if (node.kind === 'gate_step' && node.gate.kind !== 'human_approval') {
        const matchesGate =
          node.id.toLowerCase() === lower ||
          node.title.toLowerCase() === lower ||
          node.gate.kind.toLowerCase() === lower ||
          (node.gate.kind === 'grounding' && GROUNDING_SYNONYMS.has(lower))
        if (matchesGate) {
          return {
            ok: true,
            boundary: 'skip_step',
            targetKind: 'pipeline_gate',
            canonicalTarget: `${run.runId}:${node.id}`,
            displayTarget: `Workflow gate "${node.title}" (${node.gate.kind})`,
            delegationId: ownDelegation?.delegationId ?? null,
            pipelineRunId: run.runId
          }
        }
      }
      if (node.kind === 'agent_step' && (node.mustUseTools?.length ?? 0) > 0) {
        const matchesMustUse =
          MUST_USE_SYNONYMS.has(lower) ||
          node.id.toLowerCase() === lower ||
          node.mustUseTools!.some((tool) => tool.name.toLowerCase() === lower)
        if (matchesMustUse) {
          return {
            ok: true,
            boundary: 'skip_step',
            targetKind: 'pipeline_must_use_tools',
            canonicalTarget: `${run.runId}:${node.id}`,
            displayTarget: `Required tool check on step "${node.title}"`,
            delegationId: ownDelegation?.delegationId ?? null,
            pipelineRunId: run.runId
          }
        }
      }
    }
  }

  // 2. Presentation grounding preflight block recorded on this session.
  if (GROUNDING_SYNONYMS.has(lower)) {
    const blocked = getSessionGateBlock(mainSessionId, 'presentation_grounding')
    if (blocked) {
      return {
        ok: true,
        boundary: 'skip_step',
        targetKind: 'presentation_grounding',
        canonicalTarget: blocked.canonicalTarget,
        displayTarget: 'Presentation grounding fact-check',
        delegationId: ownDelegation?.delegationId ?? null,
        pipelineRunId: null
      }
    }
    return {
      ok: false,
      message:
        'No active grounding or fact-check gate is blocking your current task, so no approval sheet was created.'
    }
  }

  // 3. Delegation superior review/acceptance gate.
  if (
    DELEGATION_REVIEW_SYNONYMS.has(lower) ||
    (ownDelegation && lower === ownDelegation.delegationId.toLowerCase())
  ) {
    if (!ownDelegation) {
      return {
        ok: false,
        message:
          'You are not working inside an active delegation that requires superior review, so there is no review step to skip.'
      }
    }
    return {
      ok: true,
      boundary: 'skip_step',
      targetKind: 'delegation_review',
      canonicalTarget: ownDelegation.delegationId,
      displayTarget: `Superior review for task "${ownDelegation.title}" (${ownDelegation.delegationId})`,
      delegationId: ownDelegation.delegationId,
      pipelineRunId: null
    }
  }

  return {
    ok: false,
    message: `No blocking step or gate matching "${what}" was found on your current task, so no approval sheet was created.`
  }
}

export async function verifyMatterRequestTarget(
  runtime: OrcaRuntimeService,
  input: {
    bot: Bot
    mainSessionId: string
    kind: PelagoMatterRequestKind
    what: string
  }
): Promise<VerifiedMatterRequestTarget | UnverifiedMatterRequestTarget> {
  return input.kind === 'skip-step'
    ? verifySkipStepTarget(runtime, input.bot, input.mainSessionId, input.what)
    : verifyUseToolTarget(runtime, input.bot, input.mainSessionId, input.what)
}
