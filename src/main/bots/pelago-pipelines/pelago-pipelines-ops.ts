// Bots DB worker operation table for PelagoPipelinesStore (off-main-thread SQLite access).
import { join } from 'node:path'
import type { PelagoPipelinesStore } from './pelago-pipelines-store'

export const PELAGO_PIPELINES_OPS = [
  'listDefinitions',
  'getDefinition',
  'upsertDefinition',
  'upsertDefinitionsAtomic',
  'toggleDefinition',
  'setDefinitionSchedule',
  'deleteDefinition',
  'getDefinitionForRun',
  'listDrafts',
  'getDraft',
  'saveDraft',
  'getApprovalForRun',
  'getConfirmation',
  'getDraftGrants',
  'confirmDraft',
  'undoConfirmDraft',
  'discardDraft',
  'endDraftsOfBot',
  'createRun',
  'claimCronSlot',
  'createScheduledRun',
  'getRun',
  'listRuns',
  'listRunsPage',
  'listRunsKeyset',
  'queryBriefingRuns',
  'readApprovalDeadlines',
  'countActiveRuns',
  'listRecoverableRuns',
  'hasActiveRunForSession',
  'updateRunState',
  'commitRunTransition',
  'requestRunPause',
  'saveStepExecution',
  'updateStepExecutionStatus',
  'getStepExecution',
  'listStepExecutions',
  'findStepExecutionByDelegation',
  'findActiveStepExecutionBySession',
  'findLatestStepExecutionBySession',
  'listStoppedStepChats',
  'findActiveStepExecutionBySessionAndRun',
  'settleActiveStepsForRun',
  'appendTrajectory',
  'listTrajectory',
  'saveEvalReport',
  'getEvalReport',
  'listEvalReports',
  'pruneRetention'
] as const satisfies readonly (keyof PelagoPipelinesStore)[]

export type PelagoPipelinesOp = (typeof PELAGO_PIPELINES_OPS)[number]

export type PelagoPipelinesRemote = {
  [K in PelagoPipelinesOp]: PelagoPipelinesStore[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<R>
    : never
}

export function pelagoPipelinesStoreFile(userDataPath: string): string {
  return join(userDataPath, 'bot-pipelines.sqlite')
}

export function isPelagoPipelinesOp(op: string): op is PelagoPipelinesOp {
  return PELAGO_PIPELINES_OPS.some((entry) => entry === op)
}

export function callPelagoPipelinesOp(
  store: PelagoPipelinesStore,
  op: PelagoPipelinesOp,
  args: readonly unknown[]
): unknown {
  const method: (...args: never[]) => unknown = store[op]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: args crossed the worker boundary from PelagoPipelinesRemote.
  return method.apply(store, args as never[])
}

export function inProcessPelagoPipelines(store: () => PelagoPipelinesStore): PelagoPipelinesRemote {
  const remote = Object.fromEntries(
    PELAGO_PIPELINES_OPS.map((op) => [
      op,
      async (...args: unknown[]) => callPelagoPipelinesOp(store(), op, args)
    ])
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op forwards its own arguments to the store method of that name.
  return remote as unknown as PelagoPipelinesRemote
}
