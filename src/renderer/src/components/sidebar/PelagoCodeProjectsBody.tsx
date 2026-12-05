// Switches Code sidebar body between Simple Projects->Sessions mode and Pro WorktreeList without bloating Sidebar/index.tsx.
import type React from 'react'
import type { VirtualizedScrollAnchor } from '@/lib/list-interaction/virtualized-scrolling/useVirtualizedScrollAnchor'
import { PelagoSimpleProjectsList } from './PelagoSimpleProjectsList'
import { usePelagoCodeSidebarMode } from './pelago-code-sidebar-mode-store'
import { WorktreeCardsIntroNotice } from './workspace-card/template/WorktreeCardsIntroNotice'
import WorktreeList from './worktree-list/listing/WorktreeList'

export function PelagoProWorktreeCardsIntroNotice(): React.JSX.Element | null {
  const mode = usePelagoCodeSidebarMode()
  return mode === 'pro' ? <WorktreeCardsIntroNotice /> : null
}

export function PelagoCodeProjectsBody(props: {
  scrollOffsetRef: React.MutableRefObject<number>
  scrollAnchorRef: React.MutableRefObject<VirtualizedScrollAnchor>
  workspaceBoardOpen?: boolean
  onWorktreeCardClick?: () => void
  onWorkspaceBoardDragPreviewStart?: () => void
  onWorkspaceBoardDragPreviewCommit?: () => void
  onWorkspaceBoardDragPreviewCancel?: () => void
  projectsCollapseTarget?: HTMLElement | null
}): React.JSX.Element {
  const mode = usePelagoCodeSidebarMode()
  if (mode === 'simple') {
    return <PelagoSimpleProjectsList onSelectSession={props.onWorktreeCardClick} />
  }
  return <WorktreeList {...props} />
}
