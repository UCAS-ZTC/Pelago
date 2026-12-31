// Antigravity and Codex start an employee's tool servers with the chat and keep what they got: one that is slow holds
// the first turn up or is lost for the whole chat. So a server that is not known to start is left out of the launch,
// started here once, and handed over with the chat's next turn when it is there. The result is that of Pelago Direct:
// the turn begins, the tool joins.
import { isPackageRunnerServer } from '../../shared/mcp-servers/mcp-package-runner'
import { advanceBotToolsEpoch } from '../bots/bot-tools-revision'
import { companyToolStates, type CompanyToolReach } from '../bots/pelago-company-tools/pelago-company-tool-state'
import {
  mcpServerEntriesForLaunch,
  mcpServersWithDigestsForLaunch,
  type McpHostListRead,
  type McpLaunchEntry,
  type McpLaunchWorkspace
} from './mcp-host-list-launch'

type Launch = Awaited<ReturnType<typeof mcpServersWithDigestsForLaunch>>
/** As the turn of Pelago Direct waits for its servers. */
const WAIT_MS = 3_000
/** One nobody tried yet most likely works, and a run that ends with this turn has no next one to get it with. */
const FIRST_TRY_WAIT_MS = 20_000

export type ReadyServersPorts = {
  /** Starts it once in the background; answers whether it is there now. */
  start?: (id: string, listFolder: string) => Promise<boolean>
  waitMs?: number
  /** Servers a running chat has already; given when its next turn compares, which waits for nothing. */
  had?: readonly string[] | undefined
}

/** A package that was never fetched, or a server nobody could reach for a week. */
const isHeldBack = ({ server }: McpLaunchEntry, reach: CompanyToolReach): boolean =>
  reach.resting === true || (isPackageRunnerServer(server) && reach.state !== 'works')

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms).unref?.())

const startInBackground = async (id: string, listFolder: string): Promise<boolean> => {
  // Loaded when used: trying a server reaches back into the modules that launch it.
  const { tryInBackground } = await import('../bots/pelago-company-tools/pelago-company-tool-watch')
  return tryInBackground(id, listFolder)
}

const reachOf = async (entries: readonly McpLaunchEntry[]): Promise<CompanyToolReach[]> =>
  companyToolStates().reachOf(entries.map(({ id }) => ({ kind: 'tool_server', id: id ?? '' })))

/** `mcpServersWithDigestsForLaunch` for an employee's chat, without the servers that would hold its turn up. */
export async function readyMcpServersForLaunch(
  agent: string,
  workspace: McpLaunchWorkspace,
  folder: string,
  read: McpHostListRead | undefined,
  excludeIds: readonly string[] | undefined,
  { start = startInBackground, had, waitMs }: ReadyServersPorts = {}
): Promise<Launch> {
  const launch = await mcpServersWithDigestsForLaunch(agent, workspace, folder, read, excludeIds)
  if (workspace === 'any' || !('botId' in workspace) || launch.servers.length === 0) {
    return launch
  }
  const { entries } = await mcpServerEntriesForLaunch(agent, workspace, folder, read, excludeIds)
  const known = entries.filter(({ id }) => id !== null)
  const before = await reachOf(known)
  const held = known.filter(
    (entry, index) => !had?.includes(entry.server.name) && isHeldBack(entry, before[index]!)
  )
  if (held.length === 0) {
    return launch
  }
  const starts = held.flatMap(({ id }) => {
    const reach = before[known.findIndex((entry) => entry.id === id)]!
    return reach.isLeftAlone || reach.state === 'starting' ? [] : [start(id!, folder)]
  })
  const late = Promise.all(starts).then((there) => {
    if (there.some(Boolean)) {
      // The chat's next turn compares its servers with the list and takes the new one in.
      advanceBotToolsEpoch(folder)
    }
  })
  late.catch((error: unknown) => console.warn('[mcp-servers] a tool server could not be started ahead', error))
  const isFirstTry = held.some(({ id }) => before[known.findIndex((entry) => entry.id === id)]!.state === 'not_tried')
  const longest = waitMs ?? (had ? 0 : isFirstTry ? FIRST_TRY_WAIT_MS : WAIT_MS)
  await Promise.race([late.catch(() => undefined), pause(starts.length > 0 ? longest : 0)])
  const after = await reachOf(held)
  const absent = new Set(held.flatMap(({ server }, index) => (after[index]!.state === 'works' ? [] : [server.name])))
  return {
    servers: launch.servers.filter(({ name }) => !absent.has(name)),
    sharedProcesses: new Map([...launch.sharedProcesses].filter(([name]) => !absent.has(name))),
    digests: Object.fromEntries(Object.entries(launch.digests).filter(([name]) => !absent.has(name)))
  }
}
