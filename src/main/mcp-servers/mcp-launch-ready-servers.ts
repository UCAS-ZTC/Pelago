// Antigravity and Codex start an employee's tool servers with the chat and keep what they got: one that is slow holds
// the first turn up or is lost for the whole chat. So a server that is not known to start is left out of the launch,
// started here once, and handed over with the chat's next turn when it is there. The result is that of Pelago Direct:
// the turn begins, the tool joins. A program that takes long at every start is not left to the engine at all.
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
import { giveOutSlowStarter, slowStarterIds, startSlowStarter } from './mcp-slow-starters'
import { sharedMcpProcesses } from './shared-process/shared-mcp-processes'

type KnownEntry = McpLaunchEntry & { id: string }
/** What is known of an entry before it is handed to an engine. */
type Known = { entry: KnownEntry; reach: CompanyToolReach; startMs: number | null; isSlow: boolean }
type Launch = Awaited<ReturnType<typeof mcpServersWithDigestsForLaunch>>
/** As the turn of Pelago Direct waits for its servers. */
const WAIT_MS = 3_000
/** One nobody tried yet most likely works, and a run that ends with this turn has no next one to get it with. */
const FIRST_TRY_WAIT_MS = 20_000

export type ReadyServersPorts = {
  /** Starts it once in the background; answers whether it is there now. */
  start?: (entry: KnownEntry, listFolder: string) => Promise<boolean>
  waitMs?: number
  /** Servers a running chat has already; given when its next turn compares, which waits for nothing. */
  had?: readonly string[] | undefined
}

/** A server nobody could reach for a week, a package that was never fetched, or a program that takes long to start or
 *  whose start nobody has timed. One that fails at once holds nobody up and is left to the engine. */
function isHeldBack({ entry: { id, server }, reach, startMs, isSlow }: Known, folder: string): boolean {
  if (reach.resting || 'url' in server) {
    return reach.resting === true
  }
  return isPackageRunnerServer(server)
    ? reach.state !== 'works'
    : (isSlow || startMs === null) && !sharedMcpProcesses.isReady(folder, id)
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms).unref?.())

const startInBackground = async (entry: KnownEntry, listFolder: string): Promise<boolean> => {
  const { id, server } = entry
  const isSlow = async (): Promise<boolean> => (await slowStarterIds([entry])).has(id)
  if (await isSlow()) {
    return startSlowStarter(id, server, listFolder)
  }
  // Loaded when used: trying a server reaches back into the modules that launch it.
  const { tryInBackground } = await import('../bots/pelago-company-tools/pelago-company-tool-watch')
  const isThere = await tryInBackground(id, listFolder)
  return isThere && (await isSlow()) ? startSlowStarter(id, server, listFolder) : isThere
}

async function known(entries: readonly KnownEntry[]): Promise<Known[]> {
  const tools = entries.map(({ id }) => ({ kind: 'tool_server' as const, id }))
  const [reach, times, slow] = await Promise.all([
    companyToolStates().reachOf(tools),
    companyToolStates().startTimesOf(tools),
    slowStarterIds(entries)
  ])
  return entries.map((entry, index) => ({
    entry,
    reach: reach[index]!,
    startMs: times[index]!,
    isSlow: slow.has(entry.id)
  }))
}

/** `launch` without `absent`; those that start slowly are reached at Pelago's own process. */
function handedOver(launch: Launch, all: readonly Known[], absent: ReadonlySet<string>): Launch {
  const slow = all.flatMap(({ entry: { id, server }, isSlow }) =>
    isSlow && !absent.has(server.name) ? [[server.name, id] as const] : []
  )
  slow.forEach(([, id]) => giveOutSlowStarter(id))
  return {
    servers: launch.servers.filter(({ name }) => !absent.has(name)),
    sharedProcesses: new Map([...[...launch.sharedProcesses].filter(([name]) => !absent.has(name)), ...slow]),
    digests: Object.fromEntries(Object.entries(launch.digests).filter(([name]) => !absent.has(name)))
  }
}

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
  const listed = entries.filter((entry): entry is KnownEntry => entry.id !== null)
  const before = await known(listed)
  const held = before.filter((one) => !had?.includes(one.entry.server.name) && isHeldBack(one, folder))
  if (held.length === 0) {
    return handedOver(launch, before, new Set())
  }
  const starts = held.flatMap(({ entry, reach, isSlow }) =>
    reach.isLeftAlone || (reach.state === 'starting' && !isSlow) ? [] : [start(entry, folder)]
  )
  const late = Promise.all(starts).then((there) => {
    if (there.some(Boolean)) {
      // The chat's next turn compares its servers with the list and takes the new one in.
      advanceBotToolsEpoch(folder)
    }
  })
  late.catch((error: unknown) => console.warn('[mcp-servers] a tool server could not be started ahead', error))
  const isFirstTry = held.some(
    ({ reach, startMs }) => startMs === null && (reach.state === 'not_tried' || reach.state === 'works')
  )
  const longest = waitMs ?? (had ? 0 : isFirstTry ? FIRST_TRY_WAIT_MS : WAIT_MS)
  await Promise.race([late.catch(() => undefined), pause(starts.length > 0 ? longest : 0)])
  const waited = new Set(held.map(({ entry }) => entry.server.name))
  const after = await known(listed)
  const absent = after.filter((one) => waited.has(one.entry.server.name) && isHeldBack(one, folder))
  return handedOver(launch, after, new Set(absent.map(({ entry }) => entry.server.name)))
}
