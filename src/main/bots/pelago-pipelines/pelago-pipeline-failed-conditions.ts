// Collects which conditions of a json_path check did not hold and what was found, so that the owner can be told.
import type { PelagoPipelineFailedCondition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type {
  ZtcEventCondition,
  ZtcEventConditionLeaf
} from '../../../shared/ztc-events/ztc-event-types'
import { evaluatePipelineJsonCondition, readPipelineEvalPath } from './pelago-pipeline-condition-eval'

const MAX_CONDITIONS = 6
const MAX_VALUE_CHARS = 80

type Scalar = string | number | boolean

const isScalar = (value: unknown): value is Scalar =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

function failedLeaf(
  leaf: ZtcEventConditionLeaf,
  evalRoot: Record<string, unknown>,
  scrub: (raw: string) => string
): PelagoPipelineFailedCondition {
  const short = (value: Scalar): Scalar =>
    typeof value === 'string' ? scrub(value).slice(0, MAX_VALUE_CHARS) : value
  const actual = readPipelineEvalPath(evalRoot, leaf.path)
  const told = isScalar(actual) && String(actual).length <= MAX_VALUE_CHARS ? short(actual) : undefined
  const expected = Array.isArray(leaf.value)
    ? leaf.value.filter(isScalar).slice(0, MAX_CONDITIONS).map(short)
    : isScalar(leaf.value)
      ? short(leaf.value)
      : undefined
  return {
    path: leaf.path,
    op: leaf.op,
    ...(expected === undefined ? {} : { value: expected }),
    ...(told === undefined || told === '' ? {} : { actual: told }),
    ...(actual === undefined || actual === null ? { missing: true as const } : {})
  }
}

/** Every entry had to hold; of several conditions inside one entry, one was enough. */
export function failedPipelineConditions(
  condition: ZtcEventCondition,
  evalRoot: Record<string, unknown>,
  scrub: (raw: string) => string
): PelagoPipelineFailedCondition[][] {
  if (evaluatePipelineJsonCondition(condition, evalRoot)) {
    return []
  }
  if ('all' in condition && Array.isArray(condition.all)) {
    return condition.all
      .flatMap((entry) => failedPipelineConditions(entry as ZtcEventCondition, evalRoot, scrub))
      .slice(0, MAX_CONDITIONS)
  }
  if ('any' in condition && Array.isArray(condition.any)) {
    const choices = condition.any
      .flatMap((entry) => failedPipelineConditions(entry as ZtcEventCondition, evalRoot, scrub).flat())
      .slice(0, MAX_CONDITIONS)
    return choices.length > 0 ? [choices] : []
  }
  return 'path' in condition ? [[failedLeaf(condition, evalRoot, scrub)]] : []
}
