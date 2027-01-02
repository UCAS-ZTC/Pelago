// Pages of the company window that the search in Settings also finds, by their names and their former names.
import type { ComponentType } from 'react'
import {
  Blocks,
  BookOpen,
  Bot,
  Brain,
  CalendarClock,
  Compass,
  Files,
  HardDrive,
  History,
  Home,
  KeyRound,
  List,
  MessageSquare,
  Plug,
  ShieldCheck,
  Smartphone,
  Sparkles,
  UserRoundCog,
  Waypoints,
  Workflow,
  Zap,
  type LucideProps
} from 'lucide-react'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { getOnlineServiceSearchEntries } from '@/components/tools-page/online-services-search'
import type { Translate } from '@/i18n/use-translate'
import { noteFormerName, pelagoFormerNames } from '@/pelago-shell/pelago-former-names'
import {
  goToPelagoPlace,
  pelagoGroupName,
  pelagoGroupOf,
  pelagoPlaceName,
  type PelagoPlace
} from '@/pelago-shell/pelago-page-places'
import { useAppStore } from '@/store/index'
import { openToolsPage } from './open-tools-page'

export type PelagoDomainJumpEntry = {
  id: string
  title: string
  domainLabel: string
  icon: ComponentType<LucideProps>
  keywords: readonly string[]
  desktopOnly?: boolean
  place?: PelagoPlace
  run: () => void
}

export function exitSettingsAndRun(
  fn: (state: ReturnType<typeof useAppStore.getState>) => void
): void {
  navigateFromRail(() => {
    const state = useAppStore.getState()
    if (state.activeView === 'settings') {
      state.closeSettingsPage()
    }
    fn(useAppStore.getState())
  })
}

export function openDiskSpace(): void {
  if (window.api?.workspaceSpace?.openWindow) {
    useAppStore.getState().openSpacePage()
  } else {
    exitSettingsAndRun((s) => s.openSpacePage())
  }
}

export function buildPelagoDomainJumps(
  t: Translate,
  cloudCompatEnabled: boolean
): PelagoDomainJumpEntry[] {
  const codeLabel = t('ztc.rail.code', 'Code')
  const devicesLabel = t('ztc.rail.devices', 'Devices')
  const page = (
    id: string,
    place: PelagoPlace,
    icon: ComponentType<LucideProps>,
    keywords: readonly string[],
    title = pelagoPlaceName(place, t)
  ): PelagoDomainJumpEntry => ({
    id,
    place,
    title,
    domainLabel: pelagoGroupName(pelagoGroupOf(place)!, t),
    icon,
    keywords: [...keywords, ...pelagoFormerNames(place)],
    run: () => goToPelagoPlace(place)
  })
  return [
    {
      id: 'jump-home',
      title: t('pelago.nav.briefing', 'Briefing'),
      domainLabel: 'Pelago',
      icon: Home,
      keywords: ['home', 'briefing', 'needs your action', 'recent results', '简报', '簡報', '首页', '首頁', '待我处理', '待我處理', '等我拍板', '近期成果', '昨天至今', '成本明细', '成本明細', '每日明细', '每日明細'],
      run: () => exitSettingsAndRun((s) => s.openZtcDashboardPage('cards'))
    },
    page('jump-models', 'models', Waypoints, ['model', 'models', 'routing', 'cost', 'spend', 'budget', '模型', '成本', '花费', '花費', '预算', '預算'], t('pelago.nav.models', 'Model Routing Center')),
    {
      id: 'jump-team-org',
      title: t('pelago.nav.organization', 'Organization'),
      domainLabel: 'Pelago',
      icon: Bot,
      keywords: ['bot', 'bots', 'team', 'org', 'chief', '团队', '组织', '组织架构', '幕僚长', '审批', '進行中', '进行中', '正在处理', '團隊', '組織', '組織架構', '幕僚長', '審批', '正在處理'],
      run: () => exitSettingsAndRun((s) => s.openZtcDashboardPage('org'))
    },
    page('jump-approval-rules', 'approvals', ShieldCheck, ['approval', 'permissions granted', 'governance', '审批规则', '审批方式', '授权记录', '治理', '審批規則', '審批方式', '授權記錄']),
    page('jump-team-shared', 'policies', BookOpen, ['policies', 'shared', 'soul', 'brain', '制度', '制度与知识', '制度與知識', '公司制度', '共享', '共用']),
    page('jump-memory', 'memory', Brain, ['memory', '记忆', '共享记忆', '記憶', '共享記憶']),
    page('jump-employee-defaults', 'defaults', UserRoundCog, ['new employee', 'defaults', 'web search', '新员工', '默认设置', '网页搜索', '新員工', '預設設定', '網頁搜尋']),
    page('jump-team-vault', 'tools', KeyRound, ['tool', 'server', 'vps', 'ssh', 'mcp', 'password', 'key', '工具', '服务器', '密码', '密钥', '伺服器', '密碼', '金鑰', 'vault', 'credential', 'credentials', '凭据', '凭据档案', '钥匙串', '在线服务', '憑證', '憑證檔案', '鑰匙圈', '線上服務']),
    ...getOnlineServiceSearchEntries().map(
      ({ provider, title, keywords }): PelagoDomainJumpEntry => ({
        id: `jump-online-${provider}`,
        title,
        domainLabel: pelagoPlaceName('tools', t),
        icon: Plug,
        // Words all of them share would push the pages themselves out of the few lines there are.
        keywords: keywords.filter((word) => word.toLowerCase().includes(provider.toLowerCase().slice(0, 5))),
        run: () => openToolsPage({ online: provider })
      })
    ),
    page('jump-hub-im-bridge', 'chat-apps', MessageSquare, ['im', 'im bridge', 'im channels', 'chat app', 'feishu', 'lark', 'telegram', 'dingtalk', '聊天软件', '飞书', '飞书通道', '钉钉', '微信', '手机遥控', 'im 通道', '聊天軟體', '飛書', '飛書通道', '釘釘', '手機遙控']),
    page('jump-hub-pipelines', 'workflows', Workflow, ['sop', 'pipeline', 'pipelines', 'workflow', '产线', '流水线', '自动化', '產線', '流水線', '自動化']),
    page('jump-hub-events', 'events', Zap, ['event', 'events', 'rule', '事件', '联动', '聯動', '規則', '规则']),
    page('jump-hub-schedules', 'automations', CalendarClock, ['automation', 'automations', 'schedule', 'routine', 'cron', '定时', '定時', '排程', '例程', '自动化', '自動化'], t('pelago.nav.automations', 'Automations')),
    page('jump-runs', 'runs', History, ['run', 'runs', 'history', '运行记录', '執行記錄', '運行記錄']),
    page('jump-playbooks', 'playbooks', Compass, ['playbook', 'template', '玩法', '玩法模板', '模板', '範本']),
    page('jump-hub-skills', 'skills', Sparkles, [
      'skill',
      'skills',
      '技能',
      ...(cloudCompatEnabled ? ['share skills', 'shared links', '分享', '链接', '連結'] : [])
    ]),
    ...(cloudCompatEnabled
      ? [
          {
            ...page('jump-hub-plugins', 'plugins', Blocks, ['plugin', 'plugins', 'extension', '插件', '外掛', '扩展', '擴充']),
            desktopOnly: true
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
      run: openDiskSpace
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
  return buildPelagoDomainJumps(t, cloudCompatEnabled)
    .filter(
      (entry) =>
        !(entry.desktopOnly && webClient) &&
        [entry.title, entry.domainLabel, ...entry.keywords].some((word) =>
          word.toLowerCase().includes(normalized)
        )
    )
    .slice(0, 5)
    .map((entry) => ({
      ...entry,
      run: () => {
        if (entry.place) {
          noteFormerName(query, entry.place, t)
        }
        entry.run()
      }
    }))
}
