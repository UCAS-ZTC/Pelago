// Pure condition summary formatter for visual event rule flow cards (surrogate-safe, handles empty any/all accurately).
import type { Translate } from '@/i18n/use-translate'
import { ellipsizeCodeUnits } from '../../../../shared/text/surrogate-safe-text-slice'

export type EventConditionSummary = {
  kind: 'any' | 'never' | 'expr'
  display: string
  full: string
}

function formatValueFull(val: unknown): string {
  if (val === undefined) {
    return 'undefined'
  }
  if (val === null) {
    return 'null'
  }
  if (typeof val === 'string') {
    return val.length === 0 ? '""' : val
  }
  if (typeof val === 'number' || typeof val === 'boolean') {
    return String(val)
  }
  try {
    return JSON.stringify(val) ?? ''
  } catch {
    return '[object]'
  }
}

function summarizeLeaf(leaf: { path: string; op: string; value?: unknown }): {
  display: string
  full: string
} {
  if (leaf.op === 'exists' || leaf.op === '!exists') {
    return {
      full: `${leaf.path} ${leaf.op}`,
      display: `${ellipsizeCodeUnits(leaf.path, 22)} ${leaf.op}`
    }
  }
  const valFull = formatValueFull(leaf.value)
  return {
    full: `${leaf.path} ${leaf.op} ${valFull}`,
    display: `${ellipsizeCodeUnits(leaf.path, 20)} ${leaf.op} ${ellipsizeCodeUnits(valFull, 18)}`
  }
}

function summarizeNode(node: unknown, depth = 0): EventConditionSummary | null {
  if (typeof node !== 'object' || node === null) {
    return null
  }
  const pathVal = 'path' in node ? node.path : undefined
  const opVal = 'op' in node ? node.op : undefined
  if (typeof pathVal === 'string' && typeof opVal === 'string') {
    const value = 'value' in node ? node.value : undefined
    return { kind: 'expr', ...summarizeLeaf({ path: pathVal, op: opVal, value }) }
  }
  const allVal = 'all' in node ? node.all : undefined
  if (Array.isArray(allVal)) {
    if (allVal.length === 0) {
      return { kind: 'any', display: '', full: '' }
    }
    const valid = allVal
      .map((child) => (depth < 4 ? summarizeNode(child, depth + 1) : null))
      .filter((entry): entry is EventConditionSummary => entry !== null)
    if (valid.length === 0) {
      return { kind: 'never', display: '', full: '' }
    }
    const first = valid[0]!
    return valid.length === 1
      ? first
      : {
          kind: 'expr',
          display: `${first.display} && +${valid.length - 1}`,
          full: valid.map((v) => v.full || v.kind).join(' && ')
        }
  }
  const anyVal = 'any' in node ? node.any : undefined
  if (Array.isArray(anyVal)) {
    const valid = anyVal
      .map((child) => (depth < 4 ? summarizeNode(child, depth + 1) : null))
      .filter((entry): entry is EventConditionSummary => entry !== null)
    if (anyVal.length === 0 || valid.length === 0) {
      return { kind: 'never', display: '', full: '' }
    }
    const first = valid[0]!
    return valid.length === 1
      ? first
      : {
          kind: 'expr',
          display: `${first.display} || +${valid.length - 1}`,
          full: valid.map((v) => v.full || v.kind).join(' || ')
        }
  }
  return { kind: 'never', display: '', full: '' }
}

export function summarizeZtcEventCondition(cond: unknown, t: Translate): EventConditionSummary {
  if (cond === undefined) {
    const text = t('pelago.events.flow.alwaysMatch', 'Any payload')
    return { kind: 'any', display: text, full: text }
  }
  const parsed = summarizeNode(cond)
  if (!parsed || parsed.kind === 'never') {
    const text = t('pelago.events.flow.neverMatch', 'Never matches')
    return { kind: 'never', display: text, full: text }
  }
  if (parsed.kind === 'any') {
    const text = t('pelago.events.flow.alwaysMatch', 'Any payload')
    return { kind: 'any', display: text, full: text }
  }
  return parsed
}
