// Desktop chat `/pipeline` slash command hook: autocomplete across all structured chats and zero-token RPC execution for non-pelago-direct agents.
import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import type { AgentType } from '../../../../../../shared/agent-status/contracts/agent-status-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import type { NativeChatPickerItem } from '../../../../../../shared/native-chat/input/composer/native-chat-picker-items'
import type { SlashCommandSuggestion } from '../../../../../../shared/native-chat/input/commands/native-chat-slash-commands'
import { folderWorkspaceKey } from '../../../../../../shared/workspace/identity/workspace-scope'
import {
  PIPELINE_SLASH_USAGE_TEXT,
  parsePipelineSlashCommand,
  sanitizePipelineInlineText
} from '../../../../../../shared/ztc-bots/pelago-pipeline-slash-parser'
import {
  cancelPelagoPipelineRun,
  decidePelagoPipelineGate,
  getPelagoPipelineRun,
  listPelagoPipelineRuns,
  listPelagoPipelines,
  pausePelagoPipelineRun,
  resumePelagoPipelineRun,
  startPelagoPipelineRun
} from '../../../pelago-pipelines/pelago-pipelines-client'
import { requestFocusPipelineRun } from '../../../pelago-pipelines/pelago-pipeline-run-focus'
import { nativeChatPendingAttachmentSnapshot } from '../../attachments/chips/native-chat-pending-attachment-cache'
import { readNativeChatComposerDraft } from '../../drafts/native-chat-composer-draft-store'
import { structuredAgentSessionDraftScopeKey } from '../../drafts/native-chat-draft-scope'
import {
  writeNativeChatComposerText,
  type NativeChatComposerInput
} from '../editor/native-chat-composer-input'
import type { NativeChatStructuredComposerTransport } from '../submit/native-chat-structured-composer-transport'
import type { NativeChatPickerState } from './use-native-chat-picker-state'
import type { NativeChatResumeCommand } from './use-native-chat-resume-command'

export const NATIVE_CHAT_PIPELINE_COMMAND = 'pipeline'

/** Adds Orca's `/pipeline` row using canonical English text so `localizeSlashCommandDescription` translates reactively. */
export function withNativeChatPipelineCommand(
  commands: readonly SlashCommandSuggestion[]
): SlashCommandSuggestion[] {
  const row: SlashCommandSuggestion = {
    name: NATIVE_CHAT_PIPELINE_COMMAND,
    description: 'List, run, or control SOP pipelines',
    argumentHint: 'list | run <id> [k=v] | status [runId]',
    orcaOwned: true
  }
  const rest = commands.filter((entry) => entry.name !== NATIVE_CHAT_PIPELINE_COMMAND)
  return [...rest, row]
}

function resolveLocalNonBotWorktreeId(worktreeId: string | undefined): string | undefined {
  const trimmed = worktreeId?.trim()
  if (!trimmed) {
    return undefined
  }
  const state = useAppStore.getState()
  for (const list of Object.values(state.worktreesByRepo)) {
    const wt = list.find((entry) => entry.id === trimmed)
    if (wt) {
      return !wt.isArchived && (!wt.hostId || wt.hostId === LOCAL_EXECUTION_HOST_ID)
        ? wt.id
        : undefined
    }
  }
  const fw = state.folderWorkspaces.find(
    (entry) => entry.id === trimmed || folderWorkspaceKey(entry.id) === trimmed
  )
  if (fw && !fw.isArchived && !fw.orcadRetained && !fw.connectionId) {
    return folderWorkspaceKey(fw.id)
  }
  return undefined
}

/** Handles `/pipeline` in local non-`pelago-direct` structured chats via RPC (while `pelago-direct` answers inline in transcript). */
export function useNativeChatPipelineCommand(args: {
  structuredTransport:
    | Pick<
        NativeChatStructuredComposerTransport,
        'worktreeId' | 'capturePresentation' | 'runtime' | 'runtimeEnvironmentId' | 'sessionId'
      >
    | undefined
  agent: AgentType
  picker: Pick<NativeChatPickerState, 'autocomplete' | 'isPickedSkill' | 'clearSkillOrigin' | 'completeItem'>
  editor: {
    textareaRef: RefObject<NativeChatComposerInput | null>
    setDraft: (value: string) => void
    setCaret: Dispatch<SetStateAction<number>>
    setActiveSuggestion: Dispatch<SetStateAction<number>>
  }
  setNotice: (notice: string | null) => void
}): NativeChatResumeCommand {
  const { structuredTransport, agent, setNotice } = args
  const { autocomplete, isPickedSkill, clearSkillOrigin, completeItem } = args.picker
  const { textareaRef, setDraft, setCaret, setActiveSuggestion } = args.editor
  const handlesInRenderer =
    structuredTransport !== undefined &&
    agent !== 'pelago-direct' &&
    structuredTransport.runtime === 'local' &&
    structuredTransport.runtimeEnvironmentId === null

  const clearComposer = useCallback(() => {
    setDraft('')
    setCaret(0)
    setActiveSuggestion(0)
    const input = textareaRef.current
    if (input) {
      writeNativeChatComposerText(input, '', 0)
    }
  }, [setActiveSuggestion, setCaret, setDraft, textareaRef])

  const matchesDraft = useCallback(
    (draft: string): boolean =>
      handlesInRenderer && !isPickedSkill(draft) && parsePipelineSlashCommand(draft) !== null,
    [handlesInRenderer, isPickedSkill]
  )

  const consume = useCallback(
    (draft: string): boolean => {
      if (!matchesDraft(draft) || !structuredTransport) {
        return false
      }
      const parsed = parsePipelineSlashCommand(draft)
      if (!parsed) {
        return false
      }
      const draftScopeKey = structuredAgentSessionDraftScopeKey(structuredTransport.sessionId)
      const submitted = readNativeChatComposerDraft(draftScopeKey)
      if (
        submitted.images.length > 0 ||
        nativeChatPendingAttachmentSnapshot(draftScopeKey).length > 0
      ) {
        setNotice(
          translate(
            'pelago.pipelines.slashTextOnly',
            'Pipeline commands take text only. Remove attachments and try again.'
          )
        )
        return true
      }
      if (parsed.action === 'usage') {
        setNotice(PIPELINE_SLASH_USAGE_TEXT)
        return true
      }
      if (parsed.action === 'run' && !parsed.parsed.ok) {
        setNotice(`${parsed.parsed.error} ${PIPELINE_SLASH_USAGE_TEXT}`)
        return true
      }
      const isCurrent = structuredTransport.capturePresentation()
      const boundWorktreeId = resolveLocalNonBotWorktreeId(structuredTransport.worktreeId)
      clearComposer()
      setNotice(null)

      const reportError = (msg: string) => {
        if (isCurrent()) {
          setNotice(msg)
        }
        toast.error(msg)
      }

      void (async () => {
        try {
          if (parsed.action === 'list') {
            const [{ pipelines }, { runs }] = await Promise.all([
              listPelagoPipelines(),
              listPelagoPipelineRuns({ limit: 5 })
            ])
            useAppStore.getState().openZtcDashboardPage('pipelines')
            toast.info(
              pipelines.length > 0
                ? translate(
                    'pelago.pipelines.slashListSummary',
                    '{{pipelines}} SOP pipeline(s) · {{runs}} recent run(s)',
                    { pipelines: pipelines.length, runs: runs.length }
                  )
                : translate('pelago.pipelines.empty', 'No SOP pipelines configured yet.')
            )
            return
          }
          if (parsed.action === 'run') {
            if (!parsed.parsed.ok) {
              return
            }
            const { pipelines } = await listPelagoPipelines()
            const selector = parsed.parsed.pipelineId
            const exact = pipelines.find((p) => p.pipelineId === selector)
            const byName = exact
              ? [exact]
              : pipelines.filter((p) => p.name.trim().toLowerCase() === selector.toLowerCase())
            if (byName.length === 0) {
              reportError(translate('pelago.pipelines.slashNotFound', 'Pipeline not found: {{id}}', { id: sanitizePipelineInlineText(selector, 64) }))
              return
            }
            if (byName.length > 1) {
              reportError(translate('pelago.pipelines.slashAmbiguous', 'Multiple pipelines match "{{id}}". Use exact pipeline ID.', { id: sanitizePipelineInlineText(selector, 64) }))
              return
            }
            const targetDef = byName[0]!
            if (!targetDef.enabled) {
              reportError(translate('pelago.pipelines.slashDisabled', 'Pipeline "{{name}}" is disabled.', { name: sanitizePipelineInlineText(targetDef.name, 64) }))
              return
            }
            const { run } = await startPelagoPipelineRun({
              pipelineId: targetDef.pipelineId, input: parsed.parsed.input,
              ...(boundWorktreeId ? { worktreeId: boundWorktreeId } : {})
            })
            requestFocusPipelineRun(run.runId)
            useAppStore.getState().openZtcDashboardPage('pipelines')
            toast.success(translate('pelago.pipelines.slashStarted', 'Started {{name}} ({{runId}})', { name: sanitizePipelineInlineText(run.pipelineName, 48), runId: sanitizePipelineInlineText(run.runId, 24) }))
            return
          }
          if (parsed.action === 'status') {
            if (!parsed.runId) {
              useAppStore.getState().openZtcDashboardPage('pipelines')
              return
            }
            const { run } = await getPelagoPipelineRun(parsed.runId)
            if (!run) {
              reportError(
                translate('pelago.pipelines.slashRunNotFound', 'Pipeline run not found: {{id}}', {
                  id: sanitizePipelineInlineText(parsed.runId, 48)
                })
              )
              return
            }
            requestFocusPipelineRun(run.runId)
            useAppStore.getState().openZtcDashboardPage('pipelines')
            toast.info(
              `${sanitizePipelineInlineText(run.pipelineName, 48)}: ${sanitizePipelineInlineText(run.status, 24)} ($${run.totalCostUsd.toFixed(4)})`
            )
            return
          }
          const safeId = sanitizePipelineInlineText(parsed.runId, 48)
          if (parsed.action === 'pause') {
            const { run } = await pausePelagoPipelineRun(parsed.runId)
            if (!run) {
              reportError(translate('pelago.pipelines.slashRunNotFound', 'Pipeline run not found: {{id}}', { id: safeId }))
            } else {
              toast.info(translate('pelago.pipelines.slashPaused', 'Paused {{id}}', { id: sanitizePipelineInlineText(run.runId, 48) }))
            }
            return
          }
          if (parsed.action === 'resume') {
            const { run } = await resumePelagoPipelineRun(parsed.runId, parsed.note)
            if (!run) {
              reportError(translate('pelago.pipelines.slashRunNotFound', 'Pipeline run not found: {{id}}', { id: safeId }))
            } else {
              toast.success(translate('pelago.pipelines.slashResumed', 'Resumed {{id}}', { id: sanitizePipelineInlineText(run.runId, 48) }))
            }
            return
          }
          if (parsed.action === 'approve' || parsed.action === 'reject') {
            const decision = parsed.action === 'approve' ? 'approved' : 'rejected'
            const { run } = await decidePelagoPipelineGate(parsed.runId, decision, parsed.note)
            if (!run) {
              reportError(translate('pelago.pipelines.slashRunNotFound', 'Pipeline run not found: {{id}}', { id: safeId }))
            } else {
              const id = sanitizePipelineInlineText(run.runId, 48)
              toast.success(
                decision === 'approved'
                  ? translate('pelago.pipelines.slashApproved', 'Approved {{id}}', { id })
                  : translate('pelago.pipelines.slashRejected', 'Rejected {{id}}', { id })
              )
            }
            return
          }
          if (parsed.action === 'cancel') {
            const { run } = await cancelPelagoPipelineRun(parsed.runId)
            if (!run) {
              reportError(translate('pelago.pipelines.slashRunNotFound', 'Pipeline run not found: {{id}}', { id: safeId }))
            } else {
              toast.info(translate('pelago.pipelines.slashCanceled', 'Canceled {{id}}', { id: sanitizePipelineInlineText(run.runId, 48) }))
            }
          }
        } catch (err) {
          const msg = sanitizePipelineInlineText(err instanceof Error ? err.message : String(err), 180)
          reportError(translate('pelago.pipelines.slashFailed', 'Pipeline command failed: {{error}}', { error: msg }))
        }
      })()
      return true
    },
    [clearComposer, matchesDraft, setNotice, structuredTransport]
  )

  const interceptPick = useCallback(
    <TItem extends NativeChatPickerItem>(pick: (item: TItem) => void) =>
      (item: TItem) => {
        const leading = autocomplete.mode === 'slash' && autocomplete.dispatchable === true
        if (
          leading &&
          item.kind === 'command' &&
          item.orcaOwned &&
          item.name === NATIVE_CHAT_PIPELINE_COMMAND
        ) {
          clearSkillOrigin()
          completeItem(item)
          return
        }
        pick(item)
      },
    [autocomplete, clearSkillOrigin, completeItem]
  )

  return { matchesDraft, consume, interceptPick }
}
