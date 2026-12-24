// RPC methods for SOP Pipeline test detection, run diffs, and mutex-serialized non-Git folder snapshot Apply/Rollback/Discard.
import { randomUUID } from 'node:crypto'
import {
  PelagoPipelineDetectTestCommandParams,
  PelagoPipelineRunApplyChangesParams,
  PelagoPipelineRunDiffParams,
  PelagoPipelineRunDiscardChangesParams,
  PelagoPipelineRunRollbackChangesParams
} from '../../../../shared/ztc-bots/pelago-pipeline-rpc-params'
import {
  applyFolderSnapshotToSource,
  discardFolderSnapshot,
  rollbackAppliedFolderSnapshot
} from '../../../bots/pelago-pipelines/pelago-pipeline-folder-snapshot'
import { detectWorkspaceTestCommand } from '../../../bots/pelago-pipelines/pelago-pipeline-test-command'
import { collectActiveModelFabricVaultSecrets } from '../../../pelago-direct/pelago-direct-model-catalog'
import { defineMethod, InvalidArgumentError } from '../core'
import { resolveRunCallerProvenance } from './pelago-pipeline-caller-provenance'
import {
  inspectPipelineRunWorkspaceDiff,
  resolveOwnerPipelineWorkspacePath
} from './pelago-pipeline-workspace-diff-helper'

function assertTerminalSettledForSnapshotOp(status: string): void {
  if (status !== 'completed' && status !== 'failed' && status !== 'canceled') {
    throw new InvalidArgumentError(
      'Wait for the pipeline run to finish or cancel before applying, rolling back, or discarding workspace changes.'
    )
  }
}

export const PELAGO_PIPELINE_WORKSPACE_METHODS = [
  defineMethod({
    name: 'pelago.pipelines.detectTestCommand',
    permission: 'workspace',
    params: PelagoPipelineDetectTestCommandParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      if (!caller.isOwner) {
        throw new InvalidArgumentError('Only the owner can inspect workspace test configuration.')
      }
      const dirPath = await resolveOwnerPipelineWorkspacePath(context.runtime, params.worktreeId)
      if (!dirPath) {
        return {
          command: null,
          stack: 'unknown',
          reason: 'Workspace could not be resolved to a live local directory.'
        }
      }
      return detectWorkspaceTestCommand(dirPath)
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.runs.diff',
    permission: 'workspace',
    params: PelagoPipelineRunDiffParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      if (!caller.isOwner) {
        throw new InvalidArgumentError('Only the owner can inspect pipeline workspace diffs.')
      }
      const run = await context.runtime.pelagoPipelines.getRun(params.runId)
      if (!run) {
        throw new InvalidArgumentError(`Pipeline run not found: ${params.runId}`)
      }
      return inspectPipelineRunWorkspaceDiff(context.runtime, run)
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.runs.applyChanges',
    permission: 'workspace',
    params: PelagoPipelineRunApplyChangesParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      if (!caller.isOwner || context.pairedDeviceId !== undefined) {
        throw new InvalidArgumentError(
          'Applying staged non-Git folder snapshot changes requires the desktop owner.'
        )
      }
      return context.runtime.pelagoPipelines.engine.runWithRunLock(params.runId, async () => {
        const store = context.runtime.pelagoPipelines.store()
        const run = await store.getRun(params.runId)
        if (!run?.cursor.folderSnapshot) {
          throw new InvalidArgumentError('This pipeline run does not have a non-Git folder snapshot.')
        }
        if (run.cursor.folderSnapshot.runId !== run.runId) {
          throw new InvalidArgumentError(
            `This subpipeline inherited its folder snapshot from parent run "${run.cursor.folderSnapshot.runId}". Manage snapshot changes from the parent run instead.`
          )
        }
        assertTerminalSettledForSnapshotOp(run.status)
        const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
        try {
          const result = await applyFolderSnapshotToSource({
            snapshot: run.cursor.folderSnapshot,
            vaultSecrets,
            force: params.force === true
          })
          const now = Date.now()
          const nextCursor = { ...run.cursor, folderSnapshot: result.snapshot }
          const updated = await store.updateRunState(run.runId, [run.status], {
            cursor: nextCursor,
            updatedAt: now
          })
          if (!updated) {
            throw new Error('Pipeline run state changed concurrently while saving snapshot status.')
          }
          await store.appendTrajectory({
            eventId: `ptraj_${randomUUID().slice(0, 12)}`,
            runId: run.runId,
            stepExecId: null,
            nodeId: null,
            iteration: null,
            kind: 'sink_applied',
            summary: `Applied folder snapshot changes (+${result.added} added, ~${result.modified} modified, -${result.deleted} deleted)`,
            data: { snapshotAction: 'apply', appliedCount: result.appliedCount },
            createdAt: now
          })
          context.runtime.notifyBotsChanged({ kinds: ['pipelines'] })
          return result
        } catch (error) {
          throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
        }
      })
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.runs.rollbackChanges',
    permission: 'workspace',
    params: PelagoPipelineRunRollbackChangesParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      if (!caller.isOwner || context.pairedDeviceId !== undefined) {
        throw new InvalidArgumentError(
          'Rolling back applied folder snapshot changes requires the desktop owner.'
        )
      }
      return context.runtime.pelagoPipelines.engine.runWithRunLock(params.runId, async () => {
        const store = context.runtime.pelagoPipelines.store()
        const run = await store.getRun(params.runId)
        if (!run?.cursor.folderSnapshot) {
          throw new InvalidArgumentError('This pipeline run does not have a non-Git folder snapshot.')
        }
        if (run.cursor.folderSnapshot.runId !== run.runId) {
          throw new InvalidArgumentError(
            `This subpipeline inherited its folder snapshot from parent run "${run.cursor.folderSnapshot.runId}". Manage snapshot changes from the parent run instead.`
          )
        }
        assertTerminalSettledForSnapshotOp(run.status)
        try {
          const result = await rollbackAppliedFolderSnapshot({
            snapshot: run.cursor.folderSnapshot,
            force: params.force === true
          })
          const now = Date.now()
          const nextCursor = { ...run.cursor, folderSnapshot: result.snapshot }
          const updated = await store.updateRunState(run.runId, [run.status], {
            cursor: nextCursor,
            updatedAt: now
          })
          if (!updated) {
            throw new Error('Pipeline run state changed concurrently while saving rollback status.')
          }
          await store.appendTrajectory({
            eventId: `ptraj_${randomUUID().slice(0, 12)}`,
            runId: run.runId,
            stepExecId: null,
            nodeId: null,
            iteration: null,
            kind: 'sink_applied',
            summary: `Rolled back applied folder snapshot (${result.restoredCount} restored, ${result.removedCount} removed)`,
            data: {
              snapshotAction: 'rollback',
              restoredCount: result.restoredCount,
              removedCount: result.removedCount
            },
            createdAt: now
          })
          context.runtime.notifyBotsChanged({ kinds: ['pipelines'] })
          return result
        } catch (error) {
          throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
        }
      })
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.runs.discardChanges',
    permission: 'workspace',
    params: PelagoPipelineRunDiscardChangesParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      if (!caller.isOwner || context.pairedDeviceId !== undefined) {
        throw new InvalidArgumentError(
          'Discarding staged folder snapshot changes requires the desktop owner.'
        )
      }
      return context.runtime.pelagoPipelines.engine.runWithRunLock(params.runId, async () => {
        const store = context.runtime.pelagoPipelines.store()
        const run = await store.getRun(params.runId)
        if (!run?.cursor.folderSnapshot) {
          throw new InvalidArgumentError('This pipeline run does not have a non-Git folder snapshot.')
        }
        if (run.cursor.folderSnapshot.runId !== run.runId) {
          throw new InvalidArgumentError(
            `This subpipeline inherited its folder snapshot from parent run "${run.cursor.folderSnapshot.runId}". Manage snapshot changes from the parent run instead.`
          )
        }
        assertTerminalSettledForSnapshotOp(run.status)
        try {
          const snapshot = await discardFolderSnapshot({ snapshot: run.cursor.folderSnapshot })
          const now = Date.now()
          const nextCursor = { ...run.cursor, folderSnapshot: snapshot }
          const updated = await store.updateRunState(run.runId, [run.status], {
            cursor: nextCursor,
            updatedAt: now
          })
          if (!updated) {
            throw new Error('Pipeline run state changed concurrently while discarding snapshot.')
          }
          await store.appendTrajectory({
            eventId: `ptraj_${randomUUID().slice(0, 12)}`,
            runId: run.runId,
            stepExecId: null,
            nodeId: null,
            iteration: null,
            kind: 'sink_applied',
            summary: 'Discarded staged non-Git folder snapshot sandbox',
            data: { snapshotAction: 'discard' },
            createdAt: now
          })
          context.runtime.notifyBotsChanged({ kinds: ['pipelines'] })
          return { snapshot }
        } catch (error) {
          throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
        }
      })
    }
  })
] as const
