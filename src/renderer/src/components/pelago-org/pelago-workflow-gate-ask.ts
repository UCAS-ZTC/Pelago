// A workflow that stopped for its owner, as it stands in the lists of things to decide: what stopped, why, and
// what each of the two answers does.
import type { Translate } from '@/i18n/use-translate'
import { quotedFactsWords } from '@/components/pelago-pipelines/pelago-quoted-facts-words'
import { workflowCheckReason } from '@/components/pelago-pipelines/pelago-workflow-check-reason'
import { parsePelagoApprovalPayload } from '../../../../shared/ztc-bots/pelago-approval-request-kind'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'

export type WorkflowGateAsk = {
  /** `failedCheck`: a check did not pass. `toolNotUsed`: a step did not use a tool it had to; a yes does it again.
   *  `planned`: the workflow was set up to stop here. */
  kind: 'failedCheck' | 'toolNotUsed' | 'planned'
  headline: string
  reason: string
  approve: string
  reject: string
  approveEffect: string
  rejectEffect: string
  approvedToast: string
  rejectedToast: string
}

type GateProposal = Pick<PelagoGovernanceProposalRecord, 'action' | 'payloadJson' | 'actorBotName'>

const EXHAUSTED_RE = /^(.*) exhausted (\d+) revisions$/s
const NOT_USED_RE = /^(.*): tool not used$/s
const UNUSED_NAMES_RE =
  /without using the tool ("[\s\S]+?)\.(?: The last try failed: ([\s\S]+?))? Approve to have/
const NOT_PASSED_RE =
  /JSON condition evaluated to false|Missing required keys: |Grounding gate missed: |Shell gate (?:"|exited |timed out )|No VerifiedArtifact|Referenced VerifiedArtifacts missing/

export function workflowGateHeadline(name: string, t: Translate): string {
  return t('ztc.org.workflowGate.headline', 'The workflow “{{name}}” stopped and waits for you', {
    name
  })
}

function failedCheckReason(title: string, prompt: string, t: Translate): string {
  const reason = workflowCheckReason(prompt, t)
  const exhausted = EXHAUSTED_RE.exec(title)
  return exhausted
    ? t('ztc.org.workflowGate.failedRounds', 'Checked {{count}} times, never passed: {{reason}}', {
        count: Number(exhausted[2]),
        reason
      })
    : t('ztc.org.workflowGate.failedOnce', '“{{title}}” did not pass: {{reason}}', {
        title,
        reason
      })
}

/** Null for every other request. */
export function workflowGateAsk(proposal: GateProposal, t: Translate): WorkflowGateAsk | null {
  if (proposal.action !== 'pipeline.gate_approval') {
    return null
  }
  const payload = parsePelagoApprovalPayload(proposal.payloadJson)
  const read = (key: string): string => {
    const value = payload?.[key]
    return typeof value === 'string' ? value.trim() : ''
  }
  const title = read('title')
  const prompt = read('prompt')
  const headline = workflowGateHeadline(proposal.actorBotName, t)
  const rejectedToast = t('ztc.org.workflowGate.stoppedToast', 'The run was stopped.')
  const rejectEffect = t(
    'ztc.org.workflowGate.stopEffect',
    'This run ends here. What is already done stays, and the workflow itself is not changed.'
  )
  const notUsed = NOT_USED_RE.exec(title)
  if (notUsed) {
    const [, named = '', error] = UNUSED_NAMES_RE.exec(prompt) ?? []
    // The operations in brackets are names for programs.
    const names = named.replace(/ \([^)]*\)/g, '')
    const step = notUsed[1] ?? ''
    return {
      kind: 'toolNotUsed',
      headline,
      reason: error
        ? t(
            'ztc.org.workflowGate.toolFailed',
            'The step “{{step}}” had to use {{tools}}, but it did not work: {{error}}',
            { step, tools: names, error }
          )
        : t(
            'ztc.org.workflowGate.toolNotUsed',
            'The step “{{step}}” had to use {{tools}} and did not, not even the second time',
            { step, tools: names }
          ),
      approve: t('ztc.org.workflowGate.tryAgain', 'Try the step again'),
      reject: t('ztc.org.workflowGate.stop', 'Stop this run'),
      approveEffect: t(
        'ztc.org.workflowGate.tryAgainEffect',
        'The employee does this step once more. What was done before it stays.'
      ),
      rejectEffect,
      approvedToast: t('ztc.org.workflowGate.tryAgainToast', 'The step is being done again.'),
      rejectedToast
    }
  }
  // Hosts before this version do not say why it stopped, but they word a failed check in fixed sentences.
  const failed =
    read('pausedReason') === 'gate_escalated' ||
    EXHAUSTED_RE.test(title) ||
    (read('pausedReason') === '' && NOT_PASSED_RE.test(prompt))
  return failed
    ? {
        kind: 'failedCheck',
        headline,
        reason: failedCheckReason(title, prompt, t),
        approve: t('ztc.org.workflowGate.useThis', 'Use this version'),
        reject: t('ztc.org.workflowGate.stop', 'Stop this run'),
        approveEffect: t(
          'ztc.org.workflowGate.useThisEffect',
          'The last version is used although the check did not pass, and the next step begins.'
        ),
        rejectEffect,
        approvedToast: t('ztc.org.workflowGate.useThisToast', 'It goes on with this version.'),
        rejectedToast
      }
    : {
        kind: 'planned',
        headline,
        reason: [title, quotedFactsWords(prompt, t)].filter(Boolean).join(' · '),
        approve: t('ztc.org.workflowGate.agree', 'Agree and go on'),
        reject: t('ztc.org.workflowGate.disagree', 'Disagree and stop'),
        approveEffect: t(
          'ztc.org.workflowGate.agreeEffect',
          'The workflow goes on with its next step.'
        ),
        rejectEffect,
        approvedToast: t('ztc.org.workflowGate.agreeToast', 'The workflow goes on.'),
        rejectedToast
      }
}
