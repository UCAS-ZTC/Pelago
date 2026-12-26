// Host wrapper mounting the Focus Mode Floating Frosted-Glass Chat Capsule inside App.tsx.
import {
  usePelagoExperienceMode,
  usePelagoWorkspaceTier
} from '@/app-shell/appearance/pelago-experience-mode-store'
import {
  usePelagoIdeDedicatedEditorActive,
  usePelagoIdeLayout
} from '@/pelago-shell/pelago-ide-layout-store'
import { useActiveWorktreeHasVisibleBrowserPane } from '@/pelago-shell/pelago-stage-geometry'
import { useAppStore } from '@/store/index'
import { FocusChatCapsule } from './FocusChatCapsule'

export function FocusChatCapsuleHost(): React.JSX.Element {
  const mode = usePelagoExperienceMode()
  const tier = usePelagoWorkspaceTier()
  const ideLayout = usePelagoIdeLayout()
  const activeView = useAppStore((s) => s.activeView)
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const showDedicatedIdeEditor = usePelagoIdeDedicatedEditorActive(activeWorktreeId)
  const hasVisibleBrowserPane = useActiveWorktreeHasVisibleBrowserPane(
    activeWorktreeId,
    activeView === 'terminal'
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
    />
  )
}
