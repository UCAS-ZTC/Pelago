// Scrollable Engineering Mode status bar segment strip (Plugins, Caffeinate, Git Blame, Pet, Resources, Ports, SSH, Floating Terminal).
import React from 'react'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { DockFloatingTerminalButton } from '@/pelago-shell/PelagoQuotaDockPills'
import { scrollStripSidewaysOnWheel } from '../tab-bar/strip/tab-strip-scroll-metrics'
import { CaffeinateStatusSegment } from './CaffeinateStatusSegment'
import type { StatusBarController } from './composition/use-status-bar-controller'
import { GitBlameStatusSegment } from './GitBlameStatusSegment'
import { PluginStatusBarItems } from './plugins/PluginStatusBarItems'

const PetStatusSegment = lazyWithRetry(() =>
  import('./PetStatusSegment').then((module) => ({ default: module.PetStatusSegment }))
)
const ResourceUsageStatusSegment = lazyWithRetry(() =>
  import('./resources/ResourceUsageStatusSegment').then((module) => ({
    default: module.ResourceUsageStatusSegment
  }))
)
const PortsStatusSegment = lazyWithRetry(() =>
  import('./host-connections/PortsStatusSegment').then((module) => ({
    default: module.PortsStatusSegment
  }))
)
const SshStatusSegment = lazyWithRetry(() =>
  import('./host-connections/SshStatusSegment').then((module) => ({
    default: module.SshStatusSegment
  }))
)

/** Vertical wheel scrolls the status bar segment strip sideways; React's onWheel is passive. */
function attachSidewaysWheel(el: HTMLDivElement | null): (() => void) | undefined {
  if (!el) {
    return undefined
  }
  const onWheel = (event: WheelEvent): void => {
    scrollStripSidewaysOnWheel(el, event)
  }
  el.addEventListener('wheel', onWheel, { passive: false })
  return () => el.removeEventListener('wheel', onWheel)
}

export function PelagoIdeStatusBarSegments({
  controller,
  children
}: {
  controller: StatusBarController
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      ref={attachSidewaysWheel}
      data-pelago-ide-status-strip=""
      className="-mx-1 flex min-w-0 items-center self-stretch overflow-x-auto scrollbar-none"
    >
      <div className="flex w-max items-center gap-2 px-1">
        {children}
        {!isPairedWebClientWindow() ? (
          <>
            <PluginStatusBarItems />
            <CaffeinateStatusSegment />
          </>
        ) : null}
        {controller.showGitBlame ? <GitBlameStatusSegment /> : null}
        <React.Suspense fallback={null}>
          {controller.petEnabled ? <PetStatusSegment /> : null}
          {controller.showResourceUsage ? <ResourceUsageStatusSegment /> : null}
          {controller.showPorts ? <PortsStatusSegment /> : null}
          {controller.showSsh ? <SshStatusSegment /> : null}
        </React.Suspense>
        {controller.showFloatingTerminalToggle ? (
          <DockFloatingTerminalButton
            actionLabel={controller.floatingTerminalActionLabel}
            shortcut={controller.floatingTerminalShortcut}
            showAttentionDot={controller.showFloatingWorkspaceAttentionDot}
            variant="compact"
          />
        ) : null}
      </div>
    </div>
  )
}
