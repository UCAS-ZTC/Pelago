// What a rule did with an event, in words. The records keep the short English and codes the host wrote.
import type { Translate } from '@/i18n/use-translate'
import { currentShippedRuleText } from '../../../../shared/ztc-events/pelago-shipped-rule-words'
import type { ZtcEventDispatchRecord } from '../../../../shared/ztc-events/ztc-event-types'
import { readableEventError } from './ztc-event-row-text'

type Words = (match: RegExpExecArray, t: Translate) => string

const SUMMARIES: readonly (readonly [RegExp, Words])[] = [
  [
    /^emergency_stop$/,
    (_match, t) =>
      t('ztc.events.did.emergencyStop', 'Skipped because all automatic runs were stopped.')
  ],
  [
    /^duty_waits$/,
    (_match, t) =>
      t('ztc.events.did.dutyWaits', 'Nobody could deal with it at that moment. It goes out again as soon as things work.')
  ],
  [
    /^own_failure$/,
    (_match, t) =>
      t('ztc.events.did.ownFailure', 'This employee had the problem, so they were not asked to look into it.')
  ],
  [
    /^cycle_detected$/,
    (_match, t) => t('ztc.events.did.alreadyDone', 'This rule already ran for the same event.')
  ],
  [
    /^cooldown_active \((\d+)ms\)/,
    (match, t) =>
      t('ztc.events.did.justDone', 'This rule ran less than {{seconds}} seconds ago, so it did nothing this time. To run it anyway, choose Run again.', {
        seconds: Math.round(Number(match[1]) / 1000)
      })
  ],
  [
    /^max_depth_exceeded/,
    (_match, t) => t('ztc.events.did.tooManySteps', 'Too many rules started each other, so Pelago stopped here.')
  ],
  [/^Sent to ([\s\S]+) chat \(\S+\)$/, (match, t) => t('ztc.events.did.sent', 'Sent to the chat of {{name}}.', { name: match[1] })],
  [
    /^Started chat \S+ for bot ([\s\S]+)$/,
    (match, t) => t('ztc.events.did.newChat', 'Started a new chat with {{name}}.', { name: match[1] })
  ],
  [/^Patched card "/, (_match, t) => t('ztc.events.did.chart', 'The chart has the new figure.')],
  [/^Upserted card "/, (_match, t) => t('ztc.events.did.card', 'The card is up to date.')],
  [/^Triggered automation /, (_match, t) => t('ztc.events.did.automation', 'The scheduled task was started.')],
  [/^Emitted chained event "/, (_match, t) => t('ztc.events.did.event', 'A new event was sent.')],
  [
    /^Command exited 0 \(([\s\S]*)\)$/,
    (match, t) =>
      match[1]
        ? t('ztc.events.did.commandOutput', 'The command finished: {{output}}', { output: match[1] })
        : t('ztc.events.did.command', 'The command finished.')
  ],
  // The warning, if any, has its own line.
  [/^Started pipeline "/, (_match, t) => t('ztc.events.did.pipeline', 'The workflow was started.')]
]

const ERRORS: readonly (readonly [RegExp, Words])[] = [
  [
    /^Automation not found/,
    (_match, t) => t('ztc.events.did.taskGone', 'That scheduled task is no longer here. Choose another one in the rule.')
  ],
  [
    /^Pipeline not found/,
    (_match, t) => t('ztc.events.did.workflowGone', 'That workflow is no longer here. Choose another one in the rule.')
  ],
  [
    /^Card "[\s\S]+" has no chart yet\./,
    (_match, t) =>
      t('ztc.events.did.noChart', 'That card has no chart yet. Ask an employee to add one, or choose another card in the rule.')
  ],
  [
    /^Target bot not found: /,
    (_match, t) => t('ztc.events.did.employeeGone', 'That employee is no longer here. Choose another one in the rule.')
  ],
  [
    /^Target bot "([\s\S]+)" is paused\.$/,
    (match, t) => t('ztc.events.did.employeePaused', '{{name}} is paused and was not asked.', { name: match[1] })
  ]
]

function firstWords(
  table: readonly (readonly [RegExp, Words])[],
  text: string,
  t: Translate
): string | null {
  for (const [pattern, words] of table) {
    const match = pattern.exec(text)
    if (match) {
      return words(match, t)
    }
  }
  return null
}

export function dispatchSummaryWords(summary: string, t: Translate): string {
  return firstWords(SUMMARIES, summary.trim(), t) ?? summary
}

export function dispatchErrorWords(error: string, t: Translate): string {
  return firstWords(ERRORS, error.trim(), t) ?? readableEventError(error, t)
}

/** "Rule → action"; a rule Pelago stopped has no action to name. */
export function dispatchTitle(
  dispatch: Pick<ZtcEventDispatchRecord, 'ruleName' | 'routeName' | 'ruleId' | 'actionKind'>,
  t: Translate
): string {
  if (dispatch.actionKind !== 'guard') {
    return `${currentShippedRuleText(dispatch.ruleName)} \u2192 ${currentShippedRuleText(dispatch.routeName)}`
  }
  return dispatch.ruleId === 'global'
    ? t('ztc.events.did.allRules', 'All rules')
    : currentShippedRuleText(dispatch.ruleName)
}
