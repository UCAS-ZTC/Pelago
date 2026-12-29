// Why a check did not pass, in the reviewer's own words where there are any. The host stores the reviewer's
// words together with fixed English sentences for the engine.
import type { Translate } from '@/i18n/use-translate'
import { SIMPLE_WORKFLOW_COPY } from '../../../../shared/ztc-bots/pelago-simple-workflow-copy'
import { formatLocalizedGateReason } from './pelago-pipeline-gate-reason-messages'

const ENGINE_SENTENCE_RE =
  /(?:JSON condition evaluated to false\.|Missing required keys: |Grounding gate missed: |Shell gate exited |Shell gate timed out |No VerifiedArtifact produced|Referenced VerifiedArtifacts missing|Could not compute grounding)/
const NOT_FOUND_RE = /\s*Ungrounded claims to fix: ([\s\S]+)$/

/** "Check did not pass:" is said by the line this stands in. */
const LEADS = Object.values(SIMPLE_WORKFLOW_COPY).map((copy) =>
  copy.reviewFailFeedback('x').replace('{{steps.x.feedback}}', '').trim()
)

function withoutLead(text: string): string {
  const lead = LEADS.find((words) => text.startsWith(words))
  return lead ? text.slice(lead.length).trim() : text
}

export function workflowCheckReason(raw: string, t: Translate): string {
  const text = raw.trim()
  const missing = NOT_FOUND_RE.exec(text)?.[1]?.trim()
  const body = missing ? text.replace(NOT_FOUND_RE, '') : text
  const engineAt = body.search(ENGINE_SENTENCE_RE)
  const spoken = withoutLead(engineAt >= 0 ? body.slice(0, engineAt).trim() : body)
  const engine = engineAt >= 0 ? body.slice(engineAt).trim() : ''
  // The reviewer's words say more than "the result did not meet the conditions".
  const why = spoken || (engine ? formatLocalizedGateReason(t, { reason: engine }) : '')
  const parts = [
    why,
    missing
      ? t('pelago.pipelines.stop.noSourceFor', 'No source was found for: {{what}}', {
          what: missing.split(' | ').join('; ')
        })
      : ''
  ].filter(Boolean)
  return (
    parts.join(' ') ||
    t('pelago.pipelines.stop.noReason', 'The reviewer did not say what is missing.')
  )
}
