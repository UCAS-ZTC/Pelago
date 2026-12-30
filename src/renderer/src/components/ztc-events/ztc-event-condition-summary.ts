// Says in words when an event rule acts, for the rule cards; the rule editor shows the exact fields.
import type { Translate } from '@/i18n/use-translate'
import { ellipsizeCodeUnits } from '../../../../shared/text/surrogate-safe-text-slice'

export type EventConditionSummary = {
  kind: 'any' | 'never' | 'expr'
  text: string
}

type Names = ReadonlyMap<string, { name: string }>
type Leaf = { path: string; op: string; value?: unknown }

const MAX_DEPTH = 4
const MAX_VALUE_CHARS = 60

const FIELD_WORDS: Readonly<Record<string, string>> = {
  'result.ok': 'success',
  'result.status': 'status',
  'result.score': 'score',
  'result.error': 'error',
  'result.reason': 'reason',
  'result.summary': 'summary',
  'result.outputPreview': 'reply',
  'payload.title': 'task name',
  'payload.automationName': 'scheduled task',
  'payload.pipelineName': 'pipeline',
  'payload.actor.name': 'employee',
  'payload.actor.department': 'department',
  'payload.repoName': 'project',
  source: 'source',
  subject: 'subject'
}

function fieldWords(path: string, t: Translate): string {
  if (Object.hasOwn(FIELD_WORDS, path)) {
    return t(`pelago.events.condition.field.${path.replaceAll('.', '_')}`, FIELD_WORDS[path]!)
  }
  const name = path.split('.').findLast(Boolean) ?? path
  return t('pelago.events.condition.field.other', '"{{name}}"', { name })
}

function valueWords(value: unknown, t: Translate): string {
  if (value === true) {
    return t('pelago.events.condition.yes', 'yes')
  }
  if (value === false) {
    return t('pelago.events.condition.no', 'no')
  }
  if (value === undefined || value === null || value === '') {
    return t('pelago.events.condition.empty', 'empty')
  }
  const words = Array.isArray(value)
    ? value.map((entry) => valueWords(entry, t)).join(', ')
    : typeof value === 'object'
      ? JSON.stringify(value)
      : String(value)
  return ellipsizeCodeUnits(words, MAX_VALUE_CHARS)
}

/** The conditions of Pelago's own rules, said for what they mean. */
function knownLeafWords({ path, op, value }: Leaf, names: Names, t: Translate): string | null {
  if (
    (path === 'payload.delegationHandled' ||
      path === 'payload.automationHandled' ||
      path === 'payload.transientHandled') &&
    op === '!exists'
  ) {
    return t('pelago.events.condition.notHandled', 'nobody has been told yet')
  }
  if (
    path === 'payload.outcome' &&
    op === 'not_in' &&
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((entry) => entry === 'needs_owner' || entry === 'nothing_to_do')
  ) {
    return t('pelago.events.condition.realFailure', 'it is a real failure, not a run without work or one waiting for you')
  }
  if (path === 'payload.botId' && (op === '!=' || op === '=') && typeof value === 'string') {
    const name = names.get(value)?.name
    if (op === '!=') {
      return name
        ? t('pelago.events.condition.notBy', 'not caused by {{name}}', { name })
        : t('pelago.events.condition.notByThem', 'not caused by that employee')
    }
    return name ? t('pelago.events.condition.by', 'caused by {{name}}', { name }) : null
  }
  if (path === 'result.ok' && typeof value === 'boolean' && (op === '=' || op === '!=')) {
    return (op === '=') === value
      ? t('pelago.events.condition.succeeded', 'it succeeded')
      : t('pelago.events.condition.failed', 'it failed')
  }
  return null
}

function leafWords(leaf: Leaf, names: Names, t: Translate): string {
  const known = knownLeafWords(leaf, names, t)
  if (known) {
    return known
  }
  const params = { field: fieldWords(leaf.path, t), value: valueWords(leaf.value, t) }
  switch (leaf.op) {
    case 'exists':
      return t('pelago.events.condition.exists', '{{field}} is present', params)
    case '!exists':
      return t('pelago.events.condition.missing', '{{field}} is missing', params)
    case '=':
      return t('pelago.events.condition.is', '{{field}} is {{value}}', params)
    case '!=':
      return t('pelago.events.condition.isNot', '{{field}} is not {{value}}', params)
    case '<':
      return t('pelago.events.condition.below', '{{field}} is below {{value}}', params)
    case '<=':
      return t('pelago.events.condition.atMost', '{{field}} is {{value}} or less', params)
    case '>':
      return t('pelago.events.condition.above', '{{field}} is above {{value}}', params)
    case '>=':
      return t('pelago.events.condition.atLeast', '{{field}} is {{value}} or more', params)
    case 'in':
      return t('pelago.events.condition.oneOf', '{{field}} is one of: {{value}}', params)
    case 'not_in':
      return t('pelago.events.condition.noneOf', '{{field}} is none of: {{value}}', params)
    case 'contains':
      return t('pelago.events.condition.contains', '{{field}} contains "{{value}}"', params)
    case 'startsWith':
      return t('pelago.events.condition.startsWith', '{{field}} starts with "{{value}}"', params)
    default:
      return t('pelago.events.condition.matches', '{{field}} matches {{value}}', params)
  }
}

function groupWords(
  children: readonly unknown[],
  every: boolean,
  names: Names,
  t: Translate,
  depth: number
): EventConditionSummary {
  if (children.length === 0) {
    return { kind: every ? 'any' : 'never', text: '' }
  }
  const parts = children.map((child) =>
    depth < MAX_DEPTH ? conditionWords(child, names, t, depth + 1) : null
  )
  // `all` with a part that never holds never holds; `any` with a part that always holds always does.
  const deciding = every ? 'never' : 'any'
  if (parts.some((part) => part?.kind === deciding)) {
    return { kind: deciding, text: '' }
  }
  const words = [
    ...new Set(parts.flatMap((part) => (part?.kind === 'expr' ? [part.text] : [])))
  ]
  if (words.length === 0) {
    return { kind: every ? 'any' : 'never', text: '' }
  }
  return {
    kind: 'expr',
    text: words.join(
      every ? t('pelago.events.condition.and', ', and ') : t('pelago.events.condition.or', ', or ')
    )
  }
}

function conditionWords(
  node: unknown,
  names: Names,
  t: Translate,
  depth = 0
): EventConditionSummary {
  if (typeof node === 'object' && node !== null) {
    if ('path' in node && 'op' in node && typeof node.path === 'string' && typeof node.op === 'string') {
      const value = 'value' in node ? node.value : undefined
      return { kind: 'expr', text: leafWords({ path: node.path, op: node.op, value }, names, t) }
    }
    if ('all' in node && Array.isArray(node.all)) {
      return groupWords(node.all, true, names, t, depth)
    }
    if ('any' in node && Array.isArray(node.any)) {
      return groupWords(node.any, false, names, t, depth)
    }
  }
  return { kind: 'never', text: '' }
}

export function summarizeZtcEventCondition(
  cond: unknown,
  names: Names,
  t: Translate
): EventConditionSummary {
  const summary: EventConditionSummary =
    cond === undefined ? { kind: 'any', text: '' } : conditionWords(cond, names, t)
  if (summary.kind === 'any') {
    return { kind: 'any', text: t('pelago.events.flow.alwaysMatch', 'Always') }
  }
  if (summary.kind === 'never') {
    return { kind: 'never', text: t('pelago.events.flow.neverMatch', 'Never') }
  }
  return {
    kind: 'expr',
    text: t('pelago.events.condition.when', 'Only if {{conditions}}', { conditions: summary.text })
  }
}
