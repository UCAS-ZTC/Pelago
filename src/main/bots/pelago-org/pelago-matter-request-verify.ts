// Verifies that the step or tool named in `approval_request` actually exists and is blocking THIS session right now.
// Non-existent, already-allowed, other-session, or future unreached targets are explained directly without creating a sheet.
import type { Bot } from '../../../shared/bot-types'
import type {
  PelagoMatterRequestBoundary,
  PelagoMatterRequestKind,
  PelagoMatterRequestTargetKind
} from '../../../shared/ztc-bots/pelago-matter-request-contract'
import type { PelagoPipelineGateSpec } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { getSessionGateBlock } from './pelago-matter-request-grants'
import {
  GROUNDING_SYNONYMS,
  verifyBlockingPipelineSkipTarget,
  type BlockingSkipCandidate
} from './pelago-matter-request-verify-pipeline'
import { formatMatterRequestCommand } from './pelago-matter-request-tool-match'
import { verifyUseToolTarget } from './pelago-matter-request-verify-tools'

export type VerifiedMatterRequestTarget = {
  ok: true
  boundary: PelagoMatterRequestBoundary
  targetKind: PelagoMatterRequestTargetKind
  canonicalTarget: string
  displayTarget: string
  delegationId: string | null
  pipelineRunId: string | null
  gateKind?: PelagoPipelineGateSpec['kind']
  missedCheck?: string
  workflowName?: string
  stepInstructions?: string
  ownerOnlyApproval?: boolean
}

export type UnverifiedMatterRequestTarget = {
  ok: false
  message: string
}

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

  // 1. Only inspect the pipeline run bound to THIS session and only gates blocking right now.
  const blocking: BlockingSkipCandidate[] = []
  const pipelineMatch = await verifyBlockingPipelineSkipTarget(
    runtime,
    mainSessionId,
    lower,
    ownDelegation?.delegationId ?? null,
    blocking
  )
  if (pipelineMatch) {
    return pipelineMatch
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
        pipelineRunId: null,
        missedCheck:
          'Skips the fact and citation check before generating the presentation; numbers and claims will not be verified against source files.'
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
      pipelineRunId: null,
      missedCheck:
        'Skips superior review; the submitted result will be marked accepted directly without an extra review pass.'
    }
  }

  // 4. Employees describe a check in their own words. With one thing in the way there is nothing to mix
  // up, and the sheet names it to whoever decides; with several the employee picks.
  if (blocking.length === 1) {
    return blocking[0]!.target
  }
  if (blocking.length > 1) {
    return {
      ok: false,
      message: [
        `"${what}" could mean several steps, so no approval sheet was created. Pick one and ask again:`,
        ...blocking.map(
          ({ requestName, target }) =>
            `- ${target.displayTarget}: ${formatMatterRequestCommand(bot.agent, 'skip-step', requestName, mainSessionId)}`
        )
      ].join('\n')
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
