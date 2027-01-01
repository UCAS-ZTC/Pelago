// Why work went back, for its owner. The host stores one text for the model: the reviewer's words, a fixed English
// sentence of the engine, and the claims that were not in the source.
import type { MessageTranslate } from './pelago-message-translate'
import { formatLocalizedGateReason } from './pelago-pipeline-gate-reason-messages'
import type { PelagoPipelineGateResult } from './pelago-pipeline-run-contract'
import { joinCheckWords } from './pelago-pipeline-source-check-words'
import { SIMPLE_WORKFLOW_COPY } from './pelago-simple-workflow-copy'

const ENGINE_SENTENCE_RE =
  /(?:JSON condition evaluated to false\.|Missing required keys: |Grounding gate missed: |Shell gate (?:"[^\n]*" )?(?:exited|timed out) |No VerifiedArtifact produced|Referenced VerifiedArtifacts missing|Could not compute grounding)/
/** Of these the engine only says that the answer was no; the reviewer says why. */
const BARE_NO_RE = /^(?:JSON condition|Missing required keys: )/
const NOT_FOUND_RE = /\s*Ungrounded claims to fix: ([\s\S]+)$/
const NOT_YET_RE = /^Loop exit condition not yet satisfied after iteration (\d+)\.$/

/** "Check did not pass:" is said by the line this stands in. */
const LEADS = Object.values(SIMPLE_WORKFLOW_COPY).map((copy) =>
  copy.reviewFailFeedback('x').replace('{{steps.x.feedback}}', '').trim()
)

function withoutLead(text: string): string {
  const lead = LEADS.find((words) => text.startsWith(words))
  return lead ? text.slice(lead.length).trim() : text
}

/** What differs is stored in English behind the claim. */
export function storedClaimWords(t: MessageTranslate, stored: string): string {
  const both = /^([\s\S]*) \(the claim says "([^"]*)", the source says "([^"]*)"\)$/.exec(stored)
  const claimOnly =
    /^([\s\S]*) \(the claim says "([^"]*)", which this passage of the source does not say\)$/.exec(stored)
  const sourceOnly = /^([\s\S]*) \(the source also says "([^"]*)", which the claim leaves out\)$/.exec(stored)
  const claim = (both ?? claimOnly ?? sourceOnly)?.[1]
  if (claim === undefined) {
    return stored
  }
  const difference = both
    ? t('pelago.evidence.numberDiffers', 'The claim says {{claim}}, the source says {{source}}.', {
        claim: both[2]!,
        source: both[3]!
      })
    : claimOnly
      ? t(
          'pelago.evidence.wordNotInSource',
          'The claim says {{claim}}. This passage of the source does not.',
          { claim: claimOnly[2]! }
        )
      : t(
          'pelago.evidence.numberLeftOut',
          'The source also says {{source}}, which the claim leaves out.',
          { source: sourceOnly![2]! }
        )
  return t('pelago.pipelines.checkFail.claimDiffers', '{{claim}} ({{difference}})', {
    claim,
    difference: joinCheckWords(t, [difference])
  })
}

function fixedSentence(t: MessageTranslate, text: string): string | null {
  const round = NOT_YET_RE.exec(text)?.[1]
  if (round) {
    return t('pelago.pipelines.stop.notYetMet', 'After round {{round}} the result was not good enough yet.', {
      round
    })
  }
  switch (text) {
    case '':
      return t('pelago.pipelines.stop.noReason', 'The reviewer did not say what is missing.')
    case 'Owner requested another revision pass.':
      return t('pelago.pipelines.stop.askedAgain', 'You asked for another round.')
    case 'Maker-Checker loop exhausted max revisions and needs owner review.':
      return t('pelago.pipelines.stop.roundsUsedUp', 'It was redone as often as allowed and still did not pass.')
    default:
      return null
  }
}

/** `facts`: the check that sent the work back, where it is known; it says more than its stored text.
 *  `withoutClaims`: the claims are listed next to these words. */
export function workflowCheckReason(
  raw: string,
  t: MessageTranslate,
  facts?: PelagoPipelineGateResult | null,
  withoutClaims = false
): string {
  const text = raw.trim()
  const fixed = fixedSentence(t, text)
  if (fixed) {
    return fixed
  }
  const missing = NOT_FOUND_RE.exec(text)?.[1]?.trim()
  const body = missing ? text.replace(NOT_FOUND_RE, '') : text
  const engineAt = body.search(ENGINE_SENTENCE_RE)
  const spoken = withoutLead(engineAt >= 0 ? body.slice(0, engineAt).trim() : body)
  const engine = engineAt >= 0 ? body.slice(engineAt).trim() : ''
  const found = engine ? formatLocalizedGateReason(t, facts ?? { reason: engine }) : ''
  const why = engine && !BARE_NO_RE.test(engine) ? found : spoken || found
  if (!missing || withoutClaims) {
    return why || t('pelago.pipelines.stop.noReason', 'The reviewer did not say what is missing.')
  }
  const claims = t('pelago.pipelines.stop.noSourceFor', 'No source was found for: {{what}}', {
    what: joinCheckWords(
      t,
      missing.split(' | ').map((claim) => storedClaimWords(t, claim))
    )
  })
  return why
    ? t('pelago.pipelines.checkFail.thenClaims', '{{first}}. {{rest}}', {
        first: joinCheckWords(t, [why]),
        rest: claims
      })
    : claims
}
