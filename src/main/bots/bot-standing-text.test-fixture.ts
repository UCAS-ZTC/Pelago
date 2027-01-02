// What an employee carries in every call, put together by the functions the app itself uses: its instructions and its
// tool list, for each post on each engine of one ordinary company.
import type { Bot, BotAgent } from '../../shared/bot-types'
import { coreEntranceTools, isToolEntranceTool } from '../../shared/ztc-bots/pelago-tool-entrance'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { createCompactToolController } from '../pelago-direct/pelago-direct-compact-tools'
import { selectDirectCollabToolsForSession } from '../pelago-direct/pelago-direct-collab-tool-defs'
import { toolsForDirectMode } from '../pelago-direct/pelago-direct-tool-policy'
import { buildDirectTurnSystemPrompts } from '../pelago-direct/pelago-direct-turn-prompts'
import { FIND_TOOLS_DEFINITION, shortInList, USE_TOOL_DEFINITION } from '../pelago-tools/entrance/tool-entrance-find'
import { entranceTool } from '../pelago-tools/entrance/tool-entrance-tools'
import { toolEntranceSection } from '../pelago-tools/entrance/tool-entrance-instructions'
import { localBotHomeFilesystem } from './bot-home'
import { buildBotPreamble } from './bot-preamble'
import type { BotPromptCapabilities } from './bot-prompt-capability-types'
import { appendSubordinateWorkFoldersSection } from './pelago-org/pelago-subordinate-work-folders'
import { appendSharedDeliverablesSection } from './pelago-shared-deliverables'
import { resetToolEntranceEnabledCache } from './ztc-shared/pelago-calls-tools'
import { buildPelagoOrgRosterSection } from './ztc-shared/pelago-org-preamble'
import { makeSnapshotBot, SAMPLE_DEPT } from './ztc-shared/pelago-tool-calls-prompts.test-fixture'

export const STANDING_ENGINES = ['pelago-direct', 'codex', 'antigravity'] as const
export const STANDING_POSTS = ['chief', 'lead', 'member'] as const
export type StandingPost = (typeof STANDING_POSTS)[number]

/** What the test company has: the web and a browser, no other service. */
export const USUAL_SERVICES: BotPromptCapabilities = {
  webAccess: true,
  controlledBrowser: true,
  chatAppConnected: false,
  hasA2aPeers: false,
  hasSavedServices: false,
  hasGitRepos: false
}
export const ALL_SERVICES: BotPromptCapabilities = {
  webAccess: true,
  controlledBrowser: true,
  chatAppConnected: true,
  hasA2aPeers: true,
  hasSavedServices: true,
  hasGitRepos: true
}

const department = (deptId: string, name: string, charter: string): PelagoDepartmentRecord => ({
  ...SAMPLE_DEPT,
  deptId,
  name,
  headBotId: `lead-${deptId}`,
  charter
})

export const STANDING_DEPARTMENTS = [
  department('sales', 'Sales', 'Win and keep customers; every offer is checked for margin.'),
  department('product', 'Product', 'Keep the catalogue right and up to date.'),
  department('service', 'Service', 'Answer customers within one working day.')
]

function company(agent: BotAgent): Bot[] {
  const people = STANDING_DEPARTMENTS.flatMap(({ deptId, name }) => [
    makeSnapshotBot(`lead-${deptId}`, `${name} Lead`, agent, {
      role: 'lead',
      managerBotId: 'chief',
      departmentId: deptId
    }),
    ...[1, 2].map((n) =>
      makeSnapshotBot(`${deptId}-${n}`, `${name} ${n}`, agent, {
        role: 'member',
        managerBotId: `lead-${deptId}`,
        departmentId: deptId
      })
    )
  ])
  return [makeSnapshotBot('chief', 'Chief', agent, { role: 'chief', managerBotId: null }), ...people]
}

const ID_OF: Record<StandingPost, string> = { chief: 'chief', lead: 'lead-sales', member: 'sales-1' }
const SOUL = '# Role\n\nDeliver accurate and concise work.'

/** Runs `read` as in a company whose tool entrance is on or off; puts everything back afterwards. */
async function withEntrance<T>(isOn: boolean, read: () => Promise<T>): Promise<T> {
  const before = localBotHomeFilesystem.readText
  resetToolEntranceEnabledCache(isOn)
  localBotHomeFilesystem.readText = async (target: string) =>
    target.endsWith('defaults.json') ? JSON.stringify({ toolEntranceEnabled: isOn }) : before.call(localBotHomeFilesystem, target)
  try {
    return await read()
  } finally {
    localBotHomeFilesystem.readText = before
    resetToolEntranceEnabledCache(false)
  }
}

function toolListOf(self: Bot, agent: BotAgent, post: StandingPost, hasChatApp: boolean) {
  const isDirect = agent === 'pelago-direct'
  const collab = selectDirectCollabToolsForSession({
    bot: self,
    isBotHomeSession: true,
    hasBoundPersona: false,
    actsForOwner: true,
    hasCollabServices: true,
    policy: 'balanced',
    readOnlyMode: null,
    interactionMode: 'default',
    hasChatApp,
    hasSubordinates: post !== 'member',
    isAutomationRunSession: false
  })
  const mine = toolsForDirectMode(null, 'default', [], collab, true, true, true)
  if (isDirect) {
    const controller = createCompactToolController(mine)
    return { tools: controller.getActiveTools(), deferred: controller.getInitialDeferredCategories(), mine }
  }
  const moved = mine.filter(({ name }) => isToolEntranceTool(name)).map(entranceTool)
  return {
    tools: [...coreEntranceTools(moved).map(shortInList), FIND_TOOLS_DEFINITION, USE_TOOL_DEFINITION],
    deferred: [],
    mine: moved
  }
}

export async function standingTextOf(
  agent: BotAgent,
  post: StandingPost,
  options: { entrance?: boolean; services?: BotPromptCapabilities; files?: Record<string, string> } = {}
): Promise<{ text: string; tools: string; mine: string[] }> {
  const { entrance = true, services = USUAL_SERVICES, files = {} } = options
  const allBots = company(agent)
  const self = allBots.find(({ id }) => id === ID_OF[post])!
  return withEntrance(entrance, async () => {
    const preamble = buildBotPreamble({
      name: self.name,
      agent,
      soul: SOUL,
      memory: '- 2026-12-30 Keep updates factual.',
      cloudCompat: false,
      orgTier: post,
      capabilities: services
    })
    const roster = await buildPelagoOrgRosterSection({
      selfBotId: self.id,
      sessionAgent: agent,
      allBots,
      departments: STANDING_DEPARTMENTS,
      policy: 'balanced',
      locale: 'en',
      fs: {
        readText: async (path) =>
          Object.entries(files).find(([end]) => path.replaceAll('\\', '/').endsWith(end))?.[1] ?? null
      },
      botsRoot: '/bots'
    })
    const isDirect = agent === 'pelago-direct'
    const withRoster = `${preamble}\n\n${roster}`
    const withShared = appendSharedDeliverablesSection(
      isDirect && post !== 'member' ? appendSubordinateWorkFoldersSection(withRoster, ['/bots/x']) : withRoster,
      [
        { label: 'Company', rootPath: '/bots/_shared/deliverables', writable: true },
        ...(post === 'chief'
          ? []
          : [
              {
                label: 'Sales',
                rootPath: '/bots/_departments/sales/deliverables',
                writable: true
              }
            ])
      ]
    )
    const standing = [withShared, await toolEntranceSection(agent)].filter(Boolean).join('\n\n')
    const { tools, deferred, mine } = toolListOf(self, agent, post, services.chatAppConnected !== false)
    const text = isDirect
      ? buildDirectTurnSystemPrompts({
          hasExposedMcp: false,
          hasWebAccess: true,
          hasControlledBrowser: true,
          hasVaultProxy: true,
          hasSavedServices: services.hasSavedServices,
          hasA2aCollab: true,
          hasA2aPeers: services.hasA2aPeers,
          liveStandingInstructions: standing,
          compactMode: true,
          preferHashlineEditing: true,
          deferredToolCategories: deferred,
          now: new Date(2026, 11, 31, 10, 0, 0)
        }).join('\n\n')
      : standing
    return { text, tools: JSON.stringify(tools, null, 1), mine: mine.map(({ name }) => name) }
  })
}
