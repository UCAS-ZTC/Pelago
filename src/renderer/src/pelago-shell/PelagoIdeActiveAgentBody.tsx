// Active structured NativeChatView body rendered inside PelagoIdeAgentPanel's right sidebar with unified composer & review bar.
import { Suspense, useCallback, useMemo, useRef, useState } from 'react'
import { MessageSquarePlus, SlidersHorizontal } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { useBotForWorkspace } from '@/components/bots/bot-workspace'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { NativeChatComposerEditorOwner } from '@/components/native-chat/composer/editor/native-chat-composer-editor-owner'
import { NativeChatHostOutageOwner } from '@/components/native-chat/host-access/native-chat-host-outage-owner'
import { NativeChatPaneLifetime } from '@/components/native-chat/pane/ownership/native-chat-pane-lifetime'
import { NativeChatViewTabContext } from '@/components/native-chat/pane/ownership/native-chat-view-memory'
import {
  IDE_ASK_MODE_PROMPT_PREFIX,
  NativeChatIdeModeContext,
  type NativeChatIdeLiveController,
  type NativeChatIdeLiveSnapshot,
  type NativeChatIdeReportedMode
} from '@/components/native-chat/session/options/structured/native-chat-ide-mode-context'
import { ActivityPortalContainer } from '@/components/ui/activity-portal-container'
import { useTranslate } from '@/i18n/use-translate'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type { Bot } from '../../../shared/bot-types'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type {
  ModelFabricProvider,
  ModelFabricRouteGroup
} from '../../../shared/model-fabric/model-fabric-schemas'
import type { RuntimeClientTarget } from '../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { IdeAgentMode } from './PelagoIdeAgentModeSelector'
import { PelagoIdeTransactionReviewBar } from './PelagoIdeTransactionReviewBar'
import { PelagoIdeUnifiedComposer } from './PelagoIdeUnifiedComposer'
import { isPelagoIdeEmployeeHere } from './pelago-ide-employee-here'
import type {
  PelagoIdeAgentSessionRecord,
  PelagoIdeAgentThreadRecord
} from './pelago-ide-agent-session-registry'
import type {
  PelagoIdeExecutionTarget,
  PelagoIdeModelSelectionRef
} from './pelago-ide-agent-session-storage'

const NativeChatView = lazy(() => import('@/components/native-chat/NativeChatView'))

const INITIAL_LIVE_SNAPSHOT: NativeChatIdeLiveSnapshot = {
  isWorking: false,
  canStop: false,
  stopPressed: false,
  sendOut: false,
  activeModelOption: null,
  admitsAsk: false,
  modelChoices: []
}

function parseModelOption(raw: string | null): PelagoIdeModelSelectionRef | null {
  if (!raw) {
    return null
  }
  const slash = raw.indexOf('/')
  if (slash <= 0 || slash >= raw.length - 1) {
    return null
  }
  return { providerId: raw.slice(0, slash), modelId: raw.slice(slash + 1) }
}

export function PelagoIdeActiveAgentBody({
  session,
  activeThread,
  viewTab,
  conversationKey,
  target,
  hostId,
  worktreeId,
  worktreePath,
  isGitWorkspace,
  panelHasFocus,
  draft,
  activeFileRelativePath,
  agentMode,
  selectedAgent: _selectedAgent,
  availableAgents,
  providers,
  routeGroups,
  activeModelSelection,
  defaultModelFabric,
  employeeBindingEnabled,
  employees,
  selectedBotId,
  fallbackBotName,
  needsModelFabricSetup = false,
  onDraftChange,
  onModeChange,
  onModelSelect,
  onAgentChange,
  onSelectEmployee,
  onReviewChanges,
  onOpenModelFabricSettings,
  onStartNewSession,
  onWorktreeCleared
}: {
  session: PelagoIdeAgentSessionRecord
  activeThread: PelagoIdeAgentThreadRecord | null
  viewTab: { tabId: string; worktreeId: string; conversation: string }
  conversationKey: string
  target: RuntimeClientTarget
  hostId: ExecutionHostId
  worktreeId: string
  worktreePath: string | null
  isGitWorkspace: boolean
  panelHasFocus: boolean
  draft: string
  activeFileRelativePath: string | null
  agentMode: IdeAgentMode
  selectedAgent: TuiAgent | null
  availableAgents: readonly TuiAgent[]
  providers: readonly ModelFabricProvider[]
  routeGroups: readonly ModelFabricRouteGroup[]
  activeModelSelection: PelagoIdeModelSelectionRef | null
  defaultModelFabric: PelagoIdeModelSelectionRef | null
  employeeBindingEnabled: boolean
  employees: readonly Bot[]
  selectedBotId: string | null
  fallbackBotName: string | null
  needsModelFabricSetup?: boolean
  onDraftChange: (draft: string) => void
  onModeChange: (mode: IdeAgentMode) => void
  onModelSelect: (selection: PelagoIdeModelSelectionRef) => void
  onAgentChange: (agent: TuiAgent) => void
  onSelectEmployee: (botId: string | null) => void
  onReviewChanges: () => void
  onOpenModelFabricSettings?: () => void
  onStartNewSession?: () => void
  onWorktreeCleared: (threadId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [modeChange, setModeChange] = useState<{ sessionId: string; version: number }>({
    sessionId: session.sessionId,
    version: 0
  })
  const [pendingModelOption, setPendingModelOption] = useState<{
    sessionId: string
    value: string
    version: number
  } | null>(null)
  const [liveSnapshot, setLiveSnapshot] = useState<{
    sessionId: string
    snapshot: NativeChatIdeLiveSnapshot
  }>({ sessionId: session.sessionId, snapshot: INITIAL_LIVE_SNAPSHOT })
  const liveControllerRef = useRef<NativeChatIdeLiveController | null>(null)

  const modeChangeVersion = modeChange.sessionId === session.sessionId ? modeChange.version : 0
  const currentLiveSnapshot =
    liveSnapshot.sessionId === session.sessionId ? liveSnapshot.snapshot : INITIAL_LIVE_SNAPSHOT

  const registerLiveController = useCallback((ctrl: NativeChatIdeLiveController | null) => {
    liveControllerRef.current = ctrl
  }, [])

  const handleLiveSnapshotChange = useCallback(
    (snapshot: NativeChatIdeLiveSnapshot) => {
      setLiveSnapshot({ sessionId: session.sessionId, snapshot })
    },
    [session.sessionId]
  )

  const handleModeChange = useCallback(
    (next: IdeAgentMode) => {
      onModeChange(next)
      setModeChange((prev) => ({
        sessionId: session.sessionId,
        version: prev.sessionId === session.sessionId ? prev.version + 1 : 1
      }))
    },
    [onModeChange, session.sessionId]
  )

  const handleInteractionModeSynced = useCallback(
    (interactionMode: NativeChatIdeReportedMode) => {
      if (interactionMode === 'default' && agentMode !== 'agent') {
        onModeChange('agent')
      } else if (interactionMode === 'plan' && agentMode !== 'plan') {
        onModeChange('plan')
      } else if (interactionMode === 'ask' && agentMode !== 'ask') {
        onModeChange('ask')
      }
    },
    [agentMode, onModeChange]
  )

  const activePendingModel = useMemo(
    () =>
      pendingModelOption && pendingModelOption.sessionId === session.sessionId
        ? { value: pendingModelOption.value, version: pendingModelOption.version }
        : null,
    [pendingModelOption, session.sessionId]
  )

  const workspaceBot = useBotForWorkspace(worktreeId)
  const employeeHere = isPelagoIdeEmployeeHere({
    hostId,
    selectedAgent: session.agent,
    employeeBindingEnabled,
    employees,
    selectedBotId,
    workspaceBot
  })
  const ideModeBridge = useMemo(
    () => ({
      agentMode,
      modeChangeVersion,
      onInteractionModeSynced: handleInteractionModeSynced,
      pendingModelOption: activePendingModel,
      registerLiveController,
      onLiveSnapshotChange: handleLiveSnapshotChange,
      employeeHere
    }),
    [
      activePendingModel,
      agentMode,
      employeeHere,
      handleInteractionModeSynced,
      handleLiveSnapshotChange,
      modeChangeVersion,
      registerLiveController
    ]
  )

  const handleModelSelect = useCallback(
    (selection: PelagoIdeModelSelectionRef) => {
      if (session.agent !== 'pelago-direct') {
        if (currentLiveSnapshot.isWorking) {
          return
        }
        onModelSelect(selection)
        return
      }
      onModelSelect(selection)
      const optionValue = `${selection.providerId}/${selection.modelId}`
      setPendingModelOption((prev) => ({
        sessionId: session.sessionId,
        value: optionValue,
        version: prev && prev.sessionId === session.sessionId ? prev.version + 1 : 1
      }))
      void liveControllerRef.current?.setOption?.('model', optionValue)
    },
    [currentLiveSnapshot.isWorking, onModelSelect, session.agent, session.sessionId]
  )

  const handleAgentChange = useCallback(
    (nextAgent: TuiAgent) => {
      if (nextAgent === session.agent || currentLiveSnapshot.isWorking) {
        return
      }
      onAgentChange(nextAgent)
    },
    [currentLiveSnapshot.isWorking, onAgentChange, session.agent]
  )

  const handleSubmit = useCallback(
    ({ prompt, contextBlocks }: { prompt: string; contextBlocks: string }) => {
      const prefix =
        agentMode === 'ask' && !currentLiveSnapshot.admitsAsk && session.agent !== 'pelago-direct'
          ? IDE_ASK_MODE_PROMPT_PREFIX
          : ''
      const outgoing = contextBlocks
        ? `${prefix}${contextBlocks}\n\n${prompt}`
        : `${prefix}${prompt}`
      const outcome = liveControllerRef.current?.send?.(outgoing)
      if (outcome) {
        onDraftChange('')
      }
    },
    [agentMode, currentLiveSnapshot.admitsAsk, onDraftChange, session.agent]
  )

  const handleStop = useCallback(() => {
    void liveControllerRef.current?.stop?.()
  }, [])

  const resolvedModelSelection =
    parseModelOption(currentLiveSnapshot.activeModelOption) ?? activeModelSelection
  const executionTarget: PelagoIdeExecutionTarget = activeThread?.executionTarget ?? 'local'

  return (
    <div
      data-pelago-ide-active-agent-body=""
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {needsModelFabricSetup ? (
        <div
          role="alert"
          data-pelago-ide-active-direct-setup=""
          className="shrink-0 space-y-1.5 border-b border-destructive/40 bg-destructive/10 px-2.5 py-2 text-2xs leading-relaxed text-foreground"
        >
          <p className="font-medium text-destructive">
            {t(
              'pelago.ide.activeDirectNeedsProvider',
              'No Model Routing Center provider is configured. Add an API key or local Ollama model to continue this Pelago Direct session, or start a new chat with another agent.'
            )}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            {onOpenModelFabricSettings ? (
              <button
                type="button"
                data-pelago-ide-open-model-fabric=""
                onClick={onOpenModelFabricSettings}
                className="inline-flex cursor-pointer items-center gap-1 rounded border border-sidebar-border bg-background px-2 py-0.5 text-3xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <SlidersHorizontal className="size-3" aria-hidden />
                <span>{t('pelago.ide.configureModelFabric', 'Configure Model Routing Center')}</span>
              </button>
            ) : null}
            {onStartNewSession ? (
              <button
                type="button"
                data-pelago-ide-switch-agent-reset=""
                onClick={onStartNewSession}
                className="inline-flex cursor-pointer items-center gap-1 rounded border border-sidebar-border bg-background px-2 py-0.5 text-3xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <MessageSquarePlus className="size-3" aria-hidden />
                <span>{t('pelago.ide.threads.newThread', 'New Thread')}</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Hide NativeChatComposer's divergent field inside IDE active body so the exact same PelagoIdeUnifiedComposer renders below. */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden [&_[data-composer-field]]:hidden">
        <RecoverableRenderErrorBoundary
          boundaryId="ide.agent"
          surface="sidebar"
          compact
          resetKey={session.sessionId}
        >
          <NativeChatViewTabContext value={viewTab}>
            <NativeChatPaneLifetime isVisible conversationKey={conversationKey}>
              <NativeChatHostOutageOwner target={target}>
                <NativeChatComposerEditorOwner>
                  <ActivityPortalContainer visible>
                    <NativeChatIdeModeContext.Provider value={ideModeBridge}>
                      <Suspense fallback={null}>
                        <NativeChatView
                          key={session.sessionId}
                          mode="structured"
                          tabId={session.tabId}
                          sessionId={session.sessionId}
                          agent={session.agent}
                          isVisible
                          isFocusedGroup={panelHasFocus}
                          target={target}
                        />
                      </Suspense>
                    </NativeChatIdeModeContext.Provider>
                  </ActivityPortalContainer>
                </NativeChatComposerEditorOwner>
              </NativeChatHostOutageOwner>
            </NativeChatPaneLifetime>
          </NativeChatViewTabContext>
        </RecoverableRenderErrorBoundary>
      </div>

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
          key={activeThread?.threadId ?? session.sessionId}
          worktreeId={worktreeId}
          worktreePath={worktreePath}
          hostId={hostId}
          isGitWorkspace={isGitWorkspace}
          canSend={!currentLiveSnapshot.sendOut}
          draft={draft}
          isWorking={currentLiveSnapshot.isWorking}
          canStop={currentLiveSnapshot.canStop}
          isStopping={currentLiveSnapshot.stopPressed}
          hasStartedSession
          activeFileRelativePath={activeFileRelativePath}
          agentMode={agentMode}
          executionTarget={executionTarget}
          targetBranch={activeThread?.targetBranch}
          selectedAgent={session.agent}
          availableAgents={availableAgents}
          providers={providers}
          routeGroups={routeGroups}
          activeModelSelection={resolvedModelSelection}
          defaultModelFabric={defaultModelFabric}
          employeeBindingEnabled={employeeBindingEnabled}
          employees={employees}
          selectedBotId={selectedBotId}
          fallbackBotName={fallbackBotName}
          onDraftChange={onDraftChange}
          onModeChange={handleModeChange}
          onExecutionTargetChange={() => undefined}
          onModelSelect={handleModelSelect}
          onAgentChange={handleAgentChange}
          onSelectEmployee={onSelectEmployee}
          onSubmit={handleSubmit}
          onStop={handleStop}
          onReviewChanges={onReviewChanges}
          onOpenModelFabricSettings={onOpenModelFabricSettings}
        />
      </div>
    </div>
  )
}
