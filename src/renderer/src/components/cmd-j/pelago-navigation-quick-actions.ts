// Cmd+J quick-navigation actions for all Pelago domains, Hub surfaces, Code auxiliary views, and Devices.
import {
  Blocks,
  BookOpen,
  Bot,
  CalendarClock,
  Compass,
  Files,
  GitBranch,
  HardDrive,
  Home,
  Layers,
  List,
  Smartphone,
  Zap
} from 'lucide-react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { togglePelagoCodeSidebarMode } from '@/components/sidebar/pelago-code-sidebar-mode-store'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import type { CmdJQuickAction } from './quick-actions'

function navigatePelago(fn: (state: ReturnType<typeof useAppStore.getState>) => void): void {
  navigateFromRail(() => {
    const state = useAppStore.getState()
    if (state.activeView === 'settings') {
      state.closeSettingsPage()
    }
    fn(useAppStore.getState())
  })
}

export function getPelagoNavigationQuickActions(): CmdJQuickAction[] {
  const webClient = isWebClientLocation()
  return [
    {
      id: 'pelago-open-home',
      kind: 'action',
      title: translate('ztc.cmdJ.openHomeTitle', 'Open Pelago Home'),
      description: translate(
        'ztc.cmdJ.openHomeDesc',
        'Ask Chief of Staff, review unified Needs-You inbox, and inspect live SVG cards.'
      ),
      icon: Home,
      verbKeywords: ['pelago', 'home', 'inbox', 'command center', '总控台', '首页', '收件箱'],
      isAvailable: () => ({ available: true }),
      run: async () => {
        navigatePelago((s) => s.openZtcDashboardPage('cards'))
        return { status: 'ok' }
      }
    },
    {
      id: 'pelago-open-team-org',
      kind: 'action',
      title: translate('ztc.cmdJ.openTeamOrgTitle', 'Open Bot Team & Org Governance'),
      description: translate(
        'ztc.cmdJ.openTeamOrgDesc',
        'Manage org hierarchy, Mode A/B/C boundaries, approvals, audit rollback, and delegations.'
      ),
      icon: Bot,
      verbKeywords: ['team', 'org', 'chief', 'governance', '团队', '组织架构', '幕僚长', '审批'],
      isAvailable: () => ({ available: true }),
      run: async () => {
        navigatePelago((s) => s.openZtcDashboardPage('org'))
        return { status: 'ok' }
      }
    },
    {
      id: 'pelago-open-shared-brain',
      kind: 'action',
      title: translate('ztc.cmdJ.openSharedBrainTitle', 'Open Team Shared Brain'),
      description: translate(
        'ztc.cmdJ.openSharedBrainDesc',
        'Edit global SOUL.md, shared memory, shared skills pool, and default MCP inheritance.'
      ),
      icon: Layers,
      verbKeywords: ['shared', 'soul', 'memory', '共享中心', '共享大脑', '共享记忆'],
      isAvailable: () => ({ available: true }),
      run: async () => {
        navigatePelago((s) => s.openZtcDashboardPage('shared'))
        return { status: 'ok' }
      }
    },
    {
      id: 'pelago-open-playbooks',
      kind: 'action',
      title: translate('ztc.cmdJ.openPlaybooksTitle', 'Open Team Playbooks'),
      description: translate(
        'ztc.cmdJ.openPlaybooksDesc',
        'Apply ready-made multi-bot collaboration, event routing, and shared memory playbooks.'
      ),
      icon: Compass,
      verbKeywords: ['playbooks', 'guide', 'templates', '玩法', '上手', '模板'],
      isAvailable: () => ({ available: true }),
      run: async () => {
        navigatePelago((s) => s.openZtcDashboardPage('guide'))
        return { status: 'ok' }
      }
    },
    {
      id: 'pelago-open-events',
      kind: 'action',
      title: translate('ztc.cmdJ.openEventsTitle', 'Open Event Rules & Local Webhook'),
      description: translate(
        'ztc.cmdJ.openEventsDesc',
        'Configure return-value routing rules, local loopback webhook, and live event trace.'
      ),
      icon: Zap,
      verbKeywords: ['events', 'webhook', 'rules', '事件联动', '事件规则', '自动化'],
      isAvailable: () => ({ available: true }),
      run: async () => {
        navigatePelago((s) => s.openZtcDashboardPage('events'))
        return { status: 'ok' }
      }
    },
    {
      id: 'pelago-open-schedules',
      kind: 'action',
      title: translate('ztc.cmdJ.openSchedulesTitle', 'Open Scheduled Automations'),
      description: translate(
        'ztc.cmdJ.openSchedulesDesc',
        'Create and manage recurring scheduled agent routines.'
      ),
      icon: CalendarClock,
      verbKeywords: ['automations', 'schedules', 'cron', '定时例程', '自动化', '例程'],
      isAvailable: () => ({ available: true }),
      run: async () => {
        navigatePelago((s) => s.openAutomationsPage())
        return { status: 'ok' }
      }
    },
    {
      id: 'pelago-open-skills',
      kind: 'action',
      title: translate('ztc.cmdJ.openSkillsTitle', 'Open Skills Library'),
      description: translate(
        'ztc.cmdJ.openSkillsDesc',
        'Browse, edit, and share reusable skills across agents and bots.'
      ),
      icon: BookOpen,
      verbKeywords: ['skills', '技能', '技能库'],
      isAvailable: () => ({ available: true }),
      run: async () => {
        navigatePelago((s) => s.openSkillsPage())
        return { status: 'ok' }
      }
    },
    ...(!webClient
      ? [
          {
            id: 'pelago-open-plugins',
            kind: 'action' as const,
            title: translate('ztc.cmdJ.openPluginsTitle', 'Open Plugins'),
            description: translate(
              'ztc.cmdJ.openPluginsDesc',
              'Manage installed plugins and declarative extensions.'
            ),
            icon: Blocks,
            verbKeywords: ['plugins', 'extensions', '插件', '扩展'],
            isAvailable: () => ({ available: true as const }),
            run: async () => {
              navigatePelago((s) => s.openPluginsPage())
              return { status: 'ok' as const }
            }
          }
        ]
      : []),
    {
      id: 'pelago-open-tasks',
      kind: 'action',
      title: translate('ztc.cmdJ.openTasksTitle', 'Open Issues & PRs'),
      description: translate(
        'ztc.cmdJ.openTasksDesc',
        'Inspect GitHub, GitLab, Linear, and Jira issues and pull requests.'
      ),
      icon: List,
      verbKeywords: ['tasks', 'issues', 'pr', 'github', 'linear', 'jira', '外部任务'],
      isAvailable: () => ({ available: true }),
      run: async () => {
        navigatePelago((s) => s.openTaskPage())
        return { status: 'ok' }
      }
    },
    {
      id: 'pelago-open-artifacts',
      kind: 'action',
      title: translate('ztc.cmdJ.openArtifactsTitle', 'Open Artifacts'),
      description: translate(
        'ztc.cmdJ.openArtifactsDesc',
        'Browse files, reports, and deliverables produced across workspaces.'
      ),
      icon: Files,
      verbKeywords: ['artifacts', 'deliverables', '产出物', '产物'],
      isAvailable: () => ({ available: true }),
      run: async () => {
        navigatePelago((s) => s.openArtifactsPage())
        return { status: 'ok' }
      }
    },
    {
      id: 'pelago-open-mobile',
      kind: 'action',
      title: translate('ztc.cmdJ.openMobileTitle', 'Open Mobile Companion Pairing'),
      description: translate(
        'ztc.cmdJ.openMobileDesc',
        'Pair and connect the Pelago mobile companion app.'
      ),
      icon: Smartphone,
      verbKeywords: ['mobile', 'phone', 'pair', '手机', '伴侣', '配对'],
      isAvailable: () => ({ available: true }),
      run: async () => {
        navigatePelago((s) => s.openMobilePage())
        return { status: 'ok' }
      }
    },
    {
      id: 'pelago-toggle-code-sidebar-mode',
      kind: 'action',
      title: translate(
        'ztc.cmdJ.toggleCodeModeTitle',
        'Toggle Code Sidebar Mode (Simple / Worktree Tree)'
      ),
      description: translate(
        'ztc.cmdJ.toggleCodeModeDesc',
        'Switch between flat Projects -> Sessions view and full multi-worktree Pro tree.'
      ),
      icon: GitBranch,
      verbKeywords: ['simple', 'pro', 'worktree', 'sessions', 'sidebar', '简洁', '专业', '模式'],
      isAvailable: () => ({ available: true }),
      run: async () => {
        togglePelagoCodeSidebarMode()
        return { status: 'ok' }
      }
    },
    {
      id: 'pelago-open-disk-space',
      kind: 'action',
      title: translate('ztc.cmdJ.openDiskSpaceTitle', 'Open Workspace Disk Space'),
      description: translate(
        'ztc.cmdJ.openDiskSpaceDesc',
        'Inspect and reclaim disk space used by workspaces and git worktrees.'
      ),
      icon: HardDrive,
      verbKeywords: ['disk', 'space', 'storage', 'cleanup', '磁盘空间', '清理'],
      isAvailable: () => ({ available: true }),
      run: async () => {
        if (window.api?.workspaceSpace?.openWindow) {
          useAppStore.getState().openSpacePage()
        } else {
          navigatePelago((s) => s.openSpacePage())
        }
        return { status: 'ok' }
      }
    }
  ]
}
