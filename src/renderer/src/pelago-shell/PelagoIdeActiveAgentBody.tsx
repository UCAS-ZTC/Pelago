// Active structured NativeChatView body rendered inside PelagoIdeAgentPanel's right sidebar.
import { Suspense } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { NativeChatComposerEditorOwner } from '@/components/native-chat/composer/editor/native-chat-composer-editor-owner'
import { NativeChatHostOutageOwner } from '@/components/native-chat/host-access/native-chat-host-outage-owner'
import { NativeChatPaneLifetime } from '@/components/native-chat/pane/ownership/native-chat-pane-lifetime'
import { NativeChatViewTabContext } from '@/components/native-chat/pane/ownership/native-chat-view-memory'
import { ActivityPortalContainer } from '@/components/ui/activity-portal-container'
import type { RuntimeClientTarget } from '../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { PelagoIdeChangedFilesBar } from './PelagoIdeAgentComposer'
import type { PelagoIdeAgentSessionRecord } from './pelago-ide-agent-session-registry'

const NativeChatView = lazy(() => import('@/components/native-chat/NativeChatView'))

export function PelagoIdeActiveAgentBody({
  session,
  viewTab,
  conversationKey,
  target,
  panelHasFocus,
  gitChangedCount,
  onReviewChanges
}: {
  session: PelagoIdeAgentSessionRecord
  viewTab: { tabId: string; worktreeId: string; conversation: string }
  conversationKey: string
  target: RuntimeClientTarget
  panelHasFocus: boolean
  gitChangedCount: number
  onReviewChanges: () => void
}): React.JSX.Element {
  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      {gitChangedCount > 0 ? (
        <div className="shrink-0 border-b border-sidebar-border bg-sidebar/60 px-2.5 py-2">
          <PelagoIdeChangedFilesBar
            gitChangedCount={gitChangedCount}
            onReviewChanges={onReviewChanges}
          />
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
