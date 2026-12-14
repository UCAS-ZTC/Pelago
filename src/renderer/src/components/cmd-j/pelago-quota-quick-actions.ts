// Cmd+J quick actions for switching Pelago's Company Mode status bar style (Dock / Floating / Compact).
import { Gauge } from 'lucide-react'
import { getEffectivePelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { translate } from '@/i18n/i18n'
import {
  setPelagoStatusBarStyle,
  type PelagoStatusBarStyle
} from '@/pelago-shell/pelago-atelier-preferences'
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
    // Company Mode-only styles: never silently yank the user out of Engineering Mode.
    isAvailable: () =>
      getEffectivePelagoWorkspaceTier() === 'simple'
        ? { available: true }
        : { available: false, reason: 'client-action-unsupported' },
    run: async () => {
      if (getEffectivePelagoWorkspaceTier() !== 'simple') {
        return { status: 'unavailable', reason: 'client-action-unsupported' }
      }
      setPelagoStatusBarStyle(style)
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
      translate('pelago.cmdJ.companyStatusBarDockTitle', 'Company Mode Status Bar: Capsule Dock'),
      translate(
        'pelago.cmdJ.quotaStyleDockDesc',
        'Render 12-provider quotas as elevated rounded pills along the bottom tray.'
      ),
      ['quota', 'dock', 'capsule', 'style', 'company', '胶囊', '额度', '样式', '膠囊', '額度']
    ),
    quotaStyleAction(
      'floating',
      translate(
        'pelago.cmdJ.companyStatusBarFloatingTitle',
        'Company Mode Status Bar: Floating Pill'
      ),
      translate(
        'pelago.cmdJ.quotaStyleFloatingDesc',
        'Float a compact frosted quota capsule at the bottom-left with zero bottom bar height.'
      ),
      ['quota', 'floating', 'pill', 'glass', 'company', '悬浮', '磨砂', '额度', '懸浮', '額度']
    ),
    quotaStyleAction(
      'compact',
      translate(
        'pelago.cmdJ.companyStatusBarCompactTitle',
        'Company Mode Status Bar: Compact Bar'
      ),
      translate(
        'pelago.cmdJ.quotaStyleCompactDesc',
        'Use the classic high-density 24px full-width model quota status bar.'
      ),
      ['quota', 'compact', 'classic', 'bar', 'company', '紧凑', '经典', '额度', '緊湊', '額度']
    )
  ]
}
