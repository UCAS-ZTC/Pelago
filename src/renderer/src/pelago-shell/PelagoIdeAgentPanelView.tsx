// Presentational chrome + active/empty view extracted from PelagoIdeAgentPanel.
import type { ComponentProps } from 'react'
import { Sparkles, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type { Bot } from '../../../shared/bot-types'
import { PelagoIdeActiveAgentBody } from './PelagoIdeActiveAgentBody'
import { PelagoIdeAgentComposer, type IdeAgentMode } from './PelagoIdeAgentComposer'
import { PelagoIdeEmployeeSelector } from './PelagoIdeEmployeeSelector'
import {
  PelagoIdeActiveFileChip,
  PelagoIdeAgentEmptyWelcome,
  PelagoIdeAgentResetControl
} from './PelagoIdeAgentHeaderControls'

type ActiveBodyProps = ComponentProps<typeof PelagoIdeActiveAgentBody>

export type PelagoIdeAgentPanelViewProps = {
  panelRef: React.RefObject<HTMLElement | null>
  width: number
  maxWidth: number
  resizable: boolean
  hidden: boolean
  worktreeId: string | null
  resizeHandlers: {
    onMouseDown: React.MouseEventHandler<HTMLDivElement>
    onKeyDown: React.KeyboardEventHandler<HTMLDivElement>
  }
  currentSession: ActiveBodyProps['session'] | null
  viewTab: ActiveBodyProps['viewTab'] | null
  conversationKey: string
  target: ActiveBodyProps['target'] | null
  panelHasFocus: boolean
  setPanelHasFocus: (focused: boolean) => void
  employeeBindingEnabled: boolean
  confirmingReset: boolean
  setConfirmingReset: (confirming: boolean) => void
  localActiveEmployees: readonly Bot[]
  effectivePersonaBotId: string | null
  effectivePersonaBot: Bot | null
  boundEmployeeUnavailable: boolean
  starting: boolean
  activeFileRelativePath: string | null
  gitChangedCount: number
  agentMode: IdeAgentMode
  setAgentMode: (mode: IdeAgentMode) => void
  activeSessionNeedsModelFabricSetup: boolean
  effectiveAgent: TuiAgent | null
  availableAgents: readonly TuiAgent[]
  quickPrompts: readonly string[]
  waitingForFabricReadiness: boolean
  draft: string
  launchError: string | null
  needsModelFabricSetup: boolean
  needsRemoteExternalCliSetup: boolean
  setupAttentionCount: number
  onSelectEmployee: (botId: string | null) => void
  onResetSession: () => void
  onClosePanel: () => void
  onStartPrompt: (prompt: string) => void
  onDraftChange: (draft: string) => void
  onAgentChange: (next: TuiAgent) => void
  onReviewChanges: () => void
  onOpenModelFabricSettings: () => void
  onOpenAgentSettings: () => void
}

export function PelagoIdeAgentPanelView(props: PelagoIdeAgentPanelViewProps): React.JSX.Element {
  const t = useTranslate()
  const {
    panelRef, width, maxWidth, resizable, hidden, worktreeId, resizeHandlers,
    currentSession, viewTab, conversationKey, target, panelHasFocus, setPanelHasFocus,
    employeeBindingEnabled, confirmingReset, setConfirmingReset, localActiveEmployees,
    effectivePersonaBotId, effectivePersonaBot, boundEmployeeUnavailable, starting,
    activeFileRelativePath, gitChangedCount, agentMode, setAgentMode,
    activeSessionNeedsModelFabricSetup, effectiveAgent, availableAgents, quickPrompts,
    waitingForFabricReadiness, draft, launchError, needsModelFabricSetup,
    needsRemoteExternalCliSetup, setupAttentionCount, onSelectEmployee, onResetSession,
    onClosePanel, onStartPrompt, onDraftChange, onAgentChange, onReviewChanges,
    onOpenModelFabricSettings, onOpenAgentSettings
  } = props

  return (
    <aside
      ref={panelRef}
      data-pelago-ide-agent-panel=""
      aria-label={t('pelago.ide.agentPanelAria', 'AI Coding Agent panel')}
      aria-hidden={hidden || undefined}
      onFocusCapture={() => setPanelHasFocus(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setPanelHasFocus(false)
        }
      }}
      className={cn(
        'relative flex h-full shrink-0 flex-col overflow-hidden border-l border-sidebar-border bg-sidebar text-sidebar-foreground',
        hidden && 'hidden'
      )}
      style={{ width }}
    >
      {resizable ? (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-valuenow={width}
          aria-valuemin={280}
          aria-valuemax={Math.max(280, maxWidth)}
          aria-label={t('pelago.ide.resizeAgentPanel', 'Resize AI Agent panel')}
          onMouseDown={resizeHandlers.onMouseDown}
          onKeyDown={resizeHandlers.onKeyDown}
          className="absolute top-0 left-0 z-20 h-full w-1 cursor-col-resize transition-colors hover:bg-primary/40 focus-visible:bg-primary/60 focus-visible:outline-none"
        />
      ) : null}

      <header className="flex h-9 min-h-9 shrink-0 items-center justify-between gap-2 border-b border-sidebar-border px-2.5 select-none">
        <div className="flex min-w-0 items-center gap-1.5">
          <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="truncate text-xs font-medium text-sidebar-foreground">
            {currentSession?.title ?? t('pelago.ide.agentTitle', 'AI Coding Agent')}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {employeeBindingEnabled && !confirmingReset ? (
            <PelagoIdeEmployeeSelector
              employees={localActiveEmployees}
              selectedBotId={effectivePersonaBotId}
              fallbackSelectedName={currentSession?.personaBotName ?? null}
              disabled={!worktreeId || starting}
              onSelect={onSelectEmployee}
            />
          ) : null}

          <PelagoIdeAgentResetControl
            key={currentSession?.sessionId ?? worktreeId ?? 'none'}
            hasActiveSession={currentSession !== null}
            onConfirmReset={onResetSession}
            onConfirmingChange={setConfirmingReset}
          />

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={t('pelago.ide.closeAgentPanel', 'Hide AI Agent panel')}
                onClick={onClosePanel}
              >
                <X className="size-3.5" aria-hidden />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>
              {t('pelago.ide.closeAgentPanel', 'Hide AI Agent panel')}
            </TooltipContent>
          </Tooltip>
        </div>
      </header>

      {currentSession && viewTab && target ? (
        <>
          {boundEmployeeUnavailable ? (
            <div
              data-pelago-ide-bound-employee-unavailable=""
              className="flex shrink-0 items-center justify-between gap-2 border-b border-sidebar-border/70 bg-muted/40 px-2.5 py-1 text-3xs text-muted-foreground"
            >
              <span className="truncate">
                {t(
                  'pelago.ide.employeeSelector.unavailableNotice',
                  'Assigned employee is paused or removed; running as General Assistant.'
                )}
              </span>
              <button
                type="button"
                onClick={() => onSelectEmployee(null)}
                className="shrink-0 cursor-pointer font-medium text-foreground underline underline-offset-2 hover:text-primary"
              >
                {t('pelago.ide.employeeSelector.unbind', 'Reset')}
              </button>
            </div>
          ) : null}
          {activeFileRelativePath ? <PelagoIdeActiveFileChip relativePath={activeFileRelativePath} /> : null}
          <PelagoIdeActiveAgentBody
            session={currentSession}
            viewTab={viewTab}
            conversationKey={conversationKey}
            target={target}
            panelHasFocus={panelHasFocus && !hidden}
            gitChangedCount={gitChangedCount}
            agentMode={agentMode}
            needsModelFabricSetup={activeSessionNeedsModelFabricSetup}
            onModeChange={setAgentMode}
            onReviewChanges={onReviewChanges}
            onOpenModelFabricSettings={onOpenModelFabricSettings}
            onStartNewSession={onResetSession}
          />
        </>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col justify-between overflow-hidden">
          <PelagoIdeAgentEmptyWelcome
            effectiveAgent={effectiveAgent}
            boundEmployeeName={effectivePersonaBot?.name ?? null}
            quickPrompts={quickPrompts}
            disabled={!worktreeId || !target || !effectiveAgent || starting || waitingForFabricReadiness}
            onSelectPrompt={onStartPrompt}
          />
          <PelagoIdeAgentComposer
            worktreeId={worktreeId}
            canSend={target !== null && effectiveAgent !== null && !waitingForFabricReadiness}
            draft={draft}
            starting={starting}
            launchError={launchError}
            needsModelFabricSetup={needsModelFabricSetup}
            needsRemoteExternalCliSetup={needsRemoteExternalCliSetup}
            setupAttentionCount={setupAttentionCount}
            gitChangedCount={gitChangedCount}
            activeFileRelativePath={activeFileRelativePath}
            agentMode={agentMode}
            selectedAgent={effectiveAgent}
            availableAgents={availableAgents}
            onDraftChange={onDraftChange}
            onModeChange={setAgentMode}
            onAgentChange={onAgentChange}
            onSubmit={() => onStartPrompt(draft)}
            onReviewChanges={onReviewChanges}
            onOpenModelFabricSettings={onOpenModelFabricSettings}
            onOpenAgentSettings={onOpenAgentSettings}
          />
        </div>
      )}
    </aside>
  )
}
