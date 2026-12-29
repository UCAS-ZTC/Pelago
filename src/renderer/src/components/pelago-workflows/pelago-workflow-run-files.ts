// The files a run made: those its steps list, and those their answers name with a full path.
import type { PelagoPipelineStepExecution } from '../../../../shared/ztc-bots/pelago-pipeline-contract'

const MAX_FILES = 8
const ABSOLUTE_PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\|\/)/
/** A full path with an extension, up to the first character no file name has. */
const NAMED_PATH_RE =
  /(?:[a-z]:[\\/][^\r\n"'\x60<>|?*]*?|(?<![\w:/.])\/(?:[^\s"'\x60<>|?*/]+\/)*[^\s"'\x60<>|?*/]*?)\.[a-z0-9]{1,8}(?![\w.])/gi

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
      ...(typeof output?.summary === 'string' ? (output.summary.match(NAMED_PATH_RE) ?? []) : [])
    ])
  return [...new Set(files)].slice(0, MAX_FILES)
}
