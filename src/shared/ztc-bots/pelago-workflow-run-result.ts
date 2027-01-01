// What a run of a workflow came to: the answer of its last step, and the files its steps made.
import type { PelagoPipelineStepExecution } from './pelago-pipeline-contract'
import { filePathsNamedIn } from './pelago-workflow-file-paths'

const MAX_FILES = 8
const ABSOLUTE_PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\|\/)/

function listed(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter(
        (entry): entry is string => typeof entry === 'string' && ABSOLUTE_PATH_RE.test(entry)
      )
    : []
}

export function filesOfRun(steps: readonly PelagoPipelineStepExecution[]): string[] {
  const files = steps
    .filter((step) => step.nodeKind === 'agent_step' && step.status === 'completed')
    .flatMap(({ output }) => [
      ...listed(output?.deliverablePaths),
      ...listed(output?.files),
      ...(typeof output?.summary === 'string' ? filePathsNamedIn(output.summary) : [])
    ])
  return [...new Set(files)].slice(0, MAX_FILES)
}

/** A reviewer's answer is a verdict about the work, not the work. */
export const resultStepOf = (
  steps: readonly PelagoPipelineStepExecution[]
): PelagoPipelineStepExecution | undefined =>
  steps.findLast(
    (step) => step.nodeKind === 'agent_step' && step.status === 'completed' && step.output?.passed === undefined
  )
