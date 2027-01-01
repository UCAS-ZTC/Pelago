import React from 'react'
import { useTranslation } from 'react-i18next'
import { usePelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { CLOSE_ALL_CONTEXT_MENUS_EVENT } from '@/lib/overlay-interaction/close-all-context-menus'
import { shouldOpenStatusBarContextMenu } from './composition/status-bar-context-menu-policy'
import { useStatusBarController } from './composition/use-status-bar-controller'
import { PelagoIdeStatusBar } from './PelagoIdeStatusBar'

export type StatusBarProps = {
  floatingTerminalOpen: boolean
}

function EngineeringStatusBarSurface({
  floatingTerminalOpen
}: StatusBarProps): React.JSX.Element | null {
  // Memoized labels still need to follow language changes.
  useTranslation()
  const controller = useStatusBarController(floatingTerminalOpen)
  if (!controller) {
    return null
  }
  const handleContextMenuCapture: React.MouseEventHandler<HTMLDivElement> = (event) => {
    if (!shouldOpenStatusBarContextMenu(event.target)) {
      return
    }
    // Close peer menus and anchor at the cursor so repeated right-clicks reposition the menu.
    event.preventDefault()
    window.dispatchEvent(new Event(CLOSE_ALL_CONTEXT_MENUS_EVENT))
    const bounds = event.currentTarget.getBoundingClientRect()
    controller.setMenuPoint({ x: event.clientX - bounds.left, y: event.clientY - bounds.top })
    controller.setMenuOpen(true)
  }
  return (
    <PelagoIdeStatusBar
      controller={controller}
      onContextMenuCapture={handleContextMenuCapture}
    />
  )
}

export function StatusBarSurface({
  floatingTerminalOpen
}: StatusBarProps): React.JSX.Element | null {
  const workspaceTier = usePelagoWorkspaceTier()
  if (workspaceTier === 'simple') {
    return null
  }
  return <EngineeringStatusBarSurface floatingTerminalOpen={floatingTerminalOpen} />
}
