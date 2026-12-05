// Cmd+J quick actions for switching Pelago's progressive-disclosure experience modes (Simple / Pro / Zen).
import { Focus, Layers, Sparkles } from 'lucide-react'
import {
  setPelagoExperienceMode,
  togglePelagoZenMode
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { translate } from '@/i18n/i18n'
import type { CmdJQuickAction } from './quick-actions'

export function getPelagoExperienceModeQuickActions(): CmdJQuickAction[] {
  return [
    {
      id: 'pelago-mode-simple',
      kind: 'action',
      title: translate('ztc.cmdJ.modeSimpleTitle', 'Switch to Simple Mode'),
      description: translate(
        'ztc.cmdJ.modeSimpleDesc',
        'Flat Projects -> Sessions sidebar and compact 3-pill status bar.'
      ),
      icon: Sparkles,
      verbKeywords: [
        'simple',
        'mode',
        'minimal',
        '简洁模式',
        '体验模式',
        '状态栏',
        '簡潔模式',
        '體驗模式',
        '狀態列'
      ],
      isAvailable: () => ({ available: true }),
      run: async () => {
        setPelagoExperienceMode('simple')
        return { status: 'ok' }
      }
    },
    {
      id: 'pelago-mode-pro',
      kind: 'action',
      title: translate('ztc.cmdJ.modeProTitle', 'Switch to Pro Mode'),
      description: translate(
        'ztc.cmdJ.modeProDesc',
        'Full Worktree tree sidebar and all customizable status bar segments.'
      ),
      icon: Layers,
      verbKeywords: [
        'pro',
        'developer',
        'mode',
        'worktree',
        '专业模式',
        '体验模式',
        '状态栏',
        '專業模式',
        '體驗模式',
        '狀態列'
      ],
      isAvailable: () => ({ available: true }),
      run: async () => {
        setPelagoExperienceMode('pro')
        return { status: 'ok' }
      }
    },
    {
      id: 'pelago-mode-zen',
      kind: 'action',
      title: translate('ztc.cmdJ.modeZenTitle', 'Toggle Zen Focus Mode'),
      description: translate(
        'ztc.cmdJ.modeZenDesc',
        'Hide or restore the navigation rail, sidebar, and status bar for deep focus.'
      ),
      icon: Focus,
      verbKeywords: [
        'zen',
        'focus',
        'distraction',
        '禅模式',
        '专注模式',
        '退出禅模式',
        '禪模式',
        '專注模式',
        '退出禪模式'
      ],
      isAvailable: () => ({ available: true }),
      run: async () => {
        togglePelagoZenMode()
        return { status: 'ok' }
      }
    }
  ]
}
