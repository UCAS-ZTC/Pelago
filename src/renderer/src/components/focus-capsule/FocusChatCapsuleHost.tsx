// Host wrapper mounting the Focus Mode Floating Frosted-Glass Chat Capsule inside App.tsx.
import { useCallback, useMemo } from 'react'
import {
  exitPelagoZenMode,
  usePelagoExperienceMode,
  usePelagoWorkspaceTier
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { useLiveDashboardSnapshot } from '@/components/dashboard/snapshot/useLiveDashboardSnapshot'
import { useBots } from '@/lib/bot-catalog'
import { deliverPromptToActiveWorktreeAgent } from '@/pelago-shell/pelago-ide-direct-prompt-delivery'
import {
  usePelagoIdeDedicatedEditorActive,
  usePelagoIdeLayout
} from '@/pelago-shell/pelago-ide-layout-store'
import { useActiveWorktreeHasVisibleBrowserPane } from '@/pelago-shell/pelago-stage-geometry'
import { useAppStore } from '@/store/index'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import { FocusChatCapsule } from './FocusChatCapsule'
import { sendCapsulePromptToChief } from './focus-capsule-chief-send'

export function FocusChatCapsuleHost(): React.JSX.Element {
  const mode = usePelagoExperienceMode()
  const tier = usePelagoWorkspaceTier()
  const ideLayout = usePelagoIdeLayout()
  const bots = useBots()
  const dashboard = useLiveDashboardSnapshot()
  const activeView = useAppStore((s) => s.activeView)
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const showDedicatedIdeEditor = usePelagoIdeDedicatedEditorActive(activeWorktreeId)
  const hasVisibleBrowserPane = useActiveWorktreeHasVisibleBrowserPane(
    activeWorktreeId,
    activeView === 'terminal'
  )

  const activeWorkingCard = useMemo(() => {
    const workingCards = dashboard.cards.filter((card) => card.bucket === 'working')
    if (activeWorktreeId) {
      return workingCards.find((card) => card.worktreeId === activeWorktreeId) ?? null
    }
    return workingCards[0] ?? null
  }, [activeWorktreeId, dashboard.cards])

  const isWorking = activeWorkingCard !== null
  const workingLabel = activeWorkingCard
    ? activeWorkingCard.conversationName || activeWorkingCard.task || null
    : null

  const handleSubmitPrompt = useCallback(
    async (prompt: string): Promise<boolean> => {
      const trimmed = prompt.trim()
      if (!trimmed) {
        return true
      }
      if (activeWorktreeId) {
        if (mode === 'zen') {
          exitPelagoZenMode()
        }
        // This path keeps text it cannot send in the AI pane's own input box.
        void deliverPromptToActiveWorktreeAgent(trimmed, {
          worktreeId: activeWorktreeId,
          mode: 'send'
        })
        return true
      }
      const chief = bots.find((bot) => normalizeBotOrg(bot).role === 'chief')
      if (chief) {
        // Zen mode ends only after the message is taken, so a refused one stays in the capsule.
        const sent = await sendCapsulePromptToChief(chief, trimmed)
        if (sent && mode === 'zen') {
          exitPelagoZenMode()
        }
        return sent
      }
      if (mode === 'zen') {
        exitPelagoZenMode()
      }
      void deliverPromptToActiveWorktreeAgent(trimmed, {
        mode: 'send',
        switchToTerminalView: true
      }).then((res) => {
        if (!res.ok) {
          void window.api.quickChat?.open()
        }
      })
      return true
    },
    [activeWorktreeId, bots, mode]
  )

  return (
    <FocusChatCapsule
      activeView={activeView}
      isEngineeringMode={tier === 'pro'}
      zenMode={mode === 'zen'}
      rightAgentOpen={ideLayout.rightAgentOpen}
      hasActiveWorktree={activeWorktreeId !== null}
      showDedicatedIdeEditor={showDedicatedIdeEditor}
      hasVisibleBrowserPane={hasVisibleBrowserPane}
      activeWorktreeId={activeWorktreeId}
      isWorking={isWorking}
      workingLabel={workingLabel}
      onSubmitPrompt={handleSubmitPrompt}
    />
  )
}
