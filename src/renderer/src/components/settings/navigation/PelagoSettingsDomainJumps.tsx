// Cross-domain quick-jump cards inside Settings search and quiet domain footer for relocated modules (MCP, Bots, Skills, Plugins, Disk).
import type { ComponentType } from 'react'
import {
  ArrowUpRight,
  Blocks,
  BookOpen,
  Bot,
  CalendarClock,
  Files,
  Globe,
  HardDrive,
  Home,
  KeyRound,
  Layers,
  List,
  MessageSquare,
  Plug,
  ShieldCheck,
  Smartphone,
  Waypoints,
  Workflow,
  Zap,
  type LucideProps
} from 'lucide-react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'

export type PelagoDomainJumpEntry = {
  id: string
  title: string
  domainLabel: string
  icon: ComponentType<LucideProps>
  keywords: string[]
  desktopOnly?: boolean
  run: () => void
}

function exitSettingsAndRun(fn: (state: ReturnType<typeof useAppStore.getState>) => void): void {
  navigateFromRail(() => {
    const state = useAppStore.getState()
    if (state.activeView === 'settings') {
      state.closeSettingsPage()
    }
    fn(useAppStore.getState())
  })
}

function buildDomainJumpEntries(
  t: Translate,
  cloudCompatEnabled: boolean
): PelagoDomainJumpEntry[] {
  const teamLabel = t('ztc.rail.team', 'Team')
  const hubLabel = t('ztc.rail.hub', 'Hub')
  const codeLabel = t('ztc.rail.code', 'Code')
  const devicesLabel = t('ztc.rail.devices', 'Devices')
  return [
    {
      id: 'jump-home',
      title: t('ztc.cmdJ.openHomeTitle', 'Open Pelago Briefing'),
      domainLabel: teamLabel,
      icon: Home,
      keywords: ['home', 'briefing', 'needs your action', 'recent results', '简报', '簡報', '首页', '首頁', '待我处理', '待我處理', '等我拍板', '近期成果', '昨天至今', '成本明细', '成本明細', '每日明细', '每日明細'],
      run: () => exitSettingsAndRun((s) => s.openZtcDashboardPage('cards'))
    },
    {
      id: 'jump-models',
      title: t('ztc.cmdJ.openModelsTitle', 'Open Model Routing Center'),
      domainLabel: teamLabel,
      icon: Waypoints,
      keywords: ['model', 'models', 'routing', 'cost', 'spend', 'budget', '模型', '成本', '花费', '花費', '预算', '預算'],
      run: () => exitSettingsAndRun((s) => s.openZtcDashboardPage('shared', { sharedTab: 'models' }))
    },
    {
      id: 'jump-team-org',
      title: t('ztc.team.title', 'Bot Team & Governance'),
      domainLabel: teamLabel,
      icon: Bot,
      keywords: ['bot', 'bots', 'team', 'org', 'chief', '团队', '组织', '幕僚长', '审批', '進行中', '进行中', '正在处理', '團隊', '組織', '幕僚長', '審批', '正在處理'],
      run: () => exitSettingsAndRun((s) => s.openZtcDashboardPage('org'))
    },
    {
      id: 'jump-approval-rules',
      title: t('ztc.cmdJ.openApprovalRulesTitle', 'Open Approval rules'),
      domainLabel: teamLabel,
      icon: ShieldCheck,
      keywords: ['approval', 'permissions granted', 'governance', '审批规则', '审批设置', '审批方式', '授权记录', '你放行过的事', '治理', '審批規則', '審批設定', '審批方式', '授權記錄', '你放行過的事'],
      run: () => exitSettingsAndRun((s) => s.openZtcDashboardPage('shared', { sharedTab: 'approvals' }))
    },
    {
      id: 'jump-team-shared',
      title: t('ztc.cmdJ.openSharedBrainTitle', 'Open Shared Brain'),
      domainLabel: teamLabel,
      icon: Layers,
      keywords: ['shared', 'soul', 'memory', 'brain', '共享', '共享中心', '共享大脑', '记忆', '共享大腦', '記憶', '共用'],
      run: () => exitSettingsAndRun((s) => s.openZtcDashboardPage('shared'))
    },
    {
      id: 'jump-team-vault',
      title: t('pelago.settings.search.vaultTitle', 'Tools and keys'),
      domainLabel: teamLabel,
      icon: KeyRound,
      keywords: ['tool', 'server', 'vps', 'ssh', 'password', 'key', '工具', '服务器', '密码', '密钥', '伺服器', '密碼', '金鑰', 'vault', 'credential', 'credentials', '凭据', '凭据档案', '凭据库', '钥匙串', '憑證', '憑證檔案', '憑證庫', '鑰匙圈'],
      run: () => exitSettingsAndRun((s) => s.openZtcDashboardPage('shared', { sharedTab: 'vault' }))
    },
    {
      id: 'jump-hub-im-bridge',
      title: t('pelago.settings.search.imChannelsTitle', 'Feishu / Telegram IM Channels'),
      domainLabel: hubLabel,
      icon: MessageSquare,
      keywords: ['im', 'im bridge', 'im channels', 'feishu', 'lark', 'telegram', '飞书', '飞书通道', '手机遥控', 'im 通道', '飛書', '飛書通道', '手機遙控'],
      run: () => exitSettingsAndRun((s) => s.openZtcDashboardPage('integrations', { integrationsTab: 'im-bridge' }))
    },
    {
      id: 'jump-hub-a2a',
      title: t('pelago.settings.search.a2aTitle', 'Cross-Team A2A'),
      domainLabel: hubLabel,
      icon: Globe,
      keywords: ['a2a', 'agent card', 'cross-team', '跨团队', '对端团队', '跨團隊', '對端團隊'],
      run: () => exitSettingsAndRun((s) => s.openZtcDashboardPage('integrations', { integrationsTab: 'a2a' }))
    },
    {
      id: 'jump-hub-pipelines',
      title: t('pelago.settings.search.pipelinesTitle', 'Workflows'),
      domainLabel: hubLabel,
      icon: Workflow,
      keywords: ['sop', 'pipeline', 'pipelines', 'workflow', '产线', '流水线', '自动化', '產線', '流水線', '自動化'],
      run: () => exitSettingsAndRun((s) => s.openZtcDashboardPage('pipelines'))
    },
    {
      id: 'jump-hub-integrations',
      title: t('ztc.hub.integrationsTitle', 'Integrations'),
      domainLabel: hubLabel,
      icon: Plug,
      keywords: ['mcp', 'tools', 'server', 'integrations', 'github', 'gitlab', 'linear', 'jira', 'bitbucket', '工具', '集成', '整合', '服务器', '伺服器'],
      run: () => exitSettingsAndRun((s) => s.openZtcDashboardPage('integrations'))
    },
    {
      id: 'jump-hub-events',
      title: t('ztc.hub.eventsTitle', 'Events & Local Webhook'),
      domainLabel: hubLabel,
      icon: Zap,
      keywords: ['event', 'events', 'webhook', 'rule', '事件', '联动', '聯動', '規則', '规则'],
      run: () => exitSettingsAndRun((s) => s.openZtcDashboardPage('events'))
    },
    {
      id: 'jump-hub-schedules',
      title: t('ztc.hub.tabs.schedules', 'Overview'),
      domainLabel: hubLabel,
      icon: CalendarClock,
      keywords: ['automation', 'automations', 'schedule', 'routine', 'cron', '定时', '定時', '排程', '例程', '自动化', '自動化'],
      run: () => exitSettingsAndRun((s) => s.openAutomationsPage())
    },
    {
      id: 'jump-hub-skills',
      title: t('ztc.hub.tabs.skills', 'Skills'),
      domainLabel: hubLabel,
      icon: BookOpen,
      keywords: cloudCompatEnabled
        ? ['skill', 'skills', 'share skills', 'shared links', '技能', '分享', '链接', '連結']
        : ['skill', 'skills', '技能'],
      run: () => exitSettingsAndRun((s) => s.openSkillsPage())
    },
    ...(cloudCompatEnabled
      ? [
          {
            id: 'jump-hub-plugins',
            title: t('ztc.hub.tabs.plugins', 'Plugins'),
            domainLabel: hubLabel,
            icon: Blocks,
            desktopOnly: true,
            keywords: ['plugin', 'plugins', 'extension', '插件', '外掛', '扩展', '擴充'],
            run: () => exitSettingsAndRun((s) => s.openPluginsPage())
          }
        ]
      : []),
    {
      id: 'jump-code-tasks',
      title: t('ztc.code.tabs.externalTasks', 'Issues & PRs'),
      domainLabel: codeLabel,
      icon: List,
      keywords: ['task', 'tasks', 'issue', 'pr', '外部任务', '外部任務', '任務', '议题', '議題'],
      run: () => exitSettingsAndRun((s) => s.openTaskPage())
    },
    {
      id: 'jump-code-artifacts',
      title: t('ztc.code.tabs.artifacts', 'Artifacts'),
      domainLabel: codeLabel,
      icon: Files,
      keywords: ['artifact', 'artifacts', 'deliverable', '产出物', '產出物', '产物', '產物'],
      run: () => exitSettingsAndRun((s) => s.openArtifactsPage())
    },
    {
      id: 'jump-devices-mobile',
      title: t('ztc.rail.devicesMenu.mobile', 'Mobile Companion pairing'),
      domainLabel: devicesLabel,
      icon: Smartphone,
      desktopOnly: true,
      keywords: ['mobile', 'phone', 'pair', 'companion', '手机', '手機', '伴侣', '伴侶', '配对', '配對'],
      run: () => exitSettingsAndRun((s) => s.openMobilePage())
    },
    {
      id: 'jump-devices-space',
      title: t('ztc.rail.devicesMenu.diskSpace', 'Workspace Disk Space'),
      domainLabel: devicesLabel,
      icon: HardDrive,
      keywords: ['disk', 'space', 'storage', 'cleanup', '磁盘', '磁碟', '空间', '空間', '清理'],
      run: () => {
        if (window.api?.workspaceSpace?.openWindow) {
          useAppStore.getState().openSpacePage()
        } else {
          exitSettingsAndRun((s) => s.openSpacePage())
        }
      }
    }
  ]
}

export function getMatchingPelagoDomainJumps(
  query: string,
  webClient: boolean,
  t: Translate,
  cloudCompatEnabled = false
): PelagoDomainJumpEntry[] {
  const normalized = query.trim().toLowerCase()
  if (!normalized) {
    return []
  }
  return buildDomainJumpEntries(t, cloudCompatEnabled)
    .filter((entry) => {
      if (entry.desktopOnly && webClient) {
        return false
      }
      return (
        entry.title.toLowerCase().includes(normalized) ||
        entry.domainLabel.toLowerCase().includes(normalized) ||
        entry.keywords.some((kw) => kw.toLowerCase().includes(normalized))
      )
    })
    .slice(0, 4)
}

export function PelagoSettingsSearchDomainJumps({
  matches,
  selectedIndex,
  getOptionId,
  hasSettingsResults
}: {
  matches: readonly PelagoDomainJumpEntry[]
  selectedIndex: number
  getOptionId: (index: number) => string
  hasSettingsResults: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  if (matches.length === 0) {
    return null
  }

  return (
    <div
      data-pelago-settings-domain-jumps=""
      className={cn(
        'space-y-1',
        hasSettingsResults && 'mb-2 border-b border-worktree-sidebar-divider pb-2'
      )}
    >
      <p
        role="presentation"
        className="px-3 pt-1 text-3xs font-medium tracking-wider text-muted-foreground uppercase"
      >
        {t('ztc.settings.jumpToWorkspace', 'In other workspaces')}
      </p>
      {matches.map((entry, index) => {
        const Icon = entry.icon
        const isSelected = index === selectedIndex
        return (
          <button
            key={entry.id}
            id={getOptionId(index)}
            type="button"
            role="option"
            tabIndex={-1}
            aria-selected={isSelected}
            data-current={isSelected ? 'true' : undefined}
            onMouseDown={(event) => event.preventDefault()}
            onClick={entry.run}
            className={cn(
              'flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-xs text-worktree-sidebar-foreground outline-none transition-colors',
              isSelected
                ? 'bg-worktree-sidebar-accent ring-1 ring-worktree-sidebar-ring/25'
                : 'hover:bg-worktree-sidebar-accent/70'
            )}
          >
            <Icon
              className={cn(
                'size-3.5 shrink-0',
                isSelected ? 'text-worktree-sidebar-accent-foreground' : 'text-muted-foreground'
              )}
              aria-hidden
            />
            <span className="min-w-0 flex-1 truncate font-medium">{entry.title}</span>
            <span className="inline-flex shrink-0 items-center gap-0.5 text-2xs text-muted-foreground">
              <span>{entry.domainLabel}</span>
              <ArrowUpRight className="size-3 shrink-0" aria-hidden />
            </span>
          </button>
        )
      })}
    </div>
  )
}

export function PelagoSettingsSidebarDomainFooter({
  cloudCompatEnabled = false
}: {
  cloudCompatEnabled?: boolean
} = {}): React.JSX.Element {
  const t = useTranslate()
  const webClient = isWebClientLocation()
  const items = [
    {
      id: 'footer-team',
      label: t('ztc.rail.team', 'Team'),
      icon: Bot,
      onClick: () => exitSettingsAndRun((s) => s.openZtcDashboardPage('org'))
    },
    {
      id: 'footer-mcp',
      label: t('ztc.settings.footerHub', 'MCP & Hub'),
      icon: Plug,
      onClick: () => exitSettingsAndRun((s) => s.openZtcDashboardPage('integrations'))
    },
    {
      id: 'footer-disk',
      label: t('ztc.settings.footerDisk', 'Disk Space'),
      icon: HardDrive,
      onClick: () => {
        if (window.api?.workspaceSpace?.openWindow) {
          useAppStore.getState().openSpacePage()
        } else {
          exitSettingsAndRun((s) => s.openSpacePage())
        }
      }
    }
  ]

  return (
    <div
      data-pelago-settings-domain-footer=""
      className="shrink-0 border-t border-worktree-sidebar-divider px-3 py-2.5"
    >
      <p className="mb-1.5 px-1 text-2xs text-muted-foreground">
        {webClient
          ? t('ztc.settings.relocatedHintWeb', 'MCP & Skills moved to workspaces')
          : cloudCompatEnabled
            ? t('ztc.settings.relocatedHint', 'Bots, MCP, Skills & Plugins moved to workspaces')
            : t(
                'pelago.settings.relocatedHintStandalone',
                'Bots, MCP & Skills moved to workspaces'
              )}
      </p>
      <div className="flex flex-wrap gap-1">
        {items.map((item) => {
          const Icon = item.icon
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="inline-flex items-center gap-1 rounded-md border border-worktree-sidebar-border bg-worktree-sidebar-accent/50 px-2 py-1 text-2xs font-medium text-worktree-sidebar-foreground outline-none transition-colors hover:bg-worktree-sidebar-accent focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring"
            >
              <Icon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
              <span>{item.label}</span>
              <ArrowUpRight className="size-2.5 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          )
        })}
      </div>
    </div>
  )
}
