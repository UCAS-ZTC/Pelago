// Cmd+J quick-navigation actions for all Pelago domains, Hub surfaces, Code auxiliary views, and Devices.
import {
  Blocks,
  Bot,
  Files,
  GitBranch,
  HardDrive,
  Home,
  List,
  Smartphone
} from 'lucide-react'
import { getEffectivePelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { isBotOrGroupHomeWorkspace } from '@/components/app-rail/pelago-code-workspace-switch'
import { togglePelagoCodeSidebarMode } from '@/components/sidebar/pelago-code-sidebar-mode-store'
import { openCompanyPage } from '@/components/settings/navigation/open-company-page'
import {
  getPelagoIdeLayoutState,
  setPelagoIdeLeftOpen
} from '@/pelago-shell/pelago-ide-layout-store'
import { useAppStore } from '@/store/index'
import { getPelagoExperienceModeQuickActions } from './pelago-experience-mode-quick-actions'
import { getPelagoPageQuickActions, makePelagoQuickAction as makeAction } from './pelago-page-quick-actions'
import { getPelagoWorkspaceQuickActions } from './pelago-workspace-quick-actions'
import type { CmdJQuickAction } from './quick-actions'

type StoreState = ReturnType<typeof useAppStore.getState>

export function getPelagoNavigationQuickActions(): CmdJQuickAction[] {
  const webClient = isWebClientLocation()
  const nav = (fn: (state: StoreState) => void) => () => openCompanyPage(fn)
  return [
    ...getPelagoWorkspaceQuickActions(),
    makeAction(
      'pelago-open-home',
      'ztc.cmdJ.openHomeTitle',
      'Open Pelago Briefing',
      'ztc.cmdJ.openHomeDesc',
      'Ask Chief of Staff, review unified Needs-You inbox, and inspect live SVG cards.',
      Home,
      'pelago home briefing inbox command center needs your action recent results costs 总控台 首页 简报 收件箱 待我处理 等我拍板 近期成果 昨天至今 成本明细 花费与异常 每日明细 總控台 首頁 簡報 收件匣 待我處理 近期成果 昨天至今 成本明細 花費與異常 每日明細',
      nav((s) => s.openZtcDashboardPage('cards'))
    ),
    makeAction(
      'pelago-open-team-org',
      'ztc.cmdJ.openTeamOrgTitle',
      'Open Organization',
      'ztc.cmdJ.openTeamOrgDesc',
      'Manage departments and reporting lines, answer approval requests and follow delegated tasks.',
      Bot,
      'team org chief approvals in progress 团队 组织架构 幕僚长 审批 待我处理 进行中 正在处理 分配任务 派任务 團隊 組織架構 幕僚長 審批 待我處理 進行中 正在處理 分配任務 派任務',
      nav((s) => s.openZtcDashboardPage('org'))
    ),
    ...getPelagoPageQuickActions(),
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
          openCompanyPage((s) => s.openSpacePage())
        }
      }
    )
  ]
}
