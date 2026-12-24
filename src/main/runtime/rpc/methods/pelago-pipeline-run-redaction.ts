// Scoped redaction helpers for non-owner bot callers of Pelago SOP Pipeline run RPCs.
import type {
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'

export function redactRunForBotCaller(
  run: PelagoPipelineRun,
  canSeeSecrets: boolean
): PelagoPipelineRun {
  if (canSeeSecrets) {
    return run
  }
  const {
    isolatedWorktreeId: _iso,
    isolatedWorktreeBaseCommit: _base,
    folderSnapshot: _snap,
    lastAgentOutput: _lastOut,
    lastFeedback: _lastFb,
    ...safeCursor
  } = run.cursor
  return { ...run, worktreeId: null, input: {}, state: {}, output: null, cursor: safeCursor }
}

export function redactStepsForBotCaller(
  steps: readonly PelagoPipelineStepExecution[],
  callerBotId: string | null,
  canSeeAll: boolean
): PelagoPipelineStepExecution[] {
  if (canSeeAll) {
    return [...steps]
  }
  return steps.map((s) => {
    const isOwn = Boolean(callerBotId && s.botId === callerBotId)
    let safeOutput = isOwn ? s.output : null
    if (safeOutput && typeof safeOutput === 'object' && 'codeDelivery' in safeOutput) {
      const { codeDelivery: _omitted, ...rest } = safeOutput
      safeOutput = rest
    }
    return { ...s, renderedPrompt: null, output: safeOutput }
  })
}
