// Shared 0-token JSON-path normalization and condition resolution against pipeline evalRoot.
import type {
  ZtcEventCondition,
  ZtcEventConditionLeaf
} from '../../../shared/ztc-events/ztc-event-types'
import {
  FORBIDDEN_JSON_KEYS,
  evaluateJsonCondition,
  readSafeJsonPath
} from '../../../shared/ztc-events/ztc-json-path-evaluator'

export const RESERVED_EVAL_ROOT_KEYS = new Set([
  'input',
  'state',
  'steps',
  'prev',
  'output',
  'verification',
  'loop',
  'workspace'
])

/** Strips optional leading JSONPath root prefix (`$.`) and surrounding whitespace. */
export function normalizePipelineEvalPath(rawPath: string): string {
  const trimmed = rawPath.trim()
  if (trimmed.startsWith('$.')) {
    return trimmed.slice(2).trim()
  }
  return trimmed
}

/**
 * Resolves a pipeline condition or required-key path against `evalRoot`:
 * 1. Strips optional leading `$.` JSONPath prefix.
 * 2. Uses direct path when present on `evalRoot` (e.g. `prev.x`, `output.x`, `input.x`, `steps.s1.x`).
 * 3. For non-reserved bare or nested paths (e.g. `readyForFix`, `nested.score`), falls back to
 *    `prev.<path>` then `output.<path>` so `requiredKeys`, `json_path` gates, `branch`, and `loop.exitWhen`
 *    share identical path-resolution semantics.
 */
export function resolvePipelineEvalPath(
  evalRoot: Record<string, unknown>,
  rawPath: string
): string {
  const path = normalizePipelineEvalPath(rawPath)
  if (!path) {
    return ''
  }
  if (readSafeJsonPath(evalRoot, path) !== undefined) {
    return path
  }
  const firstSegment = path.split('.').find(Boolean)
  if (
    !firstSegment ||
    RESERVED_EVAL_ROOT_KEYS.has(firstSegment) ||
    FORBIDDEN_JSON_KEYS.has(firstSegment)
  ) {
    return path
  }
  const prevPath = `prev.${path}`
  if (readSafeJsonPath(evalRoot, prevPath) !== undefined) {
    return prevPath
  }
  const outputPath = `output.${path}`
  if (readSafeJsonPath(evalRoot, outputPath) !== undefined) {
    return outputPath
  }
  return path
}

/** Reads a value from `evalRoot` using the unified pipeline path resolver. */
export function readPipelineEvalPath(
  evalRoot: Record<string, unknown>,
  rawPath: string
): unknown {
  const resolved = resolvePipelineEvalPath(evalRoot, rawPath)
  return resolved ? readSafeJsonPath(evalRoot, resolved) : undefined
}

type NestedConditionEntry =
  | ZtcEventConditionLeaf
  | { all?: ZtcEventConditionLeaf[]; any?: ZtcEventConditionLeaf[] }

function resolveLeaf(
  leaf: ZtcEventConditionLeaf,
  evalRoot: Record<string, unknown>
): ZtcEventConditionLeaf {
  const resolvedPath = resolvePipelineEvalPath(evalRoot, leaf.path)
  return resolvedPath === leaf.path ? leaf : { ...leaf, path: resolvedPath }
}

function resolveNestedEntry(
  entry: NestedConditionEntry,
  evalRoot: Record<string, unknown>
): NestedConditionEntry {
  if ('path' in entry && 'op' in entry) {
    return resolveLeaf(entry, evalRoot)
  }
  return {
    ...(Array.isArray(entry.all)
      ? { all: entry.all.map((leaf) => resolveLeaf(leaf, evalRoot)) }
      : {}),
    ...(Array.isArray(entry.any)
      ? { any: entry.any.map((leaf) => resolveLeaf(leaf, evalRoot)) }
      : {})
  }
}

/** Rewrites every leaf path in a `ZtcEventCondition` using `resolvePipelineEvalPath`. */
export function resolvePipelineConditionForEvalRoot(
  condition: ZtcEventCondition,
  evalRoot: Record<string, unknown>
): ZtcEventCondition {
  if ('all' in condition && Array.isArray(condition.all)) {
    return { all: condition.all.map((entry) => resolveNestedEntry(entry, evalRoot)) }
  }
  if ('any' in condition && Array.isArray(condition.any)) {
    return { any: condition.any.map((entry) => resolveNestedEntry(entry, evalRoot)) }
  }
  if ('path' in condition && 'op' in condition) {
    return resolveLeaf(condition, evalRoot)
  }
  return condition
}

/** Evaluates a 0-token pipeline JSON condition with symmetric bare-key and `$.` path resolution. */
export function evaluatePipelineJsonCondition(
  condition: ZtcEventCondition | undefined,
  evalRoot: Record<string, unknown>
): boolean {
  if (!condition) {
    return true
  }
  return evaluateJsonCondition(resolvePipelineConditionForEvalRoot(condition, evalRoot), evalRoot)
}
