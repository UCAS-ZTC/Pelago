// Pure AST extractor for `{{input.<key>}}` runtime variables in Pelago SOP Pipelines (0 deps, linear regex, depth-capped).
import { isSafeNodeId } from './pelago-pipeline-leaf-schemas'
import type { PelagoPipelineNode } from './pelago-pipeline-contract'
import type { ZtcEventCondition } from '../ztc-events/ztc-event-types'

export type PelagoPipelineInputVarKind = 'text' | 'filePath' | 'multiline'

export type PelagoPipelineInputVarSpec = {
  key: string
  kind: PelagoPipelineInputVarKind
  defaultValue: string
  fromTemplate: boolean
}

const MAX_AST_WALK_DEPTH = 16
const MAX_UNKNOWN_TREE_NODES = 512
// Strictly linear (no overlapping \s* / [^}]* quantifiers) to eliminate quadratic ReDoS.
const INPUT_TEMPLATE_RE =
  /\{\{[ \t]{0,8}input\.([A-Za-z0-9_-]{1,64})(?:\.[A-Za-z0-9_.-]{1,128})?[ \t]{0,8}\}\}/g
const INPUT_PATH_PREFIX_RE = /^input\.([A-Za-z0-9_-]{1,64})(?:\.|$)/
const FILE_KEY_RE = /(?:^|[_-])(?:file|filepath|path|sourcefile|sourcepath|pdf|csv|tsv|doc)$/i
const MULTILINE_KEY_RE = /(?:^|[_-])(?:sourcetext|text|content|body|notes|markdown|diff|logs)$/i

function inferKind(key: string, hint?: PelagoPipelineInputVarKind): PelagoPipelineInputVarKind {
  if (hint === 'filePath') {
    return 'filePath'
  }
  if (MULTILINE_KEY_RE.test(key) || hint === 'multiline') {
    return 'multiline'
  }
  if (FILE_KEY_RE.test(key) || /File$|Path$/.test(key)) {
    return 'filePath'
  }
  return 'text'
}

function mergeKind(
  prev: PelagoPipelineInputVarKind,
  next: PelagoPipelineInputVarKind
): PelagoPipelineInputVarKind {
  if (prev === 'filePath' || next === 'filePath') {
    return 'filePath'
  }
  if (prev === 'multiline' || next === 'multiline') {
    return 'multiline'
  }
  return 'text'
}

type DiscoveryMap = Map<string, { kind: PelagoPipelineInputVarKind; fromTemplate: boolean }>

function recordKey(
  map: DiscoveryMap,
  key: string,
  hint?: PelagoPipelineInputVarKind,
  fromTemplate = true
): void {
  if (!key || !isSafeNodeId(key)) {
    return
  }
  const inferred = inferKind(key, hint)
  const existing = map.get(key)
  if (existing) {
    existing.kind = mergeKind(existing.kind, inferred)
    if (fromTemplate) {
      existing.fromTemplate = true
    }
    return
  }
  map.set(key, { kind: inferred, fromTemplate })
}

function scanTemplateString(
  text: string | undefined,
  map: DiscoveryMap,
  hint?: PelagoPipelineInputVarKind
): void {
  if (!text) {
    return
  }
  INPUT_TEMPLATE_RE.lastIndex = 0
  for (const match of text.matchAll(INPUT_TEMPLATE_RE)) {
    const key = match[1]
    if (key) {
      recordKey(map, key, hint, true)
    }
  }
}

function scanUnknownTemplateTree(
  value: unknown,
  map: DiscoveryMap,
  budget: { remaining: number },
  depth = 0
): void {
  if (depth > 8 || budget.remaining <= 0 || value == null) {
    return
  }
  budget.remaining -= 1
  if (typeof value === 'string') {
    scanTemplateString(value, map)
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (budget.remaining <= 0) {
        break
      }
      scanUnknownTemplateTree(item, map, budget, depth + 1)
    }
    return
  }
  if (typeof value === 'object') {
    for (const val of Object.values(value)) {
      if (budget.remaining <= 0) {
        break
      }
      scanUnknownTemplateTree(val, map, budget, depth + 1)
    }
  }
}

function scanCondition(
  cond: ZtcEventCondition | { all?: readonly unknown[]; any?: readonly unknown[] } | undefined,
  map: DiscoveryMap,
  depth = 0
): void {
  if (!cond || typeof cond !== 'object' || depth > MAX_AST_WALK_DEPTH) {
    return
  }
  if ('all' in cond && Array.isArray(cond.all)) {
    for (const c of cond.all) {
      scanCondition(c as ZtcEventCondition | undefined, map, depth + 1)
    }
    return
  }
  if ('any' in cond && Array.isArray(cond.any)) {
    for (const c of cond.any) {
      scanCondition(c as ZtcEventCondition | undefined, map, depth + 1)
    }
    return
  }
  if ('path' in cond && typeof cond.path === 'string') {
    const match = INPUT_PATH_PREFIX_RE.exec(cond.path.trim())
    if (match?.[1]) {
      recordKey(map, match[1], undefined, true)
    }
  }
}

function walkNode(
  node: PelagoPipelineNode,
  map: DiscoveryMap,
  budget: { remaining: number },
  depth = 0
): void {
  if (depth > MAX_AST_WALK_DEPTH) {
    return
  }
  if (node.kind === 'agent_step') {
    scanTemplateString(node.promptTemplate, map)
    scanTemplateString(node.extractConfig?.filePathTemplate, map, 'filePath')
    scanTemplateString(node.extractConfig?.textTemplate, map, 'multiline')
    scanTemplateString(node.extractConfig?.instructions, map)
    for (const sink of node.sinks ?? []) {
      scanUnknownTemplateTree(sink, map, budget)
    }
    return
  }
  if (node.kind === 'remote_agent_step') {
    scanTemplateString(node.promptTemplate, map)
    scanTemplateString(node.verifyAgainstSourcePathTemplate, map, 'filePath')
    scanUnknownTemplateTree(node.inputTemplate, map, budget)
    for (const sink of node.sinks ?? []) {
      scanUnknownTemplateTree(sink, map, budget)
    }
    return
  }
  if (node.kind === 'gate_step') {
    scanTemplateString(node.feedbackTemplate, map)
    if (node.gate.kind === 'shell') {
      if (node.gate.commandMode === 'auto_test') {
        const overrideKey = node.gate.commandOverrideInputKey?.trim() || 'testCommand'
        recordKey(map, overrideKey, 'text', true)
      } else {
        scanTemplateString(node.gate.command, map)
      }
      scanTemplateString(node.gate.cwd, map, 'filePath')
    } else if (node.gate.kind === 'human_approval') {
      scanTemplateString(node.gate.title, map)
      scanTemplateString(node.gate.promptTemplate, map)
    } else if (node.gate.kind === 'json_path') {
      scanCondition(node.gate.condition, map, depth + 1)
      for (const reqKey of node.gate.requiredKeys ?? []) {
        const match = INPUT_PATH_PREFIX_RE.exec(reqKey.trim())
        if (match?.[1]) {
          recordKey(map, match[1], undefined, true)
        }
      }
    }
    return
  }
  if (node.kind === 'subpipeline') {
    scanUnknownTemplateTree(node.inputTemplate, map, budget)
    return
  }
  if (node.kind === 'sequence') {
    node.steps.forEach((s) => walkNode(s, map, budget, depth + 1))
  } else if (node.kind === 'parallel') {
    node.branches.forEach((b) => walkNode(b, map, budget, depth + 1))
  } else if (node.kind === 'loop') {
    scanCondition(node.exitWhen, map, depth + 1)
    node.body.forEach((b) => walkNode(b, map, budget, depth + 1))
  } else if (node.kind === 'branch') {
    scanCondition(node.when, map, depth + 1)
    node.thenSteps.forEach((s) => walkNode(s, map, budget, depth + 1))
    node.elseSteps?.forEach((s) => walkNode(s, map, budget, depth + 1))
  }
}

function stringifyDefaultValue(value: unknown): string {
  if (value === undefined || value === null) {
    return ''
  }
  if (typeof value === 'string') {
    return value
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  try {
    return JSON.stringify(value)
  } catch {
    return ''
  }
}

/** Extracts all `{{input.<key>}}` variables referenced by a pipeline AST, merged with `defaultState`. */
export function extractPipelineInputVariables(
  rootNode: PelagoPipelineNode,
  defaultState?: Readonly<Record<string, unknown>>
): PelagoPipelineInputVarSpec[] {
  const discovered: DiscoveryMap = new Map()
  walkNode(rootNode, discovered, { remaining: MAX_UNKNOWN_TREE_NODES })
  if (defaultState) {
    for (const key of Object.keys(defaultState)) {
      recordKey(discovered, key, undefined, false)
    }
  }
  return [...discovered.entries()].map(([key, meta]) => ({
    key,
    kind: meta.kind,
    defaultValue:
      defaultState && Object.hasOwn(defaultState, key)
        ? stringifyDefaultValue(defaultState[key])
        : '',
    fromTemplate: meta.fromTemplate
  }))
}

/** Builds a prototype-safe run `input` record from user form drafts, preserving typed defaults & explicit clears. */
export function buildPipelineRunInputRecord(
  vars: readonly PelagoPipelineInputVarSpec[],
  drafts: Readonly<Record<string, string>>,
  defaultState?: Readonly<Record<string, unknown>>
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const spec of vars) {
    if (!isSafeNodeId(spec.key)) {
      continue
    }
    const raw = drafts[spec.key] ?? spec.defaultValue
    const hasDefault = Boolean(defaultState && Object.hasOwn(defaultState, spec.key))
    const defaultText = hasDefault ? stringifyDefaultValue(defaultState![spec.key]) : ''
    if (hasDefault && raw === defaultText) {
      out[spec.key] = defaultState![spec.key]
      continue
    }
    const trimmed = spec.kind === 'multiline' ? raw : raw.trim()
    if (trimmed !== '') {
      out[spec.key] = trimmed
    } else if (hasDefault && defaultText !== '') {
      // Explicitly pass empty string so backend defaultState fallback does not resurrect a cleared field.
      out[spec.key] = ''
    }
  }
  return out
}
