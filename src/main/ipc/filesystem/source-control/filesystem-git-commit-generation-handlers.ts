import {
  textGenerationFailure,
  textGenerationFailureCodeFields
} from '../../../../shared/text-generation/text-generation-failure-copy'
import { ipcMain } from 'electron'
import { createTrustedIpcRegistrar } from '../../renderer-requests/main-renderer-sender-trust'
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import type { ResolvedSourceControlAiGenerationParams } from '../../../../shared/source-control/ai/source-control-ai-operation-resolution'
import {
  cancelGenerateCommitMessageLocal,
  generateCommitMessageFromContext,
  resolveCommitMessageSettings
} from '../../../text-generation/commit-message-text-generation'
import type { GenerateCommitMessageResult } from '../../../text-generation/source-control-text-generation-types'
import { getCommitMessageModelDiscoveryHostKey } from '../../../../shared/source-control/ai/generation/commit-message-host-key'
import { getStagedCommitContext } from '../../../git/source-control/mutations/staged-commit-context'
import { SSH_HOST_NOT_SERVED_MESSAGE } from '../../../providers/ssh-host-not-served-error'
import { resolveRegisteredWorktreePath } from '../../worktrees/removal/registered-worktree-roots-cache'
import { getLocalGitOptionsForRegisteredWorktree } from '../../worktrees/local-worktree-runtime-options'
import { withLinkedIssueDraftContext } from '../../../../shared/source-control/ai/recipes/source-control-ai-action-variables'
import { resolveSourceControlAiLinkedIssue } from '../../source-control/source-control-ai-linked-issue'
import { prepareLocalCommitMessageAgentEnv } from '../../../text-generation/execution/commit-message-agent-environment'
import {
  CANCELED_GENERATION_RESULT,
  runCancelableLocalGeneration
} from '../../../text-generation/execution/source-control-generation-lanes'
import type { FilesystemHandlerContext } from '../filesystem-handler-context'
import {
  getLocalAgentRuntimeTarget,
  getLocalTextGenerationTarget,
  getRepoForSourceControlAi
} from './filesystem-source-control-ai-targets'

export function registerFilesystemGitCommitGenerationHandlers(
  context: FilesystemHandlerContext,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const { store, commitMessageAgentEnv } = context
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle(
    'git:generateCommitMessage',
    'main-only',
    async (
      _event,
      args: {
        worktreePath: string
        // Raw (unstripped) meta key; validated against worktreePath before any meta read.
        worktreeId?: string
        repoId?: string
        connectionId?: string
        sourceControlAiResolvedParams?: ResolvedSourceControlAiGenerationParams
        sourceControlAi?: GlobalSettings['sourceControlAi']
        agentCmdOverrides?: GlobalSettings['agentCmdOverrides']
      }
    ): Promise<GenerateCommitMessageResult> => {
      const discoveryHostKey = getCommitMessageModelDiscoveryHostKey(args.connectionId ?? null)
      const baseSettings = store.getSettings()
      const requestSettings = {
        ...baseSettings,
        ...(args.sourceControlAi !== undefined ? { sourceControlAi: args.sourceControlAi } : {})
      }
      const rawResolved = args.sourceControlAiResolvedParams
        ? { ok: true as const, params: args.sourceControlAiResolvedParams }
        : resolveCommitMessageSettings(
            requestSettings,
            discoveryHostKey,
            'commitMessage',
            await getRepoForSourceControlAi(store, args)
          )
      const resolvedSettings = rawResolved.ok
        ? {
            ok: true as const,
            params: {
              ...rawResolved.params,
              agentCommandOverride:
                rawResolved.params.agentId === 'custom'
                  ? undefined
                  : baseSettings.agentCmdOverrides?.[rawResolved.params.agentId]?.trim() ||
                    undefined
            }
          }
        : rawResolved
      if (!resolvedSettings.ok) {
        return {
          success: false,
          error: resolvedSettings.error,
          ...textGenerationFailureCodeFields(resolvedSettings)
        }
      }
      if (args.connectionId) {
        return { success: false, error: SSH_HOST_NOT_SERVED_MESSAGE }
      }
      const worktreePath = await resolveRegisteredWorktreePath(args.worktreePath, store)
      const gitOptions = getLocalGitOptionsForRegisteredWorktree(
        store,
        args.worktreePath,
        worktreePath
      )
      return runCancelableLocalGeneration<GenerateCommitMessageResult>(
        'commit-message',
        worktreePath,
        async (isCanceled) => {
          let context
          try {
            context = await getStagedCommitContext(worktreePath, {
              ...gitOptions,
              admissionTier: 'interactive'
            })
          } catch (error) {
            console.error('[filesystem] Failed to read staged commit context:', error)
            return {
              success: false,
              ...textGenerationFailure('stagedChangesReadFailed')
            }
          }
          if (!context) {
            return { success: false, ...textGenerationFailure('noStagedChanges') }
          }
          context = withLinkedIssueDraftContext(
            context,
            resolveSourceControlAiLinkedIssue(store, args, worktreePath)
          )
          const localEnv = await prepareLocalCommitMessageAgentEnv(
            resolvedSettings.params.agentId,
            commitMessageAgentEnv,
            getLocalAgentRuntimeTarget(gitOptions)
          )
          if (!localEnv.ok) {
            return { success: false, error: localEnv.error }
          }
          if (isCanceled()) {
            return CANCELED_GENERATION_RESULT
          }
          return generateCommitMessageFromContext(
            context,
            resolvedSettings.params,
            getLocalTextGenerationTarget(worktreePath, gitOptions, localEnv.env)
          )
        }
      )
    }
  )

  trustedIpc.handle(
    'git:cancelGenerateCommitMessage',
    'main-only',
    async (_event, args: { worktreePath: string; connectionId?: string }): Promise<void> => {
      if (args.connectionId) {
        return
      }
      const worktreePath = await resolveRegisteredWorktreePath(args.worktreePath, store)
      cancelGenerateCommitMessageLocal(worktreePath)
    }
  )
}
