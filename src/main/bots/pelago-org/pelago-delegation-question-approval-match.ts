// Verifies whether a delegation question explicitly asks to bypass a step or tool currently blocking THIS employee.
import type { Bot } from '../../../shared/bot-types'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { hasSkipStepIntent, hasToolActionIntent } from './pelago-delegation-question-guards'
import { getSessionGateBlock } from './pelago-matter-request-grants'
import {
  formatMatterRequestCommand,
  matchUseToolCandidates
} from './pelago-matter-request-tool-match'
import { verifyMatterRequestTarget } from './pelago-matter-request-verify'
import {
  GROUNDING_SYNONYMS,
  verifyBlockingPipelineSkipTarget,
  type BlockingSkipCandidate
} from './pelago-matter-request-verify-pipeline'
import { collectUseToolCandidates } from './pelago-matter-request-verify-tools'

export type BlockedApprovalQuestionMatch = {
  blocked: true
  kind: 'skip-step' | 'use-tool'
  what: string
  message: string
}

const TRADITIONAL_GROUNDING_TERMS: readonly string[] = [
  'grounding',
  'fact-check',
  'fact check',
  '\u4e8b\u5b9e\u6838\u5bf9',
  '\u4e8b\u5be6\u6838\u5c0d',
  '\u4e8b\u5b9e\u6821\u9a8c',
  '\u4e8b\u5be6\u6821\u9a57',
  '\u6838\u5bf9',
  '\u6838\u5c0d'
]

function questionMentionsTerm(questionLower: string, term: string): boolean {
  const clean = term.trim().toLowerCase()
  if (clean.length < 2) {
    return false
  }
  if (/^[a-z0-9._ -]+$/i.test(clean)) {
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(?:^|[^a-z0-9_-])${escaped}(?=$|[^a-z0-9_-])`, 'i').test(questionLower)
  }
  return questionLower.includes(clean)
}

function matchBlockingStepName(questionLower: string, candidate: BlockingSkipCandidate): string | null {
  const terms = [
    candidate.requestName,
    candidate.target.canonicalTarget,
    candidate.target.displayTarget,
    ...(candidate.target.gateKind ? [candidate.target.gateKind] : [])
  ]
  for (const term of terms) {
    if (questionMentionsTerm(questionLower, term)) {
      return candidate.requestName
    }
  }
  if (candidate.target.gateKind === 'grounding') {
    for (const syn of [...GROUNDING_SYNONYMS, ...TRADITIONAL_GROUNDING_TERMS]) {
      if (questionMentionsTerm(questionLower, syn)) {
        return candidate.requestName
      }
    }
  }
  return null
}

/**
 * Uses `pelago-matter-request-verify` to check whether THIS employee is actively blocked by a
 * specific step or outside tool right now AND named that step/tool in their question.
 * Returns null for ordinary work questions so they are delivered to the delegator as normal.
 */
export async function checkBlockedApprovalForQuestion(
  runtime: OrcaRuntimeService,
  input: { bot: Bot; sessionId: string; question: string }
): Promise<BlockedApprovalQuestionMatch | null> {
  const { bot, sessionId, question } = input
  const lower = question.toLowerCase()

  // 1. Check currently blocking skip-step gates on THIS session.
  if (hasSkipStepIntent(question)) {
    const activeDel = await runtime.pelagoOrg
      .findActiveDelegationForSession(sessionId)
      .catch(() => null)
    const ownDelId = activeDel && activeDel.assigneeBotId === bot.id ? activeDel.delegationId : null

    const blocking: BlockingSkipCandidate[] = []
    await verifyBlockingPipelineSkipTarget(
      runtime,
      sessionId,
      '__collect_only__',
      ownDelId,
      blocking
    ).catch(() => null)

    for (const candidate of blocking) {
      const matchedName = matchBlockingStepName(lower, candidate)
      if (!matchedName) {
        continue
      }
      const verified = await verifyMatterRequestTarget(runtime, {
        bot,
        mainSessionId: sessionId,
        kind: 'skip-step',
        what: matchedName
      }).catch(() => null)
      if (verified?.ok) {
        const cmd = formatMatterRequestCommand(bot.agent, 'skip-step', candidate.requestName, sessionId)
        return {
          blocked: true,
          kind: 'skip-step',
          what: candidate.requestName,
          message: `You are currently blocked by "${verified.displayTarget}". Skipping a blocking step needs formal approval instead of a delegation question. Please use: ${cmd}`
        }
      }
    }

    const groundingBlock = getSessionGateBlock(sessionId, 'presentation_grounding')
    if (
      groundingBlock &&
      [...GROUNDING_SYNONYMS, ...TRADITIONAL_GROUNDING_TERMS].some((term) =>
        questionMentionsTerm(lower, term)
      )
    ) {
      const verified = await verifyMatterRequestTarget(runtime, {
        bot,
        mainSessionId: sessionId,
        kind: 'skip-step',
        what: 'grounding'
      }).catch(() => null)
      if (verified?.ok) {
        const cmd = formatMatterRequestCommand(bot.agent, 'skip-step', 'grounding', sessionId)
        return {
          blocked: true,
          kind: 'skip-step',
          what: 'grounding',
          message: `You are currently blocked by "${verified.displayTarget}". Skipping this check needs formal approval instead of a delegation question. Please use: ${cmd}`
        }
      }
    }
  }

  // 2. Check outside tools currently blocked for THIS employee that are explicitly named in the question.
  if (hasToolActionIntent(question)) {
    const candidates = await collectUseToolCandidates(runtime, bot).catch(() => [])
    const blockedOnly = candidates.filter((c) => c.blocked)
    if (blockedOnly.length > 0) {
      const { exact, mentioned } = matchUseToolCandidates(question, blockedOnly)
      const matched = exact.length === 1 ? exact : mentioned
      if (matched.length === 1) {
        const chosen = matched[0]!
        const verified = await verifyMatterRequestTarget(runtime, {
          bot,
          mainSessionId: sessionId,
          kind: 'use-tool',
          what: chosen.requestName
        }).catch(() => null)
        if (verified?.ok) {
          const cmd = formatMatterRequestCommand(bot.agent, 'use-tool', chosen.requestName, sessionId)
          return {
            blocked: true,
            kind: 'use-tool',
            what: chosen.requestName,
            message: `"${verified.displayTarget}" is outside your current tool permissions. Request formal approval instead of a delegation question: ${cmd}`
          }
        }
      }
    }
  }

  return null
}
