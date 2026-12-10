// Cmd+J quick actions for switching Pelago's configurable Model Quota status bar style (Dock / Floating / Compact).
import { Gauge } from 'lucide-react'
import { getPelagoExperienceMode } from '@/app-shell/appearance/pelago-experience-mode-store'
import { translate } from '@/i18n/i18n'
import {
  setPelagoStatusBarStyle,
  type PelagoStatusBarStyle
} from '@/pelago-shell/pelago-atelier-preferences'
import { switchPelagoExperienceModeWithContinuity } from '@/pelago-shell/pelago-mode-workspace-memory'
import { setPelagoStatusBarMode } from '@/pelago-shell/pelago-shell-preferences'
import { useAppStore } from '@/store/index'
import type { CmdJQuickAction } from './quick-actions'

function quotaStyleAction(
  style: PelagoStatusBarStyle,
  title: string,
  description: string,
  verbKeywords: string[]
): CmdJQuickAction {
  return {
    id: `pelago-statusbar-style-${style}`,
    kind: 'action',
    title,
    description,
    icon: Gauge,
    verbKeywords,
    isAvailable: () => ({ available: true }),
    run: async () => {
      setPelagoStatusBarStyle(style)
      if (getPelagoExperienceMode() !== 'simple') {
        switchPelagoExperienceModeWithContinuity('simple')
      }
      setPelagoStatusBarMode('always')
      useAppStore.getState().setStatusBarVisible(true)
      return { status: 'ok' }
    }
  }
}

export function getPelagoQuotaStyleQuickActions(): CmdJQuickAction[] {
  return [
    quotaStyleAction(
      'dock',
      translate('pelago.cmdJ.quotaStyleDockTitle', 'Quota Bar Style: Capsule Dock'),
      translate(
        'pelago.cmdJ.quotaStyleDockDesc',
        'Render 12-provider quotas as elevated rounded pills along the bottom tray.'
      ),
      ['quota', 'dock', 'capsule', 'style', '胶囊', '额度', '样式', '膠囊', '額度']
    ),
    quotaStyleAction(
      'floating',
      translate('pelago.cmdJ.quotaStyleFloatingTitle', 'Quota Bar Style: Floating Pill'),
      translate(
        'pelago.cmdJ.quotaStyleFloatingDesc',
        'Float a compact frosted quota capsule at the bottom-left with zero bottom bar height.'
      ),
      ['quota', 'floating', 'pill', 'glass', '悬浮', '磨砂', '额度', '懸浮', '額度']
    ),
    quotaStyleAction(
      'compact',
      translate('pelago.cmdJ.quotaStyleCompactTitle', 'Quota Bar Style: Compact Bar'),
      translate(
        'pelago.cmdJ.quotaStyleCompactDesc',
        'Use the classic high-density 24px full-width model quota status bar.'
      ),
      ['quota', 'compact', 'classic', 'bar', '紧凑', '经典', '额度', '緊湊', '額度']
    )
  ]
}
