// Active structured NativeChatView body rendered inside PelagoIdeAgentPanel's right sidebar.
import { Suspense, useCallback, useMemo, useState } from 'react'
import { MessageSquarePlus, SlidersHorizontal } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { NativeChatComposerEditorOwner } from '@/components/native-chat/composer/editor/native-chat-composer-editor-owner'
import { NativeChatHostOutageOwner } from '@/components/native-chat/host-access/native-chat-host-outage-owner'
import { NativeChatPaneLifetime } from '@/components/native-chat/pane/ownership/native-chat-pane-lifetime'
import { NativeChatViewTabContext } from '@/components/native-chat/pane/ownership/native-chat-view-memory'
import { NativeChatIdeModeContext } from '@/components/native-chat/session/options/structured/native-chat-ide-mode-context'
import { ActivityPortalContainer } from '@/components/ui/activity-portal-container'
import { useTranslate } from '@/i18n/use-translate'
import type { RuntimeClientTarget } from '../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { PelagoIdeChangedFilesBar, type IdeAgentMode } from './PelagoIdeAgentComposer'
import { PelagoIdeAgentModeSelector } from './PelagoIdeAgentModeSelector'
import type { PelagoIdeAgentSessionRecord } from './pelago-ide-agent-session-registry'

const NativeChatView = lazy(() => import('@/components/native-chat/NativeChatView'))

export function PelagoIdeActiveAgentBody({
  session,
  viewTab,
  conversationKey,
  target,
  panelHasFocus,
  gitChangedCount,
  agentMode,
  needsModelFabricSetup = false,
  onModeChange,
  onReviewChanges,
  onOpenModelFabricSettings,
  onStartNewSession
}: {
  session: PelagoIdeAgentSessionRecord
  viewTab: { tabId: string; worktreeId: string; conversation: string }
  conversationKey: string
  target: RuntimeClientTarget
  panelHasFocus: boolean
  gitChangedCount: number
  agentMode: IdeAgentMode
  needsModelFabricSetup?: boolean
  onModeChange: (mode: IdeAgentMode) => void
  onReviewChanges: () => void
  onOpenModelFabricSettings?: () => void
  onStartNewSession?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [modeChange, setModeChange] = useState<{ sessionId: string; version: number }>({
    sessionId: session.sessionId,
    version: 0
  })
  const modeChangeVersion = modeChange.sessionId === session.sessionId ? modeChange.version : 0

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
    (interactionMode: 'default' | 'plan') => {
      if (interactionMode === 'default' && agentMode !== 'agent') {
        onModeChange('agent')
      } else if (interactionMode === 'plan' && agentMode === 'agent') {
        onModeChange('plan')
      }
    },
    [agentMode, onModeChange]
  )

  const ideModeBridge = useMemo(
    () => ({
      agentMode,
      modeChangeVersion,
      onInteractionModeSynced: handleInteractionModeSynced
    }),
    [agentMode, handleInteractionModeSynced, modeChangeVersion]
  )

  const modeHint =
    agentMode === 'ask'
      ? t('pelago.ide.activeModeAskHint', 'Read-only Q&A')
      : agentMode === 'plan'
        ? t('pelago.ide.activeModePlanHint', 'Plan before editing')
        : t('pelago.ide.activeModeAgentHint', 'Edit & run tools')

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <div
        data-pelago-ide-active-mode-bar=""
        className="flex shrink-0 items-center justify-between gap-2 border-b border-sidebar-border/70 bg-sidebar/40 px-2.5 py-1 text-3xs text-muted-foreground"
      >
        <PelagoIdeAgentModeSelector
          agentMode={agentMode}
          onModeChange={handleModeChange}
          side="bottom"
        />
        <span className="min-w-0 truncate text-3xs text-muted-foreground">{modeHint}</span>
      </div>
      {gitChangedCount > 0 ? (
        <div className="shrink-0 border-b border-sidebar-border bg-sidebar/60 px-2.5 py-2">
          <PelagoIdeChangedFilesBar
            gitChangedCount={gitChangedCount}
            onReviewChanges={onReviewChanges}
          />
        </div>
      ) : null}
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
                <span>{t('pelago.ide.newAgentChat', 'New agent chat')}</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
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
    </div>
  )
}
