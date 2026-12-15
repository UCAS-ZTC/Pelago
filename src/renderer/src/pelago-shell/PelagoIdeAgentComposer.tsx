// Coding IDE AI Agent composer + live Git Changed Files Review strip inside PelagoIdeAgentPanel.
import { useEffect, useRef } from 'react'
import {
  ArrowUp,
  AtSign,
  FileDiff,
  Infinity as InfinityIcon,
  Loader2,
  SlidersHorizontal
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { cn } from '@/lib/class-names'
import { basename } from '@/lib/path'
import { isImeCompositionKeyDown } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'

export type IdeAgentMode = 'agent' | 'plan' | 'ask'

export function PelagoIdeChangedFilesBar({
  gitChangedCount,
  onReviewChanges
}: {
  gitChangedCount: number
  onReviewChanges: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (gitChangedCount <= 0) {
    return null
  }
  return (
    <div
      data-pelago-ide-changed-files=""
      className="flex items-center justify-between rounded-lg border border-sidebar-border bg-background/70 px-2.5 py-1.5 text-2xs"
    >
      <span className="inline-flex items-center gap-1.5 font-medium text-sidebar-foreground/85 tabular-nums">
        <FileDiff className="size-3.5 text-primary" aria-hidden />
        {t('pelago.ide.changedFilesCount', '{{count}} files changed', {
          count: gitChangedCount
        })}
      </span>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            data-pelago-ide-review-btn=""
            onClick={onReviewChanges}
            className="cursor-pointer rounded border border-sidebar-border bg-sidebar-accent/70 px-2 py-0.5 text-3xs font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            {t('pelago.ide.reviewChanges', 'Review')}
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {t('pelago.ide.reviewChangesTooltip', 'Open combined diff of all workspace changes')}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}

export function PelagoIdeAgentComposer({
  worktreeId,
  canSend = true,
  draft,
  starting,
  launchError,
  needsModelFabricSetup = false,
  needsRemoteExternalCliSetup = false,
  setupAttentionCount = 0,
  gitChangedCount,
  activeFileRelativePath = null,
  agentMode,
  selectedAgent,
  availableAgents,
  onDraftChange,
  onModeChange,
  onAgentChange,
  onSubmit,
  onReviewChanges,
  onOpenModelFabricSettings,
  onOpenAgentSettings
}: {
  worktreeId: string | null
  canSend?: boolean
  draft: string
  starting: boolean
  launchError: string | null
  needsModelFabricSetup?: boolean
  needsRemoteExternalCliSetup?: boolean
  setupAttentionCount?: number
  gitChangedCount: number
  activeFileRelativePath?: string | null
  agentMode: IdeAgentMode
  selectedAgent: TuiAgent | null
  availableAgents: readonly TuiAgent[]
  onDraftChange: (value: string) => void
  onModeChange: (mode: IdeAgentMode) => void
  onAgentChange: (agent: TuiAgent) => void
  onSubmit: () => void
  onReviewChanges: () => void
  onOpenModelFabricSettings?: () => void
  onOpenAgentSettings?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const configureButtonRef = useRef<HTMLButtonElement | null>(null)
  const setupBannerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!needsModelFabricSetup || setupAttentionCount <= 0) {
      return
    }
    if (configureButtonRef.current) {
      configureButtonRef.current.focus()
    } else {
      setupBannerRef.current?.focus()
    }
  }, [needsModelFabricSetup, setupAttentionCount])

  const hasSetupAttention =
    needsModelFabricSetup && (setupAttentionCount > 0 || Boolean(launchError))

  const modeLabel =
    agentMode === 'plan'
      ? t('pelago.ide.modePlan', 'Plan')
      : agentMode === 'ask'
        ? t('pelago.ide.modeAsk', 'Ask (Read-only)')
        : t('pelago.ide.modeAgent', 'Agent')
  const modeTooltip =
    agentMode === 'plan'
      ? t('pelago.ide.modePlanTooltip', 'Plan mode — propose an implementation plan before editing')
      : agentMode === 'ask'
        ? t(
            'pelago.ide.modeAskTooltip',
            'Ask mode — read-only Q&A / plan mode without editing files'
          )
        : t('pelago.ide.modeAgentTooltip', 'Agent mode — edit files and run workspace tools')
  const disabled = !worktreeId || !canSend || starting || !selectedAgent

  const handleInsertActiveFileRef = (): void => {
    if (!activeFileRelativePath || disabled) {
      return
    }
    const token = `@${activeFileRelativePath}`
    const el = textareaRef.current
    const start = el?.selectionStart ?? draft.length
    const end = el?.selectionEnd ?? draft.length
    const before = draft.slice(0, start)
    const after = draft.slice(end)
    const needsLeadingSpace = before.length > 0 && !/\s$/.test(before)
    const needsTrailingSpace = after.length === 0 || !/^\s/.test(after)
    const insertText = `${needsLeadingSpace ? ' ' : ''}${token}${needsTrailingSpace ? ' ' : ''}`
    const nextDraft = `${before}${insertText}${after}`
    onDraftChange(nextDraft)
    const caret = before.length + insertText.length
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus()
        textareaRef.current.setSelectionRange(caret, caret)
      }
    })
  }

  return (
    <div className="shrink-0 space-y-2 border-t border-sidebar-border/80 p-3">
      <PelagoIdeChangedFilesBar
        gitChangedCount={gitChangedCount}
        onReviewChanges={onReviewChanges}
      />

      {needsRemoteExternalCliSetup ? (
        <div
          role="status"
          data-pelago-ide-remote-cli-setup=""
          className="space-y-1.5 rounded-lg border border-sidebar-border bg-sidebar-accent/60 px-2.5 py-2 text-2xs leading-relaxed text-sidebar-foreground"
        >
          <p>
            {t(
              'pelago.ide.remoteNeedsExternalCli',
              'Pelago Direct runs on local native workspaces. For remote SSH or WSL workspaces, install and enable an external coding CLI (such as Claude Code or Codex) in Settings → Agents.'
            )}
          </p>
          {onOpenAgentSettings ? (
            <button
              type="button"
              data-pelago-ide-open-agent-settings=""
              onClick={onOpenAgentSettings}
              className="inline-flex cursor-pointer items-center gap-1 rounded border border-sidebar-border bg-background px-2 py-0.5 text-3xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <SlidersHorizontal className="size-3" aria-hidden />
              <span>{t('pelago.ide.openAgentSettings', 'Open Agent Settings')}</span>
            </button>
          ) : null}
        </div>
      ) : needsModelFabricSetup ? (
        <div
          ref={setupBannerRef}
          tabIndex={-1}
          role={hasSetupAttention ? 'alert' : 'status'}
          data-pelago-ide-direct-setup=""
          data-pelago-ide-setup-attention={hasSetupAttention ? 'true' : undefined}
          className={cn(
            'space-y-1.5 rounded-lg border px-2.5 py-2 text-2xs leading-relaxed transition-colors',
            hasSetupAttention
              ? 'border-destructive/60 bg-destructive/10 text-foreground ring-1 ring-destructive/30'
              : 'border-sidebar-border bg-sidebar-accent/60 text-sidebar-foreground'
          )}
        >
          <p className={hasSetupAttention ? 'font-medium text-destructive' : undefined}>
            {launchError ??
              t(
                'pelago.ide.directNeedsProvider',
                'No Model Fabric provider is configured yet. Add an API key or local Ollama model, or switch to another coding agent below.'
              )}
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
              <span>{t('pelago.ide.configureModelFabric', 'Configure Model Fabric')}</span>
            </button>
          ) : null}
        </div>
      ) : launchError ? (
        <p role="alert" className="text-2xs text-destructive">
          {launchError}
        </p>
      ) : null}

      <div className="flex flex-col gap-2 rounded-xl border border-sidebar-border bg-background p-2.5 shadow-2xs focus-within:border-primary/60 focus-within:ring-1 focus-within:ring-primary/30">
        <textarea
          ref={textareaRef}
          data-pelago-ide-agent-input=""
          aria-label={t(
            'pelago.ide.agentTurn1Placeholder',
            'Plan, Build, or describe a code change…'
          )}
          rows={3}
          value={draft}
          disabled={disabled}
          onChange={(event) => onDraftChange(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              !event.altKey &&
              !event.ctrlKey &&
              !event.metaKey &&
              !isImeCompositionKeyDown(event)
            ) {
              event.preventDefault()
              onSubmit()
            }
          }}
          placeholder={t(
            'pelago.ide.agentTurn1Placeholder',
            'Plan, Build, or describe a code change…'
          )}
          className="w-full resize-none bg-transparent text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none"
        />

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <DropdownMenu modal={false}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label={t('pelago.ide.agentModeAria', 'Agent interaction mode')}
                      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border border-border bg-muted/60 px-2 text-3xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <InfinityIcon className="size-3" aria-hidden />
                      <span>{modeLabel}</span>
                    </button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={4}>
                  {modeTooltip}
                </TooltipContent>
              </Tooltip>
              <DropdownMenuContent side="top" align="start" sideOffset={4}>
                <DropdownMenuRadioGroup
                  value={agentMode}
                  onValueChange={(val) => {
                    if (val === 'agent' || val === 'plan' || val === 'ask') {
                      onModeChange(val)
                    }
                  }}
                >
                  <DropdownMenuRadioItem
                    value="agent"
                    indicator="check"
                    title={t(
                      'pelago.ide.modeAgentTooltip',
                      'Agent mode — edit files and run workspace tools'
                    )}
                  >
                    {t('pelago.ide.modeAgent', 'Agent')}
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem
                    value="plan"
                    indicator="check"
                    title={t(
                      'pelago.ide.modePlanTooltip',
                      'Plan mode — propose an implementation plan before editing'
                    )}
                  >
                    {t('pelago.ide.modePlan', 'Plan')}
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem
                    value="ask"
                    indicator="check"
                    title={t(
                      'pelago.ide.modeAskTooltip',
                      'Ask mode — read-only Q&A / plan mode without editing files'
                    )}
                  >
                    {t('pelago.ide.modeAsk', 'Ask (Read-only)')}
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>

            {activeFileRelativePath ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    data-pelago-ide-insert-active-file=""
                    disabled={disabled}
                    aria-label={t('pelago.ide.insertActiveFileAria', 'Insert @{{file}}', {
                      file: activeFileRelativePath
                    })}
                    onClick={handleInsertActiveFileRef}
                    className="inline-flex h-6 max-w-32 cursor-pointer items-center gap-0.5 truncate rounded-md border border-border/80 bg-muted/40 px-1.5 font-mono text-3xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <AtSign className="size-3 shrink-0" aria-hidden />
                    <span className="truncate">{basename(activeFileRelativePath)}</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={4}>
                  {t('pelago.ide.insertActiveFileTooltip', 'Insert @{{file}} into prompt', {
                    file: activeFileRelativePath
                  })}
                </TooltipContent>
              </Tooltip>
            ) : null}

            {selectedAgent ? (
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={t('pelago.ide.agentPickerAria', 'Select coding agent')}
                    className="inline-flex h-6 max-w-36 cursor-pointer items-center gap-1 truncate rounded-md px-1.5 text-3xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="truncate">{getAgentLabel(selectedAgent)}</span>
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start" sideOffset={4}>
                  <DropdownMenuRadioGroup
                    value={selectedAgent}
                    onValueChange={(val) => {
                      const matched = availableAgents.find((entry) => entry === val)
                      if (matched) {
                        onAgentChange(matched)
                      }
                    }}
                  >
                    {availableAgents.map((agent) => (
                      <DropdownMenuRadioItem key={agent} value={agent} indicator="check">
                        {getAgentLabel(agent)}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <span className="px-1.5 text-3xs text-muted-foreground">
                {t('pelago.ide.noCodingAgent', 'No coding agent')}
              </span>
            )}
          </div>

          <button
            type="button"
            data-pelago-ide-agent-send=""
            disabled={disabled || !draft.trim()}
            aria-label={t('pelago.ide.sendPrompt', 'Send to AI Agent')}
            onClick={onSubmit}
            className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-35"
          >
            {starting ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <ArrowUp className="size-3.5" aria-hidden />
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
