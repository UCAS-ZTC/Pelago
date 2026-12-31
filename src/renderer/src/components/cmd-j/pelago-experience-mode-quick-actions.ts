// Cmd+J quick actions for switching Pelago's Two-Tier Experience Modes (Company / Engineering + Zen Focus) and model quota card visibility.
import { Compass, Focus, Gauge, Layers, Sparkles } from 'lucide-react'
import {
  exitPelagoZenMode,
  getPelagoExperienceMode,
  togglePelagoZenMode
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { switchPelagoExperienceModeWithContinuity } from '@/pelago-shell/pelago-mode-workspace-memory'
import { openPelagoWelcomeWizard } from '@/components/ztc-dashboard/pelago-onboarding-preferences'
import { translate } from '@/i18n/i18n'
import {
  openPelagoWhatsNewSheet,
  setPelagoQuotaVisible
} from '@/pelago-shell/pelago-shell-preferences'
import type { CmdJQuickAction } from './quick-actions'

export function getPelagoExperienceModeQuickActions(): CmdJQuickAction[] {
  return [
    {
      id: 'pelago-mode-simple',
      kind: 'action',
      title: translate('ztc.cmdJ.modeSimpleTitle', 'Switch to Company Mode'),
      description: translate(
        'ztc.cmdJ.modeSimpleDesc',
        'Go to your AI company: employees, tasks and the briefing. Terminals keep running in the background.'
      ),
      icon: Sparkles,
      verbKeywords: [
        'company',
        'roster',
        'briefing',
        '256px',
        'lean',
        'simple',
        'mode',
        'minimal',
        '公司模式',
        '花名册',
        '简报',
        '精简模式',
        '简洁模式',
        '体验模式',
        '状态栏',
        '花名冊',
        '簡報',
        '精簡模式',
        '簡潔模式',
        '體驗模式',
        '狀態列'
      ],
      isAvailable: () => ({ available: true }),
      run: async () => {
        switchPelagoExperienceModeWithContinuity('simple')
        return { status: 'ok' }
      }
    },
    {
      id: 'pelago-mode-pro',
      kind: 'action',
      title: translate('ztc.cmdJ.modeProTitle', 'Switch to Engineering Mode'),
      description: translate(
        'ztc.cmdJ.modeProDesc',
        'Go to the window for writing code. Company tasks keep running in the background.'
      ),
      icon: Layers,
      verbKeywords: [
        'engineering',
        'cursor',
        'ide',
        'coding',
        '48px',
        'activity',
        'explorer',
        'diff',
        'pro',
        'developer',
        'mode',
        'worktree',
        '工程模式',
        '编码',
        '开发',
        '活动栏',
        '专业模式',
        '体验模式',
        '状态栏',
        '開發',
        '活動列',
        '專業模式',
        '體驗模式',
        '狀態列'
      ],
      isAvailable: () => ({ available: true }),
      run: async () => {
        switchPelagoExperienceModeWithContinuity('pro')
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
    },
    {
      id: 'pelago-open-welcome',
      kind: 'action',
      title: translate('ztc.cmdJ.openWelcomeTitle', 'Open the setup guide'),
      description: translate(
        'ztc.cmdJ.openWelcomeDesc',
        'Four steps: look and language, AI model, team, start.'
      ),
      icon: Compass,
      verbKeywords: [
        'welcome',
        'onboarding',
        'tour',
        'wizard',
        'setup',
        '欢迎',
        '新手',
        '引导',
        '向导',
        '快速开始',
        '歡迎',
        '引導',
        '導覽',
        '嚮導',
        '快速開始'
      ],
      isAvailable: () => ({ available: true }),
      run: async () => {
        openPelagoWelcomeWizard(1)
        return { status: 'ok' }
      }
    },
    {
      id: 'pelago-quota-show',
      kind: 'action',
      title: translate('pelago.cmdJ.quotaShowTitle', 'Show Model Quota'),
      description: translate(
        'pelago.cmdJ.quotaShowDesc',
        'Show the compact model quota card at the bottom of the left sidebar.'
      ),
      icon: Gauge,
      verbKeywords: [
        'status',
        'bar',
        'quota',
        'usage',
        'show',
        '状态栏',
        '额度',
        '模型额度',
        '显示',
        '狀態列',
        '額度',
        '顯示'
      ],
      isAvailable: () => ({ available: true }),
      run: async () => {
        if (getPelagoExperienceMode() === 'zen') {
          exitPelagoZenMode()
        }
        setPelagoQuotaVisible(true)
        return { status: 'ok' }
      }
    },
    {
      id: 'pelago-quota-hide',
      kind: 'action',
      title: translate('pelago.cmdJ.quotaHideTitle', 'Hide Model Quota'),
      description: translate(
        'pelago.cmdJ.quotaHideDesc',
        'Hide the model quota card. Turn it back on anytime in Settings → Appearance.'
      ),
      icon: Gauge,
      verbKeywords: [
        'status',
        'bar',
        'hide',
        'quota',
        '隐藏',
        '状态栏',
        '额度',
        '模型额度',
        '隱藏',
        '狀態列',
        '額度'
      ],
      isAvailable: () => ({ available: true }),
      run: async () => {
        setPelagoQuotaVisible(false)
        return { status: 'ok' }
      }
    },
    {
      id: 'pelago-open-whats-new',
      kind: 'action',
      title: translate('pelago.cmdJ.whatsNewTitle', "Open What's New (Release Highlights)"),
      description: translate(
        'pelago.cmdJ.whatsNewDesc',
        'View bundled bilingual Pelago release notes offline.'
      ),
      icon: Sparkles,
      verbKeywords: ['whats', 'new', 'release', 'changelog', '更新', '版本', '日志', '日誌'],
      isAvailable: () => ({ available: true }),
      run: async () => {
        openPelagoWhatsNewSheet()
        return { status: 'ok' }
      }
    }
  ]
}
