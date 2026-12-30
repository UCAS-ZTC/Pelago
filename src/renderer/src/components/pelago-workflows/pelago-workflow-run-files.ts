// The files a run made: those its steps list, and those their answers name with a full path.
import type { PelagoPipelineStepExecution } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { filePathsNamedIn } from '../../../../shared/ztc-bots/pelago-workflow-file-paths'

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
