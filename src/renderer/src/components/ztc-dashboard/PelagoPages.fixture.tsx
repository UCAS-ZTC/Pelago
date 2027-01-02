// The five entrances with their pages as an owner sees them: left rail, top bar, tabs and page together.
import { useMemo, useState } from 'react'
import { stubBots } from '../../component-fixtures/fixture-bots'
import { defineFixture, type ComponentFixture } from '../../component-fixtures/component-fixture'
import type { AppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import AutomationsPage from '@/components/automations/AutomationsPage'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import SkillsPage from '@/components/skills/SkillsPage'
import ZtcDashboardPage from './ZtcDashboardPage'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../../shared/bot-types'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { PelagoCompanySidebar } from '@/pelago-shell/PelagoCompanySidebar'
import { PelagoTopBar } from '@/pelago-shell/PelagoTopBar'
import {
  PelagoCompanyDeskMountedContext,
  PelagoTopBarMountedContext,
  PelagoTopBarSlotsContext
} from '@/pelago-shell/pelago-topbar-context'

const DEPARTMENTS = [
  ['market', '\u5e02\u573a\u90e8', 'chart-2'],
  ['ops', '\u8fd0\u8425\u90e8', 'chart-3'],
  ['money', '\u8d22\u52a1\u90e8', 'chart-4']
].map(([deptId, name, accentToken], sortOrder) => ({
  deptId, name, kind: 'department', kindLabel: null, parentDeptId: null, headBotId: null, linkedGroupId: null,
  autoSyncChannel: false, charter: null, accentToken, sortOrder, modelPolicy: null, createdAt: 1, updatedAt: 1
}))
const PEOPLE = [
  ['zhou', '\u5468\u5b81', '\u603b\u88c1\u52a9\u7406', 'bear', undefined, 'chief'],
  ['lin', '\u6797\u590f', '\u5e02\u573a\u90e8\u4e3b\u7ba1', 'cat', 'market', 'lead'],
  ['he', '\u8d3a\u5c0f\u6ee1', '\u54c1\u724c\u7b56\u5212', 'rabbit', 'market', 'member'],
  ['gu', '\u987e\u8a00', '\u5185\u5bb9\u7f16\u8f91', 'panda', 'market', 'member'],
  ['song', '\u5b8b\u4e88\u5b89', '\u8fd0\u8425\u4e3b\u7ba1', 'dog', 'ops', 'lead'],
  ['tang', '\u5510\u68a8', '\u8d22\u52a1\u4e3b\u7ba1', 'cat', 'money', 'lead']
].map(
  ([id, name, title, mascot, departmentId, role]) =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: what these pages read of an employee.
    ({
      id, name, avatar: `mascot:${mascot}`, hostId: 'local', agent: 'pelago-direct', paused: false, members: [],
      folder: id, folderWorkspaceId: `fw-${id}`, github: {}, notifications: {}, skillProjects: [], createdAt: 1, updatedAt: 1,
      org: { role, title, departmentId }
    }) as unknown as Bot
)
const now = Date.now()
const DAY = 86_400_000
const tool = (id: string, kind: string, name: string, where: string, over: Record<string, unknown> = {}) => ({
  id, kind, name, where, state: 'works', problem: null, detail: null, checkedAt: now, forWhom: { who: 'everyone' },
  addedBy: null, addedAt: now - 9 * DAY, registered: 'known', plugin: null, howToUse: null, limited: null, asksFirst: true,
  lastUse: { at: now - 3_600_000, employee: '\u6797\u590f', ok: true }, recentUses: 12, proposalId: null, changesToolId: null, ...over
})
const ANSWERS = {
  'bots.shared.get': {
    folder: 'C:\\Users\\mei\\.pelago\\bots\\_shared',
    soul: '# \u516c\u53f8\u5236\u5ea6\n\n- \u5bf9\u5916\u53d1\u5e03\u524d\uff0c\u7531\u90e8\u95e8\u4e3b\u7ba1\u6838\u5bf9\u4e00\u6b21\u3002\n- \u62a5\u544a\u5148\u5199\u7ed3\u8bba\uff0c\u518d\u5217\u4f9d\u636e\u548c\u6765\u6e90\u3002\n- \u5ba2\u6237\u8d44\u6599\u53ea\u5b58\u5728\u516c\u53f8\u6587\u4ef6\u5939\u3002\n- \u4e0d\u786e\u5b9a\u7684\u5185\u5bb9\u8981\u660e\u786e\u8bf4\u660e\u3002\n',
    soulSignature: 's1',
    memory: '- \u5143\u65e6\u6d3b\u52a8\u7684\u4e3b\u9898\u662f\u201c\u65b0\u5e74\u7b2c\u4e00\u676f\u201d\n- \u5468\u62a5\u6bcf\u5468\u4e94 17:00 \u524d\u53d1\u51fa\n- \u4e3b\u8981\u5ba2\u6237\u5728\u534e\u4e1c\u548c\u534e\u5357\n- \u54c1\u724c\u8272\u4e3a\u6df1\u7d2b\u8272\uff0c\u6807\u9898\u7528\u5fae\u8f6f\u96c5\u9ed1\n',
    topics: ['brand.md'],
    defaults: { defaultInheritSharedSkills: true },
    sharedSkills: [
      { name: '\u5468\u62a5\u64b0\u5199', description: '\u6309\u516c\u53f8\u683c\u5f0f\u6c47\u603b\u4e00\u5468\u7684\u7ed3\u679c\u3001\u6570\u5b57\u548c\u4e0b\u5468\u8ba1\u5212\u3002', folder: 'weekly-report', entry: 'weekly-report' },
      { name: '\u5ba2\u6237\u56de\u8bbf', description: '\u56de\u8bbf\u524d\u67e5\u770b\u8ba2\u5355\uff0c\u56de\u8bbf\u540e\u8bb0\u5f55\u53cd\u9988\u3002', folder: 'customer-call', entry: 'customer-call' }
    ]
  },
  'bots.org.state': {
    tree: [], departments: DEPARTMENTS, governancePolicy: 'balanced', defaultDelegationTimeoutMinutes: 30, chiefGroupTriage: false,
    pendingProposals: [], recentAudits: [], delegations: []
  },
  'bots.org.departments.memory.get': { deptId: 'market', text: '- \u516c\u4f17\u53f7\u6bcf\u5468\u4e8c\u3001\u5468\u56db\u66f4\u65b0\n- \u6d3b\u52a8\u9884\u544a\u63d0\u524d\u4e09\u5929\u53d1\u5e03\n', signature: 'm1' },
  'bots.standing.list': { permissions: [] },
  'bots.companyTool.list': {
    tools: [
      tool('papers', 'tool_server', '\u6587\u732e\u68c0\u7d22', 'https://papers.example.com/mcp', { state: 'fails', problem: 'sign_in_needed', asksFirst: false }),
      tool('invoice', 'web_service', '\u53d1\u7968\u8bc6\u522b', 'https://invoice.example.com/v1/read', { state: 'fails', problem: 'secret_missing', lastUse: null, asksFirst: false }),
      tool('weather', 'web_service', '\u5929\u6c14\u67e5\u8be2', 'https://api.qweather.com/now', { asksFirst: false }),
      tool('orders', 'tool_server', '\u8ba2\u5355\u7cfb\u7edf', 'https://orders.example.com/mcp'),
      tool('www', 'computer', '\u5b98\u7f51\u670d\u52a1\u5668', 'root@www.example.com')
    ],
    unread: []
  },
  'bots.vault.list': { available: true, protection: { kind: 'os-keychain' }, entries: [] },
  'mcpServers.list': { servers: [], agentFiles: {} },
  'mcpServers.discover': { servers: [] },
  'pelago.webSearch.getConfig': { provider: 'auto', searxngBaseUrl: null, providers: {}, protection: null },
  'pelago.models.catalog': { entries: [], overrides: [], installedAgents: [], newDiscoveryCount: 0, companyPolicy: null },
  'pelago.modelFabric.list': {
    providers: [
      {
        id: 'deepseek', label: 'DeepSeek', protocol: 'openai-chat', baseUrl: 'https://api.deepseek.com/v1', enabled: true, authHeaderMode: 'bearer',
        allowPrivateNetwork: false, createdAt: 1, updatedAt: 1, keys: [{ id: 'k1', label: '\u516c\u53f8', preview: '****7f3a', enabled: true, createdAt: 1, status: 'ok' }],
        models: [{ id: 'deepseek-chat', displayName: 'DeepSeek Chat', enabled: true }]
      }
    ],
    routeGroups: [], defaultTarget: null, encryptionAvailable: true
  },
  'pelago.modelFabric.status': { running: true, port: 0 },
  'pelago.pipelines.list': { pipelines: [] },
  'pelago.pipelines.runs.list': { runs: [], total: 0 },
  'pelago.models.finopsSummary': {
    windowDays: 7, generatedAt: now, totalCalls: 0, totalInputTokens: 0, totalOutputTokens: 0, totalCacheReadTokens: 0, measuredCostUsd: 0,
    estimatedCostUsd: 0, frontierBaselineUsd: 0, estimatedSavingsUsd: 0, estimatedSavingsPercent: 0, totalQuotaUnits: 0, frontierBaselineQuotaUnits: 0,
    savedQuotaUnits: 0, failoverCalls: 0, byTier: [], byAgent: [], byBot: [], budgetAlerts: []
  },
  'pelago.models.finopsDaily': {
    days: [0.8, 1.2, 0.6, 1.9, 1.1, 0.3, 0.2, 1.4, 0.9, 1.6, 2.1, 1.3, 0, 0].map((measuredCostUsd, index) => ({
      dayKey: new Date(now - (13 - index) * DAY).toISOString().slice(0, 10), measuredCostUsd, estimatedCostUsd: 0, measuredCalls: 9, estimatedCalls: 0,
      unpricedCalls: 0, unmeteredCalls: 0, localFreeCalls: 0, totalCalls: 9, totalQuotaUnits: 9, byTier: [], byBot: [], byModel: []
    })),
    budgetAlerts: [], generatedAt: now
  },
  'automation.emergencyStop.get': { stopped: false, updatedAt: null, heldCount: 0, heldEventsCount: 0, heldOnceCount: 0, heldItems: [] },
  'automation.unifiedRuns.briefingRecent': { items: [], sourceErrors: [], failingSchedules: [], total: 0 },
  'automation.unifiedRuns.list': { items: [], sourceErrors: [], nextCursor: null, total: 0 },
  'bots.items.owner.list': { items: [] },
  'pelago.im.status': {
    vaultProtected: true,
    feishu: { enabled: false, domain: 'feishu', appId: '', hasSecret: false, allowPrivateNetwork: false, useSystemProxy: true, briefingTime: '09:00', pushSubscriptions: {} },
    telegram: { enabled: false, hasSecret: false, useSystemProxy: true, allowPrivateNetwork: false, briefingTime: '09:00', pushSubscriptions: {} },
    statuses: {
      feishu: { channel: 'feishu', enabled: false, configured: false, state: 'unconfigured', pairedOwner: null, activePairing: null },
      telegram: { channel: 'telegram', enabled: false, configured: false, state: 'unconfigured', pairedOwner: null, activePairing: null }
    }
  },
  'skills.discover': { skills: [], sources: [] },
  'events.log.list': { events: [], total: 0 },
  'events.rules.list': { rules: [] },
  'events.webhook.status': { webhook: { enabled: false, listening: false, port: 8787, url: null, tokenPreview: null } }
}

const SKILLS = {
  skills: [
    ['\u6570\u636e\u6c47\u603b', '\u628a\u591a\u4efd\u8868\u683c\u5408\u6210\u4e00\u4efd\uff0c\u6807\u51fa\u5f02\u5e38\u503c\u3002'],
    ['\u516c\u4f17\u53f7\u6392\u7248', '\u6309\u54c1\u724c\u89c4\u8303\u6392\u7248\uff0c\u68c0\u67e5\u9519\u522b\u5b57\u3002']
  ].map(([name, description], index) => ({
    id: `s${index}`, name, description, providers: ['agent-skills'], sourceKind: 'home', sourceLabel: '~/.agents/skills', rootPath: '/home/mei/.agents/skills',
    directoryPath: `/home/mei/.agents/skills/s${index}`, skillFilePath: `/home/mei/.agents/skills/s${index}/SKILL.md`, installed: true, updatedAt: now - DAY
  })),
  sources: [], scannedAt: now
}

const LAYOUT = {
  activeView: 'ztc-dashboard', activeTabCanExpand: false, appRailVisible: false, creationLayoutActive: false, hasActiveWorktree: false,
  isFullScreen: false, leftSidebarStyle: {}, leftTitlebarChromeLayout: { shouldMount: false, isFloating: false, showToggle: false },
  rightSidebarOpen: false, showSidebar: true, showRightSidebarControls: false, showTitlebarExpandButton: false, sidebarOpen: true, zenMode: false
} as unknown as AppChromeLayout

function Window({ width }: { width: number }): React.JSX.Element {
  const [startEl, setStartEl] = useState<HTMLDivElement | null>(null)
  const [endEl, setEndEl] = useState<HTMLDivElement | null>(null)
  const activeView = useAppStore((s) => s.activeView)
  const inner = width - 270
  const slots = useMemo(
    () => ({ startEl, endEl, headerInnerWidth: inner, availableWidth: inner }),
    [endEl, inner, startEl]
  )
  const noop = (): void => undefined
  return (
    <ConfirmationDialogProvider>
      <PelagoCompanyDeskMountedContext.Provider value={true}>
        <PelagoTopBarMountedContext.Provider value={true}>
          <PelagoTopBarSlotsContext.Provider value={slots}>
            <div data-pelago-shell="company-desk" data-pelago-has-topbar="" className="flex overflow-hidden bg-sidebar" style={{ width, height: 913 }}>
              <PelagoCompanySidebar
                hostId="local" bots={PEOPLE} groups={[]} departments={DEPARTMENTS as never}
                deptNameById={new Map(DEPARTMENTS.map(({ deptId, name }) => [deptId!, name!]))}
                activeBotId={null} appVersion="0.2.25" onOpenWhatsNew={noop} onOpenFeedback={noop}
              />
              <div className="flex min-w-0 flex-1 flex-col">
                <PelagoTopBar
                  layout={{ ...LAYOUT, activeView }} sidebarVisible narrowMode={false} activeBot={null} activeGroup={null} activeHostId="local" hostOptions={[]}
                  appVersion="0.2.25" showWhatsNewPill={false} onSelectHost={noop} onToggleSidebar={noop} onOpenWhatsNew={noop} onDismissWhatsNew={noop}
                  budget={{
                    headerInnerWidth: inner, availableWidth: inner, showFullWhatsNew: false, showFullSearch: inner > 560, showWideHost: false,
                    showEngineeringLabel: false, updateItemSize: null, extraRightReserve: 0
                  }}
                  onStartSlotRef={setStartEl} onEndSlotRef={setEndEl}
                />
                <div data-pelago-framed-stage="true" className="relative mr-2 mb-2 flex min-h-0 flex-1 flex-col overflow-clip rounded-xl border border-border bg-background shadow-xs">
                  {activeView === 'skills' ? <SkillsPage /> : activeView === 'automations' ? <AutomationsPage /> : <ZtcDashboardPage />}
                </div>
              </div>
            </div>
          </PelagoTopBarSlotsContext.Provider>
        </PelagoTopBarMountedContext.Provider>
      </PelagoCompanyDeskMountedContext.Provider>
    </ConfirmationDialogProvider>
  )
}

const settle = (ms = 1500): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
function shot(open: () => void, { width = 1710, store = {} }: { width?: number; store?: ComponentFixture['store'] } = {}): ComponentFixture {
  return defineFixture({
    width: width + 32,
    setup: () => {
      stubBots(PEOPLE, undefined, { results: ANSWERS })
      Reflect.set(window.api, 'skills', { ...window.api.skills, discover: async () => SKILLS })
      useAppStore.setState((state) => ({
        settings: { ...(state.settings ?? getDefaultSettings('/home/mei')), uiLanguage: 'zh' as never },
        runtimeEnvironmentCatalogSettled: true,
        ...store
      }))
      open()
    },
    render: () => <Window width={width} />,
    interact: () => settle()
  })
}
const openTab = (sharedTab: 'instructions' | 'memory' | 'departments' | 'approvals' | 'defaults' | 'models' | 'tools' | 'chat-apps') => (): void =>
  useAppStore.getState().openZtcDashboardPage('shared', { sharedTab })

export const policies = shot(openTab('instructions'))
export const memory = shot(openTab('memory'))
export const departmentMemory = shot(openTab('departments'))
export const approvals = shot(openTab('approvals'))
export const defaults = shot(openTab('defaults'))
export const models = shot(openTab('models'))
export const tools = shot(openTab('tools'))
export const chatApps = shot(openTab('chat-apps'))
export const skills = shot(() => useAppStore.getState().openSkillsPage())
export const automations = shot(() => useAppStore.getState().openAutomationsPage())
export const workflows = shot(() => useAppStore.getState().openZtcDashboardPage('pipelines'))
export const events = shot(() => useAppStore.getState().openZtcDashboardPage('events'))
export const briefing = shot(() => useAppStore.getState().openZtcDashboardPage('cards'))
export const organization = shot(() => useAppStore.getState().openZtcDashboardPage('org'))
export const narrow = shot(openTab('instructions'), { width: 900 })
