// An employee's settings with real-shaped data: every tab and subpage in the drawer, and the tabs in Settings.
import { stampBotHost } from '@/lib/bot-catalog-snapshot'
import { withBotConnectorRuntime } from '@/lib/bot-connector-host-calls.test-fixture'
import { botPackageName } from '../../../../shared/bots/bot-share-status'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { stubBots } from '../../component-fixtures/fixture-bots'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { ConfirmationDialogProvider } from '../dismiss/confirmation/confirmation-dialog'
import type { Bot } from '../../../../shared/bot-types'
import type { PublicKnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { Repo } from '../../../../shared/repository/repo-types'
import {
  type BotSettingsHost,
  type BotSettingsLink,
  botSettingsLinkPlace,
  setBotSettingsPlace
} from '../bots/settings-view/bot-settings-place'
import { EmployeeSettings } from './EmployeeSettings'
const now = Date.now()
const HOUR = 60 * 60 * 1000

const builder: Bot = {
  id: 'bot-builder',
  name: 'Bot builder',
  hostId: 'local',
  folder: 'bot-builder',
  folderWorkspaceId: 'fw-builder',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: false, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: {},
  google: true,
  skillProjects: ['orca', 'website'],
  chatSessionId: null,
  createdAt: 1,
  updatedAt: 1,
  org: { role: 'lead', departmentId: 'dept-tools', title: 'Toolsmith', level: 'M2' }
}

const department: PelagoDepartmentRecord = {
  deptId: 'dept-tools',
  name: 'Tooling',
  kind: 'department',
  kindLabel: null,
  parentDeptId: null,
  headBotId: null,
  linkedGroupId: null,
  autoSyncChannel: false,
  charter: null,
  accentToken: 'primary',
  sortOrder: 0,
  modelPolicy: null,
  createdAt: 1,
  updatedAt: 1
}

const repo = (id: string): Repo => ({
  id,
  path: `/Users/owner/globex/${id}`,
  displayName: id,
  badgeColor: '#737373',
  addedAt: 1
})

const SOUL = '# Bot builder\n\nBuilds and maintains Orca bots for the team.\n\n- Short answers.\n'
const MEMORY =
  '# Memory\n\n- 2026-11-06 Releases go out on Tuesdays\n- 2026-11-01 Times in Eastern\n'
const TOPICS = ['archive', 'bots', 'cloud', 'deploys', 'people', 'releases', 'slack'].map(
  (name) => ({ name: `${name}.md`, isDirectory: false, isSymlink: false })
)

function stub(bot: Bot = builder): void {
  stubBots([bot])
  // Connector accounts answer as unlinked ones do.
  const unlinked = { state: async () => ({ ok: false, error: { code: 'not_linked' } }) }
  for (const api of ['botSlack', 'botLinear', 'botGitHub']) {
    Reflect.set(window.api, api, unlinked)
  }
  const answers: Record<string, (params: Record<string, unknown>) => unknown> = {
    'bots.activity': () => ({
      activity: {
        workers: [],
        inProgress: [],
        completed: [],
        automations: [],
        waits: [],
        upNext: { state: { running: false, seenAt: 0, lastLookedAt: now - HOUR }, items: [] }
      }
    }),
    'bots.tidyUp.get': () => ({
      tidyUp: {
        setting: { on: true, every: 'night' },
        last: {
          at: now - 2 * HOUR,
          tookMs: 90_000,
          chats: 3,
          rowId: null,
          learned: [],
          replaced: [],
          filed: [],
          moved: 2,
          merged: 1,
          undone: false
        },
        running: false,
        turnedOff: null,
        error: null
      }
    }),
    'bots.tools.list': () => ({
      agent: 'claude',
      own: [
        { name: 'sentry', detail: 'npx @sentry/mcp-server', remote: false },
        { name: 'playwright', detail: 'npx @playwright/mcp', remote: false }
      ],
      inherited: ['linear', 'github', 'notion', 'context7', 'local-notes'].map((name) => ({ name }))
    }),
    'bots.tools.problems': () => ({ problems: {} }),
    'bots.skillProjects.scan': (params) => ({
      projects: (Array.isArray(params.repoIds) ? params.repoIds : []).map((id) => ({
        repoId: String(id),
        name: String(id),
        status: 'local',
        skillsDir: `/Users/owner/globex/${String(id)}/.agents/skills`,
        skills: [{ name: 'electron', description: 'Launch and validate Electron apps' }]
      })),
      ...(params.botId
        ? {
            own: {
              skillsDir: '/Users/owner/.orca/bots/release-notes/skills',
              skills: [
                {
                  name: 'release-notes-style',
                  description: 'House style for release notes',
                  folder: '/Users/owner/.orca/bots/release-notes/skills/release-notes-style',
                  loadedBy: ['claude', 'agents']
                }
              ],
              agentOnly: []
            }
          }
        : {})
    }),
    'bots.memory.history': () => ({ rows: [] }),
    'bots.list': () => ({ bots: [bot] }),
    'bots.share.status': () => ({ status: 'ok', value: [] }),
    'bots.org.state': () => ({
      tree: [],
      departments: [department],
      governancePolicy: 'balanced',
      defaultDelegationTimeoutMinutes: 30,
      chiefGroupTriage: true,
      pendingProposals: [],
      recentAudits: [],
      delegations: []
    }),
    'bots.standing.list': () => ({ permissions: [] }),
    'bots.groups.list': () => ({ groups: [] })
  }
  Reflect.set(window.api, 'runtime', {
    ...window.api.runtime,
    call: async ({ method, params }: { method: string; params: Record<string, unknown> }) => {
      const answer = answers[method]
      return answer
        ? { ok: true, result: answer(params) }
        : { ok: false, error: { code: 'runtime_error', message: method } }
    }
  })
  withBotConnectorRuntime(window.api)
  Reflect.set(window.api, 'fs', {
    ...window.api.fs,
    readFile: async ({ filePath }: { filePath: string }) => ({
      content: filePath.endsWith('SOUL.md') ? SOUL : MEMORY,
      isBinary: false
    }),
    readDir: async () => TOPICS
  })
}

function View({ host, bot }: { host: BotSettingsHost; bot: Bot }): React.JSX.Element {
  return (
    <ConfirmationDialogProvider>
      {host === 'sheet' ? (
        <div className="flex h-[860px] flex-col bg-dialog-surface">
          <EmployeeSettings bot={bot} host="sheet" onExit={() => {}} onDeleted={() => {}} />
        </div>
      ) : (
        <div className="settings-view-shell bg-background px-8 pt-6 pb-12">
          <EmployeeSettings bot={bot} host="page" onExit={() => {}} onDeleted={() => {}} />
        </div>
      )}
    </ConfirmationDialogProvider>
  )
}

const store = {
  repos: [repo('orca'), repo('website')],
  folderWorkspaces: [
    makeFolderWorkspace({
      id: 'fw-builder',
      name: 'Bot builder',
      folderPath: '/Users/owner/.orca/bots/bot-builder'
    })
  ]
}

function at(
  host: BotSettingsHost,
  link: BotSettingsLink | undefined,
  width = 608,
  bot: Bot = builder,
  more?: () => void
) {
  return defineFixture({
    width,
    store,
    setup: () => {
      stub(bot)
      more?.()
      setBotSettingsPlace(host, botSettingsLinkPlace(bot.id, link))
    },
    render: () => <View host={host} bot={bot} />
  })
}

// On Linear in Acme with two people, one asking: Linear's whole list on the Who can ask page.
const withPeople: Bot = {
  ...builder,
  linear: { workspaceId: 'org-1', workspaceName: 'Acme' },
  members: [
    { id: 'L-bea', name: 'Bea Ortiz', source: 'linear', workspaceId: 'org-1' },
    { id: 'L-jo', name: 'Jo Park', source: 'linear', workspaceId: 'org-1' }
  ]
}

function linkedLinear(): void {
  Reflect.set(window.api, 'botLinear', {
    state: async () => ({
      ok: true,
      value: {
        workspaces: [
          {
            workspaceId: 'org-1',
            name: 'Acme',
            urlKey: 'acme',
            installed: true,
            userId: 'L-me',
            userName: 'Dana',
            defaultBotId: null
          }
        ],
        installUrl: 'https://connector.example/linear/install'
      }
    })
  })
}

export const profile = at('sheet', undefined)
export const profileNarrow = at('sheet', undefined, 380)
export const permissions = at('sheet', 'tab:permissions')
export const runtime = at('sheet', 'tab:runtime')
export const toolsAndSkills = at('sheet', 'tab:tools')
export const memoryTab = at('sheet', 'tab:memory')
export const schedule = at('sheet', 'tab:schedule')
export const profilePage = at('page', undefined, 900)
export const lookAround = at('sheet', 'look-around')
export const tidyUp = at('sheet', 'tidy-up')
export const soul = at('sheet', 'soul')
export const memory = at('sheet', 'memory')
export const connectors = at('sheet', 'connectors')
export const whoCanAsk = at('sheet', 'who-can-ask')
export const tools = at('sheet', 'tools')
// The tools it gets from its agent, open: each with its brand's logo where one is known.
export const toolsInherited = {
  ...tools,
  interact: async (frame: HTMLElement) => {
    await new Promise((resolve) => setTimeout(resolve, 150))
    Array.from(frame.querySelectorAll<HTMLButtonElement>('button[aria-expanded="false"]'))
      .at(-1)
      ?.click()
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
}
export const skills = at('sheet', 'skills')
export const sharing = at('sheet', 'sharing')
export const sharingNarrow = at('sheet', 'sharing', 260)

/** The bot's live link, as Orca Cloud lists it. */
function sharedLink(): void {
  const runtime = window.api.runtime
  Reflect.set(window.api, 'runtime', {
    ...runtime,
    call: async (request: { method: string; params: Record<string, unknown> }) =>
      request.method === 'bots.share.status'
        ? {
            ok: true,
            result: {
              status: 'ok',
              value: [
                {
                  id: 'k7Qm2xR9vTb4',
                  url: 'https://app.onorca.dev/bots/share/k7Qm2xR9vTb4',
                  packageId: 'package-1',
                  name: botPackageName(builder.id),
                  createdAt: '2026-10-30T15:00:00.000Z',
                  canonical: true,
                  pinnedVersionId: 'v2',
                  pinnedPublishedAt: '2026-11-09T20:12:00.000Z',
                  pinnedDigest: 'digest'
                }
              ]
            }
          }
        : runtime.call(request)
  })
}
export const sharingShared = at('sheet', 'sharing', 608, builder, sharedLink)
export const toolsShared = at('sheet', 'tab:tools', 608, builder, sharedLink)
export const memoryPage = at('page', 'memory', 900)
export const whoCanAskEmpty = at('sheet', 'who-can-ask', 608, {
  ...builder,
  slack: null,
  linear: null,
  github: null
})
export const whoCanAskPeople = at('sheet', 'who-can-ask', 608, withPeople, linkedLinear)

// Made from Dara's link: who shared it and when, with its original a click away.
const fromLink: Bot = {
  ...builder,
  sharedFrom: {
    shareId: 'k7Qm2xR9vTb4',
    packageId: 'package-1',
    versionId: 'version-1',
    sharedBy: 'Dara Okafor',
    sharedAt: '2026-11-08T15:00:00.000Z'
  }
}
export const rootFromLink = at('sheet', undefined, 608, fromLink)
export const rootFromLinkNarrow = at('sheet', undefined, 380, fromLink)
// A long sharer name: it truncates, and View original stays whole.
export const rootFromLinkLongName = at('sheet', undefined, 380, {
  ...fromLink,
  sharedFrom: fromLink.sharedFrom && {
    ...fromLink.sharedFrom,
    sharedBy: 'Alexandria Catherine Montgomery-Whitfield'
  }
})

const studio: PublicKnownRuntimeEnvironment = {
  id: 'studio',
  name: 'Design studio Mac mini in the back office',
  createdAt: 1,
  updatedAt: 1,
  lastUsedAt: null,
  runtimeId: null,
  endpoints: [],
  preferredEndpointId: 'studio'
}

// Long values in a narrow drawer: a long bot name, server name, people list and project list.
export const longValues = defineFixture({
  ...at(
    'sheet',
    undefined,
    380,
    stampBotHost('runtime:studio', {
      ...withPeople,
      name: 'Release notes and changelog builder'
    }),
    () => {
      linkedLinear()
      // The studio server answers as this computer's runtime does.
      Reflect.set(window.api, 'runtimeEnvironments', {
        ...window.api.runtimeEnvironments,
        call: async (request: { method: string; params: Record<string, unknown> }) =>
          request.method === 'status.get'
            ? { ok: true, result: createCompatibleRuntimeStatusResponse('studio').result }
            : window.api.runtime.call(request)
      })
    }
  ),
  store: { ...store, runtimeEnvironments: [studio] }
})
