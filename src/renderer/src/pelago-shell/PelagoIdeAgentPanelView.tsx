// Presentational chrome + active/empty view for PelagoIdeAgentPanel with unified composer & multi-thread switcher.
import type { ComponentProps } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type { Bot } from '../../../shared/bot-types'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type {
  ModelFabricProvider,
  ModelFabricRouteGroup
} from '../../../shared/model-fabric/model-fabric-schemas'
import { PelagoIdeActiveAgentBody } from './PelagoIdeActiveAgentBody'
import { PelagoIdeAgentEmptyWelcome } from './PelagoIdeAgentHeaderControls'
import type { IdeAgentMode } from './PelagoIdeAgentModeSelector'
import { PelagoIdeThreadSwitcher } from './PelagoIdeThreadSwitcher'
import { PelagoIdeTransactionReviewBar } from './PelagoIdeTransactionReviewBar'
import { PelagoIdeUnifiedComposer } from './PelagoIdeUnifiedComposer'
import type {
  PelagoIdeAgentThreadRecord,
  PelagoIdeExecutionTarget
} from './pelago-ide-agent-session-registry'
import type { PelagoIdeModelSelectionRef } from './pelago-ide-agent-session-storage'

type ActiveBodyProps = ComponentProps<typeof PelagoIdeActiveAgentBody>

export type PelagoIdeAgentPanelViewProps = {
  panelRef: React.RefObject<HTMLElement | null>
  width: number
  maxWidth: number
  resizable: boolean
  hidden: boolean
  worktreeId: string | null
  worktreePath: string | null
  hostId: ExecutionHostId
  isGitWorkspace: boolean
  resizeHandlers: {
    onMouseDown: React.MouseEventHandler<HTMLDivElement>
    onKeyDown: React.KeyboardEventHandler<HTMLDivElement>
  }
  threads: readonly PelagoIdeAgentThreadRecord[]
  activeThread: PelagoIdeAgentThreadRecord | null
  currentSession: ActiveBodyProps['session'] | null
  viewTab: ActiveBodyProps['viewTab'] | null
  conversationKey: string
  target: ActiveBodyProps['target'] | null
  panelHasFocus: boolean
  setPanelHasFocus: (focused: boolean) => void
  employeeBindingEnabled: boolean
  localActiveEmployees: readonly Bot[]
  effectivePersonaBotId: string | null
  effectivePersonaBot: Bot | null
  boundEmployeeUnavailable: boolean
  starting: boolean
  activeFileRelativePath: string | null
  agentMode: IdeAgentMode
  executionTarget: PelagoIdeExecutionTarget
  setAgentMode: (mode: IdeAgentMode) => void
  setExecutionTarget: (next: PelagoIdeExecutionTarget) => void
  activeSessionNeedsModelFabricSetup: boolean
  effectiveAgent: TuiAgent | null
  availableAgents: readonly TuiAgent[]
  providers: readonly ModelFabricProvider[]
  routeGroups: readonly ModelFabricRouteGroup[]
  activeModelSelection: PelagoIdeModelSelectionRef | null
  defaultModelFabric: PelagoIdeModelSelectionRef | null
  quickPrompts: readonly string[]
  waitingForFabricReadiness: boolean
  draft: string
  launchError: string | null
  needsModelFabricSetup: boolean
  setupAttentionCount: number
  onSelectEmployee: (botId: string | null) => void
  onSelectThread: (threadId: string) => void
  onNewThread: () => void
  onRenameThread: (threadId: string, title: string) => void
  onDeleteThread: (threadId: string) => void
  onWorktreeCleared: (threadId: string) => void
  onResetSession: () => void
  onClosePanel: () => void
  onStartPrompt: (payload: { prompt: string; contextBlocks?: string }) => void
  onDraftChange: (draft: string) => void
  onModelSelect: (selection: PelagoIdeModelSelectionRef) => void
  onAgentChange: (next: TuiAgent) => void
  onReviewChanges: () => void
  onOpenModelFabricSettings: () => void
}

export function PelagoIdeAgentPanelView(props: PelagoIdeAgentPanelViewProps): React.JSX.Element {
  const t = useTranslate()
  const {
    panelRef, width, maxWidth, resizable, hidden, worktreeId, worktreePath, hostId, isGitWorkspace,
    resizeHandlers, threads, activeThread, currentSession, viewTab, conversationKey, target,
    panelHasFocus, setPanelHasFocus, employeeBindingEnabled, localActiveEmployees, effectivePersonaBotId,
    effectivePersonaBot, boundEmployeeUnavailable, starting, activeFileRelativePath, agentMode,
    executionTarget, setAgentMode, setExecutionTarget, activeSessionNeedsModelFabricSetup,
    effectiveAgent, availableAgents, providers, routeGroups, activeModelSelection, defaultModelFabric,
    quickPrompts, waitingForFabricReadiness, draft, launchError, needsModelFabricSetup,
    setupAttentionCount, onSelectEmployee, onSelectThread, onNewThread, onRenameThread,
    onDeleteThread, onWorktreeCleared, onResetSession, onClosePanel, onStartPrompt, onDraftChange,
    onModelSelect, onAgentChange, onReviewChanges, onOpenModelFabricSettings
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

      <header className="flex h-9 min-h-9 shrink-0 items-center justify-between gap-1 border-b border-sidebar-border px-2 select-none">
        <PelagoIdeThreadSwitcher
          threads={threads}
          activeThread={activeThread}
          target={target}
          disabled={!worktreeId || starting}
          onSelectThread={onSelectThread}
          onNewThread={onNewThread}
          onRenameThread={onRenameThread}
          onDeleteThread={onDeleteThread}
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
      </header>

      {currentSession && viewTab && target && worktreeId ? (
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
          <PelagoIdeActiveAgentBody
            key={currentSession.sessionId}
            session={currentSession}
            activeThread={activeThread}
            viewTab={viewTab}
            conversationKey={conversationKey}
            target={target}
            hostId={hostId}
            worktreeId={worktreeId}
            worktreePath={worktreePath}
            isGitWorkspace={isGitWorkspace}
            panelHasFocus={panelHasFocus && !hidden}
            draft={draft}
            activeFileRelativePath={activeFileRelativePath}
            agentMode={agentMode}
            selectedAgent={effectiveAgent}
            availableAgents={availableAgents}
            providers={providers}
            routeGroups={routeGroups}
            activeModelSelection={activeModelSelection}
            defaultModelFabric={defaultModelFabric}
            employeeBindingEnabled={employeeBindingEnabled}
            employees={localActiveEmployees}
            selectedBotId={effectivePersonaBotId}
            fallbackBotName={currentSession.personaBotName ?? null}
            needsModelFabricSetup={activeSessionNeedsModelFabricSetup}
            onDraftChange={onDraftChange}
            onModeChange={setAgentMode}
            onModelSelect={onModelSelect}
            onAgentChange={onAgentChange}
            onSelectEmployee={onSelectEmployee}
            onReviewChanges={onReviewChanges}
            onOpenModelFabricSettings={onOpenModelFabricSettings}
            onStartNewSession={onResetSession}
            onWorktreeCleared={onWorktreeCleared}
          />
        </>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col justify-between overflow-hidden">
          <PelagoIdeAgentEmptyWelcome
            effectiveAgent={effectiveAgent}
            boundEmployeeName={effectivePersonaBot?.name ?? null}
            quickPrompts={quickPrompts}
            disabled={!worktreeId || !target || !effectiveAgent || starting || waitingForFabricReadiness}
            onSelectPrompt={(prompt) => onStartPrompt({ prompt })}
          />
          <div className="shrink-0 space-y-2 border-t border-sidebar-border/80 bg-sidebar/40 p-2.5">
            <PelagoIdeTransactionReviewBar
              workspaceWorktreeId={worktreeId}
              hostId={hostId}
              target={target}
              activeThread={activeThread}
              isGitWorkspace={isGitWorkspace}
              onWorktreeCleared={onWorktreeCleared}
            />
            <PelagoIdeUnifiedComposer
              key={activeThread?.threadId ?? 'default'}
              worktreeId={worktreeId}
              worktreePath={worktreePath}
              hostId={hostId}
              isGitWorkspace={isGitWorkspace}
              canSend={target !== null && effectiveAgent !== null && !waitingForFabricReadiness}
              draft={draft}
              starting={starting}
              hasStartedSession={false}
              launchError={launchError}
              needsModelFabricSetup={needsModelFabricSetup}
              setupAttentionCount={setupAttentionCount}
              activeFileRelativePath={activeFileRelativePath}
              agentMode={agentMode}
              executionTarget={executionTarget}
              targetBranch={activeThread?.targetBranch}
              selectedAgent={effectiveAgent}
              availableAgents={availableAgents}
              providers={providers}
              routeGroups={routeGroups}
              activeModelSelection={activeModelSelection}
              defaultModelFabric={defaultModelFabric}
              employeeBindingEnabled={employeeBindingEnabled}
              employees={localActiveEmployees}
              selectedBotId={effectivePersonaBotId}
              fallbackBotName={effectivePersonaBot?.name ?? null}
              onDraftChange={onDraftChange}
              onModeChange={setAgentMode}
              onExecutionTargetChange={setExecutionTarget}
              onModelSelect={onModelSelect}
              onAgentChange={onAgentChange}
              onSelectEmployee={onSelectEmployee}
              onSubmit={onStartPrompt}
              onReviewChanges={onReviewChanges}
              onOpenModelFabricSettings={onOpenModelFabricSettings}
            />
          </div>
        </div>
      )}
    </aside>
  )
}
