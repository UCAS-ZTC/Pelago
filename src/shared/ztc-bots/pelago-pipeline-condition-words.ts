// Says in plain words which conditions of a check on a step's result did not hold.
import type { ZtcEventPredicateOp } from '../ztc-events/ztc-event-types'
import type { MessageTranslate } from './pelago-message-translate'
import { joinCheckWords, percentWords } from './pelago-pipeline-source-check-words'
import type { PelagoPipelineFailedCondition } from './pelago-pipeline-run-contract'

const FLAG_NAME_RE = /^(?:ok|pass|passed|approved|success|valid)$/i
const OWN_ROOTS = new Set(['input', 'state', 'prev', 'output', 'workspace'])

/** The name the owner gave a field, without the path in front of it; what Pelago itself counts is said in words. */
export function checkedFieldWords(t: MessageTranslate, rawPath: string): string {
  const segments = rawPath
    .trim()
    .replace(/^\$\./, '')
    .split('.')
    .filter(Boolean)
  const [root = '', second = ''] = segments
  if (root === 'verification') {
    switch (second) {
      case 'groundingRate':
        return t('pelago.pipelines.checkFail.fieldShare', 'the share of claims that match the source')
      case 'ungroundedCount':
        return t(
          'pelago.pipelines.checkFail.fieldUngrounded',
          'the number of claims that do not match the source'
        )
      case 'groundedCount':
      case 'exactCount':
      case 'fuzzyCount':
        return t('pelago.pipelines.checkFail.fieldGrounded', 'the number of claims that match the source')
      case 'totalClaims':
        return t('pelago.pipelines.checkFail.fieldClaims', 'the number of claims')
      default:
        return t('pelago.pipelines.checkFail.fieldSourceCheck', 'the result of the source check')
    }
  }
  if (root === 'loop' && second === 'iteration') {
    return t('pelago.pipelines.checkFail.fieldRound', 'the round')
  }
  const own = segments.slice(root === 'steps' ? 2 : OWN_ROOTS.has(root) ? 1 : 0)
  const name = own.join('.')
  if (!name || name === 'summary' || name === 'text') {
    return t('pelago.pipelines.checkFail.fieldResult', 'the result')
  }
  return FLAG_NAME_RE.test(name)
    ? t('pelago.pipelines.checkFail.fieldPassed', 'whether it passed')
    : t('pelago.pipelines.checkFail.fieldOwn', '“{{name}}”', { name })
}

function verdictWords(t: MessageTranslate, verdict: string): string {
  switch (verdict) {
    case 'verified':
      return t('pelago.evidence.badgeVerified', 'Verified{{ratio}}', { ratio: '' })
    case 'partial':
      return t('pelago.evidence.badgePartial', 'Partial{{ratio}}', { ratio: '' })
    case 'ungrounded':
      return t('pelago.evidence.badgeUngrounded', 'Not in the source{{ratio}}', { ratio: '' })
    default:
      return t('pelago.evidence.badgeUnverified', 'Unverified')
  }
}

function valueWords(t: MessageTranslate, value: unknown, path: string): string {
  if (Array.isArray(value)) {
    return value.map((entry) => valueWords(t, entry, path)).join(', ')
  }
  if (typeof value === 'boolean') {
    return value
      ? t('pelago.pipelines.checkFail.yes', 'yes')
      : t('pelago.pipelines.checkFail.no', 'no')
  }
  if (typeof value === 'number' && path.endsWith('verification.groundingRate')) {
    return `${percentWords(value)}%`
  }
  return path.endsWith('verification.verdict')
    ? verdictWords(t, String(value ?? ''))
    : String(value ?? '')
}

function ruleWords(
  t: MessageTranslate,
  op: ZtcEventPredicateOp,
  words: { field: string; value: string }
): string {
  switch (op) {
    case '=':
      return t('pelago.pipelines.checkFail.equal', '{{field}} must be “{{value}}”', words)
    case '!=':
      return t('pelago.pipelines.checkFail.notEqual', '{{field}} must not be “{{value}}”', words)
    case 'in':
      return t('pelago.pipelines.checkFail.oneOf', '{{field}} must be one of these: {{value}}', words)
    case 'not_in':
      return t('pelago.pipelines.checkFail.noneOf', '{{field}} must be none of these: {{value}}', words)
    case 'contains':
      return t('pelago.pipelines.checkFail.contains', '{{field}} must contain “{{value}}”', words)
    case 'startsWith':
      return t('pelago.pipelines.checkFail.startsWith', '{{field}} must start with “{{value}}”', words)
    case 'matches':
      return t('pelago.pipelines.checkFail.form', '{{field}} does not have the required form', {
        field: words.field
      })
    case '>':
      return t('pelago.pipelines.checkFail.more', '{{field}} must be more than {{value}}', words)
    case '>=':
      return t('pelago.pipelines.checkFail.atLeast', '{{field}} must be at least {{value}}', words)
    case '<':
      return t('pelago.pipelines.checkFail.less', '{{field}} must be less than {{value}}', words)
    case '<=':
      return t('pelago.pipelines.checkFail.atMost', '{{field}} must be at most {{value}}', words)
    case 'exists':
      return t('pelago.pipelines.checkFail.missing', '{{field}} is missing', { field: words.field })
    case '!exists':
      return t('pelago.pipelines.checkFail.mustBeEmpty', '{{field}} must be empty', {
        field: words.field
      })
  }
}

function conditionWords(t: MessageTranslate, failed: PelagoPipelineFailedCondition): string {
  const lastName = failed.path.split('.').at(-1) ?? ''
  if (failed.op === '=' && failed.value === true && FLAG_NAME_RE.test(lastName)) {
    return t('pelago.pipelines.checkFail.notPassed', 'it was not marked as passed')
  }
  const field = checkedFieldWords(t, failed.path)
  if (failed.missing) {
    return ruleWords(t, 'exists', { field, value: '' })
  }
  const rule = ruleWords(t, failed.op, { field, value: valueWords(t, failed.value, failed.path) })
  return failed.actual === undefined || failed.op === '!=' || failed.op === 'exists'
    ? rule
    : t('pelago.pipelines.checkFail.butIs', '{{rule}} (it is {{actual}})', {
        rule,
        actual: valueWords(t, failed.actual, failed.path)
      })
}

/** Every entry had to hold; of several conditions inside one entry, one was enough. */
export function failedConditionsWords(
  t: MessageTranslate,
  failed: readonly (readonly PelagoPipelineFailedCondition[])[]
): string {
  return joinCheckWords(
    t,
    failed.map((choices) => {
      const words = joinCheckWords(
        t,
        choices.map((choice) => conditionWords(t, choice))
      )
      return choices.length > 1
        ? t('pelago.pipelines.checkFail.anyOf', 'at least one of these is needed: {{list}}', {
            list: words
          })
        : words
    })
  )
}
