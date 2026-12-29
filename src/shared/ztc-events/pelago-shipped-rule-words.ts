// The words Pelago's ready-made event rules were saved with, in every version so far, and what they say now.
// A saved rule keeps the words of its day. A text that is exactly one of those was never edited, so people may
// read the current one; any other text is the owner's.
import type { ZtcEventRoute, ZtcEventRule } from './ztc-event-types'
import SHIPPED from './pelago-shipped-rule-words.json'

/** Each row: the current text, then every older text it replaces, all in one language. */
const CURRENT_BY_OLD = new Map(
  SHIPPED.flatMap(([current, ...older]) => older.map((old) => [old, current!] as const))
)

export function currentShippedRuleText(text: string): string {
  return CURRENT_BY_OLD.get(text) ?? text
}

function currentRoute(route: ZtcEventRoute): ZtcEventRoute {
  const { action } = route
  const name = currentShippedRuleText(route.name)
  if (action.kind === 'wake_bot') {
    return {
      ...route,
      name,
      action: { ...action, promptTemplate: currentShippedRuleText(action.promptTemplate) }
    }
  }
  if (action.kind === 'upsert_card') {
    return {
      ...route,
      name,
      action: {
        ...action,
        titleTemplate: currentShippedRuleText(action.titleTemplate),
        markdownTemplate: currentShippedRuleText(action.markdownTemplate),
        ...(action.subtitleTemplate === undefined
          ? {}
          : { subtitleTemplate: currentShippedRuleText(action.subtitleTemplate) })
      }
    }
  }
  return { ...route, name }
}

type RuleWords = Pick<ZtcEventRule, 'name' | 'description' | 'routes'>

/**
 * The rule with today's words where it still has an older version's; null when there is nothing to change. A rule
 * whose name or description was edited is the owner's and keeps every word.
 */
export function withCurrentShippedWords<T extends RuleWords>(rule: T): T | null {
  const name = currentShippedRuleText(rule.name)
  const description =
    rule.description === undefined ? undefined : currentShippedRuleText(rule.description)
  const shipped = (text: string): boolean => CURRENT_BY_OLD.has(text) || CURRENT.has(text)
  if (!shipped(rule.name) || (rule.description && !shipped(rule.description))) {
    return null
  }
  const next: T = { ...rule, name, routes: rule.routes.map(currentRoute) }
  if (description !== undefined) {
    next.description = description
  }
  return JSON.stringify(next) === JSON.stringify(rule) ? null : next
}

const CURRENT = new Set(SHIPPED.map(([current]) => current!))
