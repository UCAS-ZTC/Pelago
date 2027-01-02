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
  KeyRound,
  Layers,
  List,
  Plug,
  ShieldCheck,
  Smartphone,
  Waypoints,
  Workflow,
  Zap,
  type LucideIcon
} from 'lucide-react'
import { getEffectivePelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { isBotOrGroupHomeWorkspace } from '@/components/app-rail/pelago-code-workspace-switch'
import { togglePelagoCodeSidebarMode } from '@/components/sidebar/pelago-code-sidebar-mode-store'
import { openCompanyPage } from '@/components/settings/navigation/open-company-page'
import { translate } from '@/i18n/i18n'
import {
  getPelagoIdeLayoutState,
  setPelagoIdeLeftOpen
} from '@/pelago-shell/pelago-ide-layout-store'
import { useAppStore } from '@/store/index'
import { getPelagoExperienceModeQuickActions } from './pelago-experience-mode-quick-actions'
import { getPelagoWorkspaceQuickActions } from './pelago-workspace-quick-actions'
import type { CmdJQuickAction } from './quick-actions'

type StoreState = ReturnType<typeof useAppStore.getState>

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
    makeAction(
      'pelago-open-shared-brain',
      'ztc.cmdJ.openSharedBrainTitle',
      'Open Shared Brain',
      'ztc.cmdJ.openSharedBrainDesc',
      'Edit global SOUL.md, shared memory, shared skills pool, and default MCP inheritance.',
      Layers,
      'shared soul memory 共享中心 共享大脑 共享记忆 共享大腦 共享記憶 共用',
      nav((s) => s.openZtcDashboardPage('shared'))
    ),
    makeAction(
      'pelago-open-models',
      'ztc.cmdJ.openModelsTitle',
      'Open Model Routing Center',
      'ztc.cmdJ.openModelsDesc',
      'Connect AI services, choose models by level and set spending limits.',
      Waypoints,
      'model models routing provider api key byok budget cost 模型 模型路由中心 AI服务 密钥 预算 花费 成本 AI服務 金鑰 預算 花費',
      nav((s) => s.openZtcDashboardPage('shared', { sharedTab: 'models' }))
    ),
    makeAction(
      'pelago-open-company-tools',
      'ztc.cmdJ.openCompanyToolsTitle',
      'Open Tools and keys',
      'ztc.cmdJ.openCompanyToolsDesc',
      'See every tool, server and key the employees can use, and add new ones.',
      KeyRound,
      'tools keys vault password server vps ssh 工具 工具和密钥 密钥 密码 服务器 工具和金鑰 金鑰 密碼 伺服器',
      nav((s) => s.openZtcDashboardPage('shared', { sharedTab: 'vault' }))
    ),
    makeAction(
      'pelago-open-approval-rules',
      'ztc.cmdJ.openApprovalRulesTitle',
      'Open Approval rules',
      'ztc.cmdJ.openApprovalRulesDesc',
      'Choose what employees ask you about, and see or take back the permissions you granted.',
      ShieldCheck,
      'approval approvals rules settings governance permissions granted 审批 审批规则 审批设置 审批方式 授权记录 你放行过的事 治理 審批 審批規則 審批設定 審批方式 授權記錄 你放行過的事',
      nav((s) => s.openZtcDashboardPage('shared', { sharedTab: 'approvals' }))
    ),
    makeAction(
      'pelago-open-workflows',
      'ztc.cmdJ.openWorkflowsTitle',
      'Open Workflows',
      'ztc.cmdJ.openWorkflowsDesc',
      'See, start and change work that runs in fixed steps.',
      Workflow,
      'workflow workflows pipeline sop 工作流程 工作流 流程 流水线 产线 流水線 產線',
      nav((s) => s.openZtcDashboardPage('pipelines'))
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
      'Open Events',
      'ztc.cmdJ.openEventsDesc',
      'Choose what happens when something finishes or fails, and receive notices from other programs.',
      Zap,
      'events webhook rules 事件联动 事件规则 自动化 事件聯動 事件規則 自動化',
      nav((s) => s.openZtcDashboardPage('events'))
    ),
    makeAction(
      'pelago-open-schedules',
      'ztc.cmdJ.openSchedulesTitle',
      'Open Automations',
      'ztc.cmdJ.openSchedulesDesc',
      'See and set up everything that runs by itself.',
      CalendarClock,
      'automations schedules cron 定时任务 定时例程 自动化 例程 定時任務 定時排程 自動化',
      nav((s) => s.openAutomationsPage())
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
      'Open Integrations',
      'ztc.cmdJ.openIntegrationsDesc',
      'Manage host MCP servers and connected GitHub, GitLab, Linear, and Jira providers inside Hub.',
      Plug,
      'mcp tools integrations github linear jira 工具 集成 整合 服务器 伺服器',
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
          openCompanyPage((s) => s.openSpacePage())
        }
      }
    )
  ]
}
