// Cmd+J quick actions for switching Pelago's Two-Tier Experience Modes (Company / Engineering + Zen Focus).
import { Compass, Focus, Gauge, Layers, Sparkles } from 'lucide-react'
import { hasAnyEnabledExternalAgents } from '../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import { togglePelagoZenMode } from '@/app-shell/appearance/pelago-experience-mode-store'
import { switchPelagoExperienceModeWithContinuity } from '@/pelago-shell/pelago-mode-workspace-memory'
import { openPelagoWelcomeWizard } from '@/components/ztc-dashboard/pelago-onboarding-preferences'
import { translate } from '@/i18n/i18n'
import {
  openPelagoWhatsNewSheet,
  setPelagoStatusBarMode
} from '@/pelago-shell/pelago-shell-preferences'
import { useAppStore } from '@/store/index'
import { getPelagoQuotaStyleQuickActions } from './pelago-quota-quick-actions'
import type { CmdJQuickAction } from './quick-actions'

export function getPelagoExperienceModeQuickActions(): CmdJQuickAction[] {
  return [
    {
      id: 'pelago-mode-simple',
      kind: 'action',
      title: translate('ztc.cmdJ.modeSimpleTitle', 'Switch to Company Mode'),
      description: translate(
        'ztc.cmdJ.modeSimpleDesc',
        'Full AI company OS with 256px employee roster & Briefing (coding terminals keep running in background).'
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
        '4-pane coding IDE with Left Explorer, Center Code Editor, Bottom Terminal & Right AI Agent (company tasks keep running).'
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
      title: translate('ztc.cmdJ.openWelcomeTitle', 'Open Pelago 4-Step Quick Start Wizard'),
      description: translate(
        'ztc.cmdJ.openWelcomeDesc',
        'Pick theme, inspect CLI engines, choose a company blueprint, and launch your Chief of Staff.'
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
      id: 'pelago-statusbar-always',
      kind: 'action',
      title: translate('pelago.cmdJ.statusBarAlwaysTitle', 'Status Bar: Always Show Model Quotas'),
      description: translate(
        'pelago.cmdJ.statusBarAlwaysDesc',
        'Keep the configurable model quota bar (Dock, Floating Pill, or Compact Bar) visible across all views for 12 AI providers.'
      ),
      icon: Gauge,
      verbKeywords: [
        'status',
        'bar',
        'quota',
        'usage',
        'always',
        '状态栏',
        '额度',
        '常驻',
        '狀態列',
        '額度'
      ],
      isAvailable: () => ({ available: true }),
      run: async () => {
        setPelagoStatusBarMode('always')
        useAppStore.getState().setStatusBarVisible(true)
        return { status: 'ok' }
      }
    },
    {
      id: 'pelago-statusbar-projects',
      kind: 'action',
      title: translate('pelago.cmdJ.statusBarProjectsTitle', 'Status Bar: Show in Projects Only'),
      get description() {
        return hasAnyEnabledExternalAgents(
          useAppStore.getState().settings?.pelagoEnabledExternalAgents
        )
          ? translate(
              'pelago.cmdJ.statusBarProjectsDesc',
              'Hide the bottom bar on Briefing, Employee Desk, and Org Chart; access quotas from the sidebar pill.'
            )
          : translate(
              'pelago.cmdJ.statusBarProjectsSimpleDesc',
              'Hide the bottom bar on Briefing, Employee Desk, and Org Chart; show it only in coding Projects.'
            )
      },
      icon: Gauge,
      verbKeywords: [
        'status',
        'bar',
        'quota',
        'projects',
        '状态栏',
        '额度',
        '项目',
        '狀態列',
        '額度'
      ],
      isAvailable: () => ({ available: true }),
      run: async () => {
        setPelagoStatusBarMode('projects-only')
        useAppStore.getState().setStatusBarVisible(true)
        return { status: 'ok' }
      }
    },
    {
      id: 'pelago-statusbar-hidden',
      kind: 'action',
      get title() {
        return hasAnyEnabledExternalAgents(
          useAppStore.getState().settings?.pelagoEnabledExternalAgents
        )
          ? translate(
              'pelago.cmdJ.statusBarHiddenTitle',
              'Status Bar: Hide (Use Sidebar Quotas Pill)'
            )
          : translate('pelago.cmdJ.statusBarHiddenSimpleTitle', 'Status Bar: Hide Bottom Bar')
      },
      get description() {
        return hasAnyEnabledExternalAgents(
          useAppStore.getState().settings?.pelagoEnabledExternalAgents
        )
          ? translate(
              'pelago.cmdJ.statusBarHiddenDesc',
              'Hide the bottom bar everywhere and keep a quiet Quotas pill at the bottom of the company sidebar.'
            )
          : translate(
              'pelago.cmdJ.statusBarHiddenSimpleDesc',
              'Hide the bottom status bar everywhere. Re-enable anytime from View → Appearance or Ctrl+K.'
            )
      },
      icon: Gauge,
      verbKeywords: ['status', 'bar', 'hide', 'quota', '隐藏', '状态栏', '额度', '隱藏', '狀態列'],
      isAvailable: () => ({ available: true }),
      run: async () => {
        setPelagoStatusBarMode('hidden')
        return { status: 'ok' }
      }
    },
    ...getPelagoQuotaStyleQuickActions(),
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
