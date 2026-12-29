// Right AI Coding Agent Sidebar mounting Pelago's unified multi-thread coding assistant, @ context, and transaction review bar.
import { useCallback, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useKeepFloatingTerminalTriggerClear } from '@/components/floating-terminal/trigger/floating-terminal-trigger-keep-clear'
import { useTranslate } from '@/i18n/use-translate'
import { closeStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-close'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import { formatPelagoIdeAgentName } from './PelagoIdeAgentComposer'
import { PelagoIdeAgentPanelView } from './PelagoIdeAgentPanelView'
import {
  createPelagoIdeAgentThread,
  deletePelagoIdeAgentSession,
  deletePelagoIdeAgentThread,
  renamePelagoIdeAgentThread,
  selectPelagoIdeAgentThread,
  updatePelagoIdeAgentComposerDraft,
  updatePelagoIdeAgentThread
} from './pelago-ide-agent-session-registry'
import type { PelagoIdeModelSelectionRef } from './pelago-ide-agent-session-storage'
import { setPelagoIdeRightAgentOpen, setPelagoIdeRightAgentWidth } from './pelago-ide-layout-store'
import { usePelagoIdeAgentPanel } from './use-pelago-ide-agent-panel'
import { usePelagoIdePaneResize } from './use-pelago-ide-pane-resize'

export function PelagoIdeAgentPanel({
  worktreeId,
  width,
  maxWidth = 560,
  resizable = true,
  hidden = false,
  onClose
}: {
  worktreeId: string | null
  width: number
  maxWidth?: number
  resizable?: boolean
  hidden?: boolean
  onClose?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const panel = usePelagoIdeAgentPanel(worktreeId)
  const [panelHasFocus, setPanelHasFocus] = useState(false)
  const panelRef = useRef<HTMLElement | null>(null)
  useKeepFloatingTerminalTriggerClear(panelRef, !hidden)

  const resizeHandlers = usePelagoIdePaneResize({
    orientation: 'horizontal',
    direction: -1,
    value: width,
    min: 280,
    max: Math.max(280, maxWidth),
    onPreview: (next) => setPelagoIdeRightAgentWidth(next, false),
    onCommit: (next) => setPelagoIdeRightAgentWidth(next, true)
  })

  const {
    effectiveHostId, target, currentSession, starting, effectiveAgent, draftAgentMode,
    draftModelSelection, effectivePersonaBotId, effectivePersonaBot, localActiveEmployees,
    requestSeqRef, setStarting, setLaunchError, setSetupAttentionCount, setDraftExecutionTarget,
    setDraftAgentMode, setSelectedAgent, setDraftModelSelection, setPersonaBotId
  } = panel

  const handleNewThread = useCallback(() => {
    requestSeqRef.current += 1
    setStarting(false)
    setLaunchError(null)
    setSetupAttentionCount(0)
    setDraftExecutionTarget('local')
    if (!worktreeId) {
      return
    }
    createPelagoIdeAgentThread(effectiveHostId, worktreeId, {
      agent: effectiveAgent ?? 'pelago-direct',
      agentMode: draftAgentMode,
      executionTarget: 'local',
      personaBotId: effectivePersonaBotId ?? undefined,
      personaBotName: effectivePersonaBot?.name ?? undefined,
      modelSelection: draftModelSelection
    })
  }, [
    draftAgentMode, draftModelSelection, effectiveAgent, effectiveHostId,
    effectivePersonaBot?.name, effectivePersonaBotId, requestSeqRef, setDraftExecutionTarget,
    setLaunchError, setSetupAttentionCount, setStarting, worktreeId
  ])

  const handleSelectThread = useCallback(
    (threadId: string) => {
      if (!worktreeId) {
        return
      }
      requestSeqRef.current += 1
      setStarting(false)
      setLaunchError(null)
      const selected = selectPelagoIdeAgentThread(effectiveHostId, worktreeId, threadId)
      if (selected) {
        setDraftAgentMode(selected.agentMode)
        setSelectedAgent(selected.agent)
        if (selected.modelSelection !== undefined) {
          setDraftModelSelection(selected.modelSelection)
        }
      }
    },
    [effectiveHostId, requestSeqRef, setDraftAgentMode, setDraftModelSelection, setLaunchError, setSelectedAgent, setStarting, worktreeId]
  )

  const handleRenameThread = useCallback(
    (threadId: string, title: string) => {
      if (worktreeId) {
        renamePelagoIdeAgentThread(effectiveHostId, worktreeId, threadId, title)
      }
    },
    [effectiveHostId, worktreeId]
  )

  const handleDeleteThread = useCallback(
    (threadId: string) => {
      if (!worktreeId) {
        return
      }
      const deleted = deletePelagoIdeAgentThread(effectiveHostId, worktreeId, threadId)
      if (deleted?.sessionId && target) {
        void closeStructuredAgentSession(target, deleted.sessionId).catch(() => undefined)
      }
    },
    [effectiveHostId, target, worktreeId]
  )

  const handleWorktreeCleared = useCallback(
    (threadId: string) => {
      if (worktreeId) {
        updatePelagoIdeAgentThread(effectiveHostId, worktreeId, threadId, {
          executionTarget: 'local',
          targetWorktreeId: undefined,
          targetBranch: undefined
        })
      }
    },
    [effectiveHostId, worktreeId]
  )

  const handleResetSession = useCallback(() => {
    requestSeqRef.current += 1
    setStarting(false)
    setLaunchError(null)
    setSetupAttentionCount(0)
    if (!worktreeId) {
      return
    }
    const prev = deletePelagoIdeAgentSession(effectiveHostId, worktreeId)
    if (prev && target) {
      void closeStructuredAgentSession(target, prev.sessionId).catch(() => undefined)
    }
  }, [effectiveHostId, requestSeqRef, setLaunchError, setSetupAttentionCount, setStarting, target, worktreeId])

  const switchActiveSessionToNewThread = useCallback(
    (nextAgent: TuiAgent, nextModelSelection?: PelagoIdeModelSelectionRef | null) => {
      if (!worktreeId) {
        return
      }
      const preservedDraft = panel.draft
      const preservedMode = panel.effectiveMode
      requestSeqRef.current += 1
      setStarting(false)
      setLaunchError(null)
      setSetupAttentionCount(0)
      setDraftExecutionTarget('local')
      if (nextModelSelection !== undefined) {
        setDraftModelSelection(nextModelSelection)
      }
      const created = createPelagoIdeAgentThread(effectiveHostId, worktreeId, {
        agent: nextAgent,
        agentMode: preservedMode,
        executionTarget: 'local',
        personaBotId: effectivePersonaBotId ?? undefined,
        personaBotName: effectivePersonaBot?.name ?? undefined,
        modelSelection: nextModelSelection ?? draftModelSelection
      })
      updatePelagoIdeAgentThread(effectiveHostId, worktreeId, created.threadId, {
        agent: nextAgent,
        agentMode: preservedMode,
        executionTarget: 'local',
        ...(nextModelSelection !== undefined ? { modelSelection: nextModelSelection } : {})
      })
      updatePelagoIdeAgentComposerDraft(
        effectiveHostId,
        worktreeId,
        { draft: preservedDraft, selectedAgent: nextAgent, agentMode: preservedMode },
        created.threadId
      )
      const label =
        nextAgent === 'pelago-direct' && nextModelSelection?.modelId
          ? nextModelSelection.modelId
          : formatPelagoIdeAgentName(nextAgent, t)
      toast.info(
        t('pelago.ide.composer.newThreadSwitchedToast', 'Switched engine — started a new thread with {{engine}} (previous thread kept in history).', {
          engine: label
        })
      )
    },
    [
      draftModelSelection,
      effectiveHostId,
      effectivePersonaBot?.name,
      effectivePersonaBotId,
      panel.draft,
      panel.effectiveMode,
      requestSeqRef,
      setDraftExecutionTarget,
      setDraftModelSelection,
      setLaunchError,
      setSetupAttentionCount,
      setStarting,
      t,
      worktreeId
    ]
  )

  const handlePanelModelSelect = useCallback(
    (selection: PelagoIdeModelSelectionRef) => {
      if (currentSession && currentSession.agent !== 'pelago-direct') {
        switchActiveSessionToNewThread('pelago-direct', selection)
        return
      }
      panel.handleModelSelect(selection)
    },
    [currentSession, panel, switchActiveSessionToNewThread]
  )

  const handlePanelAgentChange = useCallback(
    (next: TuiAgent) => {
      if (currentSession && next !== currentSession.agent) {
        switchActiveSessionToNewThread(next)
        return
      }
      setLaunchError(null)
      setSetupAttentionCount(0)
      setSelectedAgent(next)
      if (worktreeId && panel.activeThread && !currentSession) {
        updatePelagoIdeAgentThread(effectiveHostId, worktreeId, panel.activeThread.threadId, {
          agent: next
        })
      }
    },
    [
      currentSession,
      effectiveHostId,
      panel.activeThread,
      setLaunchError,
      setSelectedAgent,
      setSetupAttentionCount,
      switchActiveSessionToNewThread,
      worktreeId
    ]
  )

  const handleSelectEmployee = useCallback(
    (nextBotId: string | null) => {
      setPersonaBotId(nextBotId)
      const currentBound = currentSession?.personaBotId ?? null
      if (starting || (currentSession && currentBound !== nextBotId)) {
        handleNewThread()
      }
      const nextBot = nextBotId
        ? localActiveEmployees.find((entry) => entry.id === nextBotId)
        : null
      toast.info(
        nextBot
          ? t('pelago.ide.employeeSelector.switchedToEmployee', 'Assigned {{name}} to assist this workspace.', { name: nextBot.name })
          : t('pelago.ide.employeeSelector.switchedToGeneral', 'Switched to General Assistant for this workspace.')
      )
    },
    [currentSession, handleNewThread, localActiveEmployees, setPersonaBotId, starting, t]
  )

  const conversationKey = currentSession ? `${effectiveHostId}:${currentSession.sessionId}` : ''
  const viewTab = useMemo(
    () =>
      currentSession && worktreeId
        ? { tabId: currentSession.tabId, worktreeId, conversation: conversationKey }
        : null,
    [conversationKey, currentSession, worktreeId]
  )

  return (
    <PelagoIdeAgentPanelView
      panelRef={panelRef}
      width={width}
      maxWidth={maxWidth}
      resizable={resizable}
      hidden={hidden}
      worktreeId={worktreeId}
      worktreePath={panel.remoteRootPath}
      hostId={effectiveHostId}
      isGitWorkspace={panel.isGitWorkspace}
      resizeHandlers={resizeHandlers}
      threads={panel.threads}
      activeThread={panel.activeThread}
      currentSession={currentSession}
      viewTab={viewTab}
      conversationKey={conversationKey}
      target={target}
      panelHasFocus={panelHasFocus}
      setPanelHasFocus={setPanelHasFocus}
      employeeBindingEnabled={panel.employeeBindingEnabled}
      localActiveEmployees={localActiveEmployees}
      effectivePersonaBotId={effectivePersonaBotId}
      effectivePersonaBot={effectivePersonaBot}
      boundEmployeeUnavailable={panel.boundEmployeeUnavailable}
      starting={starting}
      activeFileRelativePath={panel.activeFileRelativePath}
      agentMode={panel.effectiveMode}
      executionTarget={panel.executionTarget}
      setAgentMode={panel.handleModeChange}
      setExecutionTarget={panel.handleExecutionTargetChange}
      activeSessionNeedsModelFabricSetup={panel.activeSessionNeedsModelFabricSetup}
      effectiveAgent={effectiveAgent}
      availableAgents={panel.availableAgents}
      providers={panel.fabricProviders}
      routeGroups={panel.fabricRouteGroups}
      activeModelSelection={panel.effectiveModelSelection}
      defaultModelFabric={panel.runnableDefaultModelFabric}
      quickPrompts={panel.quickPrompts}
      waitingForFabricReadiness={panel.waitingForFabricReadiness}
      draft={panel.draft}
      launchError={panel.launchError}
      needsModelFabricSetup={panel.needsModelFabricSetup}
      setupAttentionCount={panel.setupAttentionCount}
      onSelectEmployee={handleSelectEmployee}
      onSelectThread={handleSelectThread}
      onNewThread={handleNewThread}
      onRenameThread={handleRenameThread}
      onDeleteThread={handleDeleteThread}
      onWorktreeCleared={handleWorktreeCleared}
      onResetSession={handleResetSession}
      onClosePanel={() => (onClose ? onClose() : setPelagoIdeRightAgentOpen(false))}
      onStartPrompt={(payload) => void panel.startSessionWithPrompt(payload)}
      onDraftChange={panel.setDraft}
      onModelSelect={handlePanelModelSelect}
      onAgentChange={handlePanelAgentChange}
      onReviewChanges={panel.handleReviewChanges}
      onOpenModelFabricSettings={panel.handleOpenModelFabricSettings}
    />
  )
}
