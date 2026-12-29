// Unified Cursor-style AI Coding Assistant card composer shared by Pre-Turn-1 and Active-Chat states.
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, Loader2, SlidersHorizontal, Square } from 'lucide-react'
import { useBotForWorkspace } from '@/components/bots/bot-workspace'
import { KeptSecretsNoticeBar } from '@/components/kept-secrets/KeptSecretsNoticeBar'
import { NativeChatDictationButton } from '@/components/native-chat/composer/controls/NativeChatDictationButton'
import type { NativeChatComposerInput } from '@/components/native-chat/composer/editor/native-chat-composer-input'
import { useNativeChatDictation } from '@/components/native-chat/composer/editor/use-native-chat-dictation'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useKeptSecretsInput } from '@/lib/kept-secrets/use-kept-secrets-input'
import { basename, joinPath } from '@/lib/path'
import { isImeCompositionKeyDown } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { useAppStore } from '@/store/index'
import { detectLanguage } from '../../../shared/editor-language/editor-language-detect'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type { Bot } from '../../../shared/bot-types'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type {
  ModelFabricProvider,
  ModelFabricRouteGroup
} from '../../../shared/model-fabric/model-fabric-schemas'
import {
  PelagoIdeExecutionTargetToggle,
  PelagoIdeModelRoutingPicker
} from './PelagoIdeAgentComposer'
import { PelagoIdeAgentModeSelector, type IdeAgentMode } from './PelagoIdeAgentModeSelector'
import {
  materializePelagoIdePromptWithContexts,
  PelagoIdeContextMentionPopover,
  PelagoIdeContextPillsRow,
  type PelagoIdeContextAttachment
} from './PelagoIdeContextMentionPopover'
import { PelagoIdeEmployeeSelector } from './PelagoIdeEmployeeSelector'
import { isPelagoIdeEmployeeHere } from './pelago-ide-employee-here'
import type {
  PelagoIdeExecutionTarget,
  PelagoIdeModelSelectionRef
} from './pelago-ide-agent-session-storage'
import { revealPelagoIdeBottomTerminal } from './pelago-ide-layout-store'

const EMPTY_BOTS: readonly Bot[] = []

function findMentionTriggerRange(
  text: string,
  caret: number
): { start: number; query: string } | null {
  const beforeCaret = text.slice(0, caret)
  const match = /(?:^|\s)@([^\s@]*)$/.exec(beforeCaret)
  if (!match) {
    return null
  }
  const atIndex = beforeCaret.lastIndexOf('@')
  return atIndex !== -1 ? { start: atIndex, query: match[1] ?? '' } : null
}

export function PelagoIdeUnifiedComposer({
  worktreeId,
  worktreePath,
  hostId,
  isGitWorkspace,
  canSend = true,
  draft,
  starting = false,
  isWorking = false,
  canStop = false,
  isStopping = false,
  hasStartedSession = false,
  launchError = null,
  needsModelFabricSetup = false,
  setupAttentionCount = 0,
  activeFileRelativePath = null,
  agentMode,
  executionTarget,
  targetBranch,
  selectedAgent,
  availableAgents,
  providers,
  routeGroups,
  activeModelSelection,
  defaultModelFabric,
  employeeBindingEnabled = false,
  employees = EMPTY_BOTS,
  selectedBotId = null,
  fallbackBotName = null,
  keepSecretsEnabled,
  onDraftChange,
  onModeChange,
  onExecutionTargetChange,
  onModelSelect,
  onAgentChange,
  onSelectEmployee,
  onSubmit,
  onStop,
  onReviewChanges,
  onOpenModelFabricSettings
}: {
  worktreeId: string | null
  worktreePath: string | null
  hostId: ExecutionHostId
  isGitWorkspace: boolean
  canSend?: boolean
  draft: string
  starting?: boolean
  isWorking?: boolean
  canStop?: boolean
  isStopping?: boolean
  hasStartedSession?: boolean
  launchError?: string | null
  needsModelFabricSetup?: boolean
  setupAttentionCount?: number
  activeFileRelativePath?: string | null
  agentMode: IdeAgentMode
  executionTarget: PelagoIdeExecutionTarget
  targetBranch?: string
  selectedAgent: TuiAgent | null
  availableAgents: readonly TuiAgent[]
  providers: readonly ModelFabricProvider[]
  routeGroups: readonly ModelFabricRouteGroup[]
  activeModelSelection: PelagoIdeModelSelectionRef | null
  defaultModelFabric: PelagoIdeModelSelectionRef | null
  employeeBindingEnabled?: boolean
  employees?: readonly Bot[]
  selectedBotId?: string | null
  fallbackBotName?: string | null
  keepSecretsEnabled?: boolean
  onDraftChange: (value: string) => void
  onModeChange: (mode: IdeAgentMode) => void
  onExecutionTargetChange: (next: PelagoIdeExecutionTarget) => void
  onModelSelect: (selection: PelagoIdeModelSelectionRef) => void
  onAgentChange: (agent: TuiAgent) => void
  onSelectEmployee?: (botId: string | null) => void
  onSubmit: (payload: { prompt: string; contextBlocks: string }) => void
  onStop?: () => void
  onReviewChanges: () => void
  onOpenModelFabricSettings?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const configureButtonRef = useRef<HTMLButtonElement | null>(null)
  const setupBannerRef = useRef<HTMLDivElement | null>(null)
  const [attachedContexts, setAttachedContexts] = useState<PelagoIdeContextAttachment[]>([])
  const [dismissedActiveFile, setDismissedActiveFile] = useState<string | null>(null)
  const [mentionOpen, setMentionOpen] = useState(false)
  const [mentionQuery, setMentionQuery] = useState('')
  const [mentionRange, setMentionRange] = useState<{ start: number; end: number } | null>(null)

  useLayoutEffect(() => {
    if (!needsModelFabricSetup || setupAttentionCount <= 0) { return }
    if (configureButtonRef.current) { configureButtonRef.current.focus() }
    else { setupBannerRef.current?.focus() }
  }, [needsModelFabricSetup, setupAttentionCount])

  const hasSetupAttention = needsModelFabricSetup && (setupAttentionCount > 0 || Boolean(launchError))
  const disabled = !worktreeId || !canSend || starting || !selectedAgent
  const workspaceBot = useBotForWorkspace(worktreeId)
  const keptSecrets = useKeptSecretsInput({
    scopeKey: `ide-composer:${hostId}:${worktreeId ?? 'none'}`,
    enabled:
      keepSecretsEnabled ??
      isPelagoIdeEmployeeHere({
        hostId,
        selectedAgent,
        employeeBindingEnabled,
        employees,
        selectedBotId,
        workspaceBot
      }),
    value: draft,
    setValue: onDraftChange,
    inputRef: textareaRef,
    keepOnPaste: true
  })
  const dictation = useNativeChatDictation(
    textareaRef as React.RefObject<NativeChatComposerInput | null>,
    disabled
  )
  const attachedIds = useMemo(() => new Set(attachedContexts.map((item) => item.id)), [attachedContexts])
  const showActiveFileAutoCapsule =
    Boolean(activeFileRelativePath) &&
    dismissedActiveFile !== activeFileRelativePath &&
    !attachedIds.has(`file:${activeFileRelativePath}`)

  const handleAttachContext = (attachment: PelagoIdeContextAttachment): void => {
    setAttachedContexts((prev) => (prev.some((item) => item.id === attachment.id) ? prev : [...prev, attachment]))
    if (mentionRange) {
      const nextDraft = `${draft.slice(0, mentionRange.start)}${draft.slice(mentionRange.end)}`.replace(/^\s+/, '')
      onDraftChange(nextDraft)
      setMentionRange(null)
    }
    setMentionQuery('')
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const handleInsertOrAttachActiveFile = (): void => {
    if (!activeFileRelativePath || disabled) { return }
    const token = `@${activeFileRelativePath}`
    const el = textareaRef.current
    const start = el?.selectionStart ?? draft.length
    const end = el?.selectionEnd ?? draft.length
    const before = draft.slice(0, start)
    const after = draft.slice(end)
    const insertText = `${before.length > 0 && !/\s$/.test(before) ? ' ' : ''}${token}${after.length === 0 || !/^\s/.test(after) ? ' ' : ''}`
    onDraftChange(`${before}${insertText}${after}`)
    setAttachedContexts((prev) =>
      prev.some((item) => item.id === `file:${activeFileRelativePath}`)
        ? prev
        : [...prev, { id: `file:${activeFileRelativePath}`, kind: 'file', label: basename(activeFileRelativePath), detail: activeFileRelativePath, path: activeFileRelativePath }]
    )
    const caret = before.length + insertText.length
    requestAnimationFrame(() => {
      if (textareaRef.current) { textareaRef.current.focus(); textareaRef.current.setSelectionRange(caret, caret) }
    })
  }

  const handlePreviewAttachment = (item: PelagoIdeContextAttachment): void => {
    if ((item.kind === 'file' || item.kind === 'doc') && item.path && worktreeId && worktreePath) {
      useAppStore.getState().openFile({
        filePath: joinPath(worktreePath, item.path),
        relativePath: item.path,
        worktreeId,
        language: detectLanguage(item.path),
        mode: 'edit'
      })
    } else if (item.kind === 'git') { onReviewChanges() }
    else if (item.kind === 'terminal') { revealPelagoIdeBottomTerminal(worktreeId) }
  }

  const submitSafeText = (rawText: string): void => {
    const trimmed = rawText.trim()
    if (!trimmed && attachedContexts.length === 0) { return }
    const effectivePrompt = trimmed || t('pelago.ide.context.analyzeAttached', 'Analyze and work with the attached context.')
    const materialized = materializePelagoIdePromptWithContexts('', attachedContexts).trim()
    onSubmit({ prompt: effectivePrompt, contextBlocks: materialized })
    setAttachedContexts([])
  }

  const handleSubmit = (): void => {
    if (disabled) { return }
    const trimmed = draft.trim()
    if (!trimmed && !keptSecrets.busy && attachedContexts.length === 0) { return }
    if (!trimmed && !keptSecrets.busy) { submitSafeText(''); return }
    keptSecrets.guardSend(submitSafeText)
  }

  const handleInputChange = (value: string, selectionStart: number): void => {
    onDraftChange(value)
    const trigger = findMentionTriggerRange(value, selectionStart)
    if (trigger) {
      setMentionRange({ start: trigger.start, end: selectionStart })
      setMentionQuery(trigger.query)
      setMentionOpen(true)
    } else if (mentionRange) {
      setMentionRange(null)
      setMentionOpen(false)
    }
  }

  const showStopButton = (isWorking || isStopping) && canStop && onStop !== undefined

  return (
    <div className="space-y-2">
      {needsModelFabricSetup ? (
        <div
          ref={setupBannerRef}
          tabIndex={-1}
          role={hasSetupAttention ? 'alert' : 'status'}
          data-pelago-ide-direct-setup=""
          data-pelago-ide-setup-attention={hasSetupAttention ? 'true' : undefined}
          className={cn(
            'space-y-1.5 rounded-lg border px-2.5 py-2 text-2xs leading-relaxed transition-colors',
            hasSetupAttention ? 'border-destructive/60 bg-destructive/10 text-foreground ring-1 ring-destructive/30' : 'border-sidebar-border bg-sidebar-accent/60 text-sidebar-foreground'
          )}
        >
          <p className={hasSetupAttention ? 'font-medium text-destructive' : undefined}>
            {launchError ?? t('pelago.ide.directNeedsProvider', 'No AI model is connected yet. Add an API key or a local Ollama model in the Model Routing Center, or choose another coding agent below.')}
          </p>
          {onOpenModelFabricSettings ? (
            <button
              ref={configureButtonRef}
              type="button"
              data-pelago-ide-open-model-fabric=""
              onClick={onOpenModelFabricSettings}
              className="inline-flex cursor-pointer items-center gap-1 rounded border border-sidebar-border bg-background px-2 py-0.5 text-3xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <SlidersHorizontal className="size-3" aria-hidden />
              <span>{t('pelago.ide.configureModelFabric', 'Configure Model Routing Center')}</span>
            </button>
          ) : null}
        </div>
      ) : launchError ? (
        <p role="alert" className="text-2xs text-destructive">{launchError}</p>
      ) : null}

      <KeptSecretsNoticeBar notice={keptSecrets.notice} />
      <div
        data-pelago-ide-unified-composer=""
        className="flex flex-col gap-1.5 rounded-xl border border-border bg-card p-2.5 shadow-2xs focus-within:border-primary/60 focus-within:ring-1 focus-within:ring-primary/30"
      >
        <PelagoIdeContextMentionPopover
          open={mentionOpen}
          onOpenChange={setMentionOpen}
          worktreeId={worktreeId}
          worktreePath={worktreePath}
          hostId={hostId}
          isGitWorkspace={isGitWorkspace}
          query={mentionQuery}
          onQueryChange={setMentionQuery}
          attachedIds={attachedIds}
          onAttach={handleAttachContext}
        >
          <PelagoIdeContextPillsRow
            disabled={disabled}
            showActiveFileAutoCapsule={showActiveFileAutoCapsule}
            activeFileRelativePath={activeFileRelativePath}
            attachedContexts={attachedContexts}
            onToggleMention={() => { setMentionRange(null); setMentionQuery(''); setMentionOpen((prev) => !prev) }}
            onInsertActiveFile={handleInsertOrAttachActiveFile}
            onDismissActiveFile={(path) => setDismissedActiveFile(path)}
            onPreviewAttachment={handlePreviewAttachment}
            onRemoveAttachment={(id) => setAttachedContexts((prev) => prev.filter((entry) => entry.id !== id))}
          />
        </PelagoIdeContextMentionPopover>

        <textarea
          ref={textareaRef}
          data-pelago-ide-agent-input=""
          aria-label={t('pelago.ide.agentTurn1Placeholder', 'Plan, Build, or describe a code change…')}
          rows={2}
          value={draft}
          disabled={disabled}
          onChange={(event) => handleInputChange(event.target.value, event.target.selectionStart ?? event.target.value.length)}
          onPaste={keptSecrets.handlePaste}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && mentionOpen) {
              event.preventDefault(); setMentionOpen(false); setMentionRange(null); return
            }
            if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !isImeCompositionKeyDown(event)) {
              event.preventDefault(); handleSubmit()
            }
          }}
          placeholder={t('pelago.ide.agentTurn1Placeholder', 'Plan, Build, or describe a code change…')}
          className="scrollbar-sleek min-h-[54px] max-h-[180px] w-full resize-none bg-transparent text-xs leading-relaxed text-foreground placeholder:text-muted-foreground [field-sizing:content] focus:outline-none"
        />

        <div className="flex items-end justify-between gap-1.5 pt-0.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <PelagoIdeAgentModeSelector agentMode={agentMode} onModeChange={onModeChange} side="top" />
            <PelagoIdeExecutionTargetToggle executionTarget={executionTarget} targetBranch={targetBranch} isGitWorkspace={isGitWorkspace} locked={hasStartedSession} disabled={disabled} onChange={onExecutionTargetChange} />
            <PelagoIdeModelRoutingPicker
              selectedAgent={selectedAgent}
              availableAgents={availableAgents}
              providers={providers}
              routeGroups={routeGroups}
              activeModelSelection={activeModelSelection}
              defaultModelFabric={defaultModelFabric}
              disabled={!worktreeId || starting}
              lockCrossEngine={hasStartedSession && isWorking}
              lockCrossEngineTooltip={t(
                'pelago.ide.composer.stopBeforeSwitchTooltip',
                'Stop the active generation or open a new thread before switching engines.'
              )}
              onSelectModel={onModelSelect}
              onSelectAgent={onAgentChange}
              onOpenModelFabricSettings={onOpenModelFabricSettings}
            />
            {employeeBindingEnabled && onSelectEmployee ? (
              <PelagoIdeEmployeeSelector employees={employees} selectedBotId={selectedBotId} fallbackSelectedName={fallbackBotName} disabled={!worktreeId || starting} onSelect={onSelectEmployee} />
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <NativeChatDictationButton
              disabled={dictation.dictationDisabled}
              isDictating={dictation.isDictating}
              isHoldMode={dictation.isDictationHoldMode}
              onToggle={dictation.toggleDictation}
              onHoldStart={dictation.startHoldDictation}
              onHoldEnd={dictation.stopHoldDictation}
            />
            {showStopButton ? (
              <button
                type="button"
                data-pelago-ide-agent-stop=""
                disabled={isStopping}
                aria-label={t('pelago.ide.stopResponse', 'Stop generating')}
                onClick={onStop}
                className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full bg-destructive text-destructive-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              >
                {isStopping ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> : <Square className="size-2.5 fill-current" aria-hidden />}
              </button>
            ) : (
              <button
                type="button"
                data-pelago-ide-agent-send=""
                disabled={disabled || (!draft.trim() && !keptSecrets.busy && attachedContexts.length === 0)}
                aria-label={t('pelago.ide.sendPrompt', 'Send to AI Agent')}
                onClick={handleSubmit}
                className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-35"
              >
                {starting ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> : <ArrowUp className="size-3.5" aria-hidden />}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
