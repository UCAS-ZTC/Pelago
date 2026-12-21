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
  Plug,
  Smartphone,
  Zap,
  type LucideIcon
} from 'lucide-react'
import { getEffectivePelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { isBotOrGroupHomeWorkspace } from '@/components/app-rail/pelago-code-workspace-switch'
import { togglePelagoCodeSidebarMode } from '@/components/sidebar/pelago-code-sidebar-mode-store'
import { translate } from '@/i18n/i18n'
import {
  getPelagoIdeLayoutState,
  setPelagoIdeLeftOpen
} from '@/pelago-shell/pelago-ide-layout-store'
import { switchPelagoWorkspaceTier } from '@/pelago-shell/pelago-mode-workspace-memory'
import { useAppStore } from '@/store/index'
import { getPelagoExperienceModeQuickActions } from './pelago-experience-mode-quick-actions'
import { getPelagoWorkspaceQuickActions } from './pelago-workspace-quick-actions'
import type { CmdJQuickAction } from './quick-actions'

type StoreState = ReturnType<typeof useAppStore.getState>

function navigatePelago(fn: (state: StoreState) => void): void {
  navigateFromRail(() => {
    if (getEffectivePelagoWorkspaceTier() !== 'simple') {
      switchPelagoWorkspaceTier('simple', { exitZen: true, skipRestore: true })
    }
    const state = useAppStore.getState()
    if (state.activeView === 'settings') {
      state.closeSettingsPage()
    }
    fn(useAppStore.getState())
  })
}

function makeAction(
  id: string,
  titleKey: string,
  titleDefault: string,
  descKey: string,
  descDefault: string,
  icon: LucideIcon,
  keywords: string,
  run: () => void,
  isAvailable: CmdJQuickAction['isAvailable'] = () => ({ available: true })
): CmdJQuickAction {
  return {
    id,
    kind: 'action',
    title: translate(titleKey, titleDefault),
    description: translate(descKey, descDefault),
    icon,
    verbKeywords: keywords.split(' '),
    isAvailable,
    run: async () => {
      run()
      return { status: 'ok' }
    }
  }
}

export function getPelagoNavigationQuickActions(): CmdJQuickAction[] {
  const webClient = isWebClientLocation()
  const nav = (fn: (state: StoreState) => void) => () => navigatePelago(fn)
  return [
    ...getPelagoWorkspaceQuickActions(),
    makeAction(
      'pelago-open-home',
      'ztc.cmdJ.openHomeTitle',
      'Open Pelago Home',
      'ztc.cmdJ.openHomeDesc',
      'Ask Chief of Staff, review unified Needs-You inbox, and inspect live SVG cards.',
      Home,
      'pelago home inbox command center 总控台 首页 收件箱 總控台 首頁 收件匣',
      nav((s) => s.openZtcDashboardPage('cards'))
    ),
    makeAction(
      'pelago-open-team-org',
      'ztc.cmdJ.openTeamOrgTitle',
      'Open Organization',
      'ztc.cmdJ.openTeamOrgDesc',
      'Manage org hierarchy, Mode A/B/C boundaries, approvals, audit rollback, and delegations.',
      Bot,
      'team org chief governance 团队 组织架构 幕僚长 审批 團隊 組織架構 幕僚長 審批',
      nav((s) => s.openZtcDashboardPage('org'))
    ),
    makeAction(
      'pelago-open-shared-brain',
      'ztc.cmdJ.openSharedBrainTitle',
      'Open Team Shared Brain',
      'ztc.cmdJ.openSharedBrainDesc',
      'Edit global SOUL.md, shared memory, shared skills pool, and default MCP inheritance.',
      Layers,
      'shared soul memory 共享中心 共享大脑 共享记忆 共享大腦 共享記憶 共用',
      nav((s) => s.openZtcDashboardPage('shared'))
    ),
    makeAction(
      'pelago-open-playbooks',
      'ztc.cmdJ.openPlaybooksTitle',
      'Open Team Playbooks',
      'ztc.cmdJ.openPlaybooksDesc',
      'Apply ready-made multi-bot collaboration, event routing, and shared memory playbooks.',
      Compass,
      'playbooks guide templates 玩法 上手 模板 範本',
      nav((s) => s.openZtcDashboardPage('guide'))
    ),
    makeAction(
      'pelago-open-events',
      'ztc.cmdJ.openEventsTitle',
      'Open Event Rules & Local Webhook',
      'ztc.cmdJ.openEventsDesc',
      'Configure return-value routing rules, local loopback webhook, and live event trace.',
      Zap,
      'events webhook rules 事件联动 事件规则 自动化 事件聯動 事件規則 自動化',
      nav((s) => s.openZtcDashboardPage('events'))
    ),
    makeAction(
      'pelago-open-schedules',
      'ztc.cmdJ.openSchedulesTitle',
      'Open Scheduled Automations',
      'ztc.cmdJ.openSchedulesDesc',
      'Create and manage recurring scheduled agent routines.',
      CalendarClock,
      'automations schedules cron 定时例程 自动化 例程 定時排程 自動化',
      nav((s) =>
        s.settings?.pelagoCloudCompatEnabled === true
          ? s.openAutomationsPage()
          : s.openZtcDashboardPage('pipelines')
      )
    ),
    makeAction(
      'pelago-open-skills',
      'ztc.cmdJ.openSkillsTitle',
      'Open Skills Library',
      'ztc.cmdJ.openSkillsDesc',
      'Browse, edit, and share reusable skills across agents and bots.',
      BookOpen,
      'skills 技能 技能库 技能庫',
      nav((s) => s.openSkillsPage())
    ),
    ...(!webClient
      ? [
          makeAction(
            'pelago-open-plugins',
            'ztc.cmdJ.openPluginsTitle',
            'Open Plugins',
            'ztc.cmdJ.openPluginsDesc',
            'Manage installed plugins and declarative extensions.',
            Blocks,
            'plugins extensions 插件 扩展 外掛 擴充',
            nav((s) => s.openPluginsPage()),
            () => {
              const settings = useAppStore.getState().settings
              return settings?.pelagoCloudCompatEnabled === true &&
                settings?.pluginSystemEnabled === true
                ? { available: true }
                : { available: false, reason: 'client-action-unsupported' }
            }
          )
        ]
      : []),
    makeAction(
      'pelago-open-tasks',
      'ztc.cmdJ.openTasksTitle',
      'Open Issues & PRs',
      'ztc.cmdJ.openTasksDesc',
      'Inspect GitHub, GitLab, Linear, and Jira issues and pull requests.',
      List,
      'tasks issues pr github linear jira 外部任务 外部任務 議題',
      nav((s) => s.openTaskPage())
    ),
    makeAction(
      'pelago-open-artifacts',
      'ztc.cmdJ.openArtifactsTitle',
      'Open Artifacts',
      'ztc.cmdJ.openArtifactsDesc',
      'Browse files, reports, and deliverables produced across workspaces.',
      Files,
      'artifacts deliverables verified grounding provenance 产出物 产物 可信产物 溯源 核验 產出物 產物 可信產物 核驗',
      nav((s) => s.openArtifactsPage())
    ),
    ...(!webClient
      ? [
          makeAction(
            'pelago-open-mobile',
            'ztc.cmdJ.openMobileTitle',
            'Open Mobile Companion Pairing',
            'ztc.cmdJ.openMobileDesc',
            'Pair and connect the Pelago mobile companion app.',
            Smartphone,
            'mobile phone pair 手机 伴侣 配对 手機 伴侶 配對',
            nav((s) => s.openMobilePage())
          )
        ]
      : []),
    makeAction(
      'pelago-toggle-code-sidebar-mode',
      'ztc.cmdJ.toggleCodeModeTitle',
      'Toggle Code Sidebar Mode (Simple / Worktree Tree)',
      'ztc.cmdJ.toggleCodeModeDesc',
      'Switch between flat Projects -> Sessions view and full multi-worktree Pro tree.',
      GitBranch,
      'simple pro worktree sessions sidebar 简洁 专业 簡潔 專業 模式',
      () => {
        if (getEffectivePelagoWorkspaceTier() === 'pro') {
          setPelagoIdeLeftOpen(true)
        }
        togglePelagoCodeSidebarMode()
      },
      (ctx) => {
        if (ctx.activeView !== 'terminal') {
          return { available: false, reason: 'no-active-workspace' }
        }
        const hostId = useAppStore.getState().activeWorkspaceExecutionHostId
        if (isBotOrGroupHomeWorkspace(ctx.activeWorktreeId, hostId)) {
          return { available: false, reason: 'no-active-workspace' }
        }
        if (
          getEffectivePelagoWorkspaceTier() === 'pro' &&
          getPelagoIdeLayoutState().leftTab !== 'worktrees'
        ) {
          return { available: false, reason: 'no-active-workspace' }
        }
        return { available: true }
      }
    ),
    makeAction(
      'pelago-open-integrations',
      'ztc.cmdJ.openIntegrationsTitle',
      'Open Tools & Integrations (MCP)',
      'ztc.cmdJ.openIntegrationsDesc',
      'Manage host MCP servers and connected GitHub, GitLab, Linear, and Jira providers inside Hub.',
      Plug,
      'mcp integrations github linear jira 工具 集成 整合 服务器 伺服器',
      nav((s) => s.openZtcDashboardPage('integrations'))
    ),
    ...getPelagoExperienceModeQuickActions(),
    makeAction(
      'pelago-open-disk-space',
      'ztc.cmdJ.openDiskSpaceTitle',
      'Open Workspace Disk Space',
      'ztc.cmdJ.openDiskSpaceDesc',
      'Inspect and reclaim disk space used by workspaces and git worktrees.',
      HardDrive,
      'disk space storage cleanup 磁盘空间 磁碟空間 清理',
      () => {
        if (window.api?.workspaceSpace?.openWindow) {
          useAppStore.getState().openSpacePage()
        } else {
          navigatePelago((s) => s.openSpacePage())
        }
      }
    )
  ]
}
