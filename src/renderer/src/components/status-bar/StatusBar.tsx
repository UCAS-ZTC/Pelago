import React from 'react'
import { usePelagoExperienceMode } from '@/app-shell/appearance/pelago-experience-mode-store'
import { useAppStore } from '@/store/index'
import { StatusBarSurface, type StatusBarProps } from './StatusBarSurface'

const MemoizedStatusBarSurface = React.memo(StatusBarSurface)

/** Avoids running full usage/rate-limit status-bar controller hooks while Zen mode hides chrome. */
export const StatusBar = React.memo(function StatusBar(
  props: StatusBarProps
): React.JSX.Element | null {
  const experienceMode = usePelagoExperienceMode()
  const isSettings = useAppStore((s) => s.activeView === 'settings')
  if (experienceMode === 'zen' && !isSettings) {
    return null
  }
  return <MemoizedStatusBarSurface {...props} />
})
