// The Organization page with an employee's settings open: beside the chart, and over the page where there is no room.
import { useEffect } from 'react'
import { PelagoOrgPanel } from '@/components/pelago-org/PelagoOrgPanel'
import { usePelagoOrgState } from '@/components/pelago-org/pelago-org-client'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { useHostBots } from '@/lib/bot-catalog'
import type { Bot } from '../../../shared/bot-types'
import { makeTestBot } from '../../../shared/bots/bot.test-fixture'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { buildOrgTreeNodes } from '../../../shared/ztc-bots/pelago-org-tree'
import { defineFixture } from '../component-fixtures/component-fixture'
import { stubBots } from '../component-fixtures/fixture-bots'
import { openPelagoBotSettingsSheet } from './pelago-context-drawer-events'
import { PelagoBotSettingsSheetHost } from './PelagoBotSettingsSheetHost'

const department = (deptId: string, name: string, headBotId: string): PelagoDepartmentRecord => ({
  deptId,
  name,
  kind: 'department',
  kindLabel: null,
  parentDeptId: null,
  headBotId,
  linkedGroupId: null,
  autoSyncChannel: false,
  charter: null,
  accentToken: 'primary',
  sortOrder: 0,
  modelPolicy: null,
  createdAt: 1,
  updatedAt: 1
})

const person = (id: string, name: string, org: Bot['org']): Bot =>
  makeTestBot({ id, name, folder: id, folderWorkspaceId: `fw-${id}`, agent: 'claude', org })

const departments = [
  department('market', 'Marketing', 'lin'),
  department('ops', 'Operations', 'song'),
  department('finance', 'Finance', 'tang')
]
const bots = [
  person('zhou', 'Zhou Ning', { role: 'chief' }),
  person('lin', 'Lin Xia', { role: 'lead', departmentId: 'market', level: 'M2' }),
  person('he', 'He Xiaoman', { role: 'member', departmentId: 'market' }),
  person('song', 'Song Yuan', { role: 'lead', departmentId: 'ops' }),
  person('xu', 'Xu He', { role: 'member', departmentId: 'ops' }),
  person('tang', 'Tang Li', { role: 'lead', departmentId: 'finance' }),
  person('fang', 'Fang Zhou', { role: 'member', departmentId: 'finance' })
]

function setup(wide: boolean): void {
  stubBots(bots, undefined, {
    results: {
      'bots.org.state': {
        tree: buildOrgTreeNodes(bots, departments),
        departments,
        governancePolicy: 'balanced',
        defaultDelegationTimeoutMinutes: 30,
        chiefGroupTriage: true,
        pendingProposals: [],
        recentAudits: [],
        delegations: []
      },
      'bots.standing.list': { permissions: [] }
    }
  })
  const matchMedia = window.matchMedia.bind(window)
  window.matchMedia = (query) =>
    query === '(min-width: 1330px)' ? matchMedia(wide ? 'all' : 'not all') : matchMedia(query)
}

function OrganizationPage({
  botId,
  sidebar
}: {
  botId: string
  sidebar: boolean
}): React.JSX.Element {
  const shownBots = useHostBots('local')
  const org = usePelagoOrgState({ hostId: 'local', target: { kind: 'local' } })
  useEffect(() => {
    const bot = bots.find((entry) => entry.id === botId)
    if (bot) {
      openPelagoBotSettingsSheet(bot)
    }
  }, [botId])
  return (
    <ConfirmationDialogProvider>
      <div
        data-pelago-shell="company-desk"
        data-pelago-has-topbar=""
        className="fixed inset-0 flex bg-sidebar"
      >
        {sidebar ? <div className="w-64 shrink-0" /> : null}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="h-11 shrink-0" />
          <div
            data-pelago-stage=""
            className="mr-2 mb-2 flex min-h-0 min-w-0 flex-1 flex-col overflow-auto rounded-xl border border-border bg-background p-3"
          >
            <PelagoOrgPanel
              hostId="local"
              target={{ kind: 'local' }}
              bots={shownBots}
              state={org.state}
              loading={org.loading}
              error={org.error}
              onRefresh={org.refresh}
            />
          </div>
        </div>
      </div>
      <PelagoBotSettingsSheetHost />
    </ConfirmationDialogProvider>
  )
}

const page = (wide: boolean, botId: string, sidebar = true) =>
  defineFixture({
    width: 1280,
    store: { activeView: 'ztc-dashboard', ztcDashboardSection: 'org' },
    setup: () => setup(wide),
    render: () => <OrganizationPage botId={botId} sidebar={sidebar} />
  })

export const besideTheChart = page(true, 'lin')
export const besideTheChartLastDepartment = page(true, 'fang')
// As much room as a 1536px window has: the chart fills the page's height and the rail gives way.
export const besideTheFullChart = page(true, 'fang', false)
export const overThePage = page(false, 'lin')
