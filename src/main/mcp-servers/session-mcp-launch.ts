// Which MCP servers a new chat session gets from Orca, decided on the host that runs it: a bot's own
// tools in its home folder, and the host's list for every session (a bot only when it opts in),
// filtered by the session's agent and workspace.
import { mcpServerWorkspaceKeyOf } from '../../shared/mcp-servers/mcp-servers'
import type { Bot } from '../../shared/bot-types'
import { currentBotToolsRevision, readBotLaunchServers } from '../bots/bot-tools-file'
import {
  advanceBotToolsEpoch,
  botToolsEpoch,
  type BotLaunchedTools
} from '../bots/bot-tools-revision'
import { onMcpHostListSignInChanged } from './mcp-host-list-sign-in'
import { botToolRelay, type BotToolRelay } from '../bots/tool-relay/bot-tool-relay'
import {
  mcpHostListAtEpoch,
  type McpHostListRead,
  type McpLaunchWorkspace
} from './mcp-host-list-launch'
import { mcpHostListFolder } from './mcp-host-list-folder'
import { readyMcpServersForLaunch } from './mcp-launch-ready-servers'
import { botHostMcpAccess, excludeKeyOf, syncHostLaunchBaseline } from './bot-host-mcp-access'
import { ztcBotHostMcpEnabled } from '../../shared/ztc-bot-host-mcp-default'
import { SessionMcpTools, type SessionHostMcpServers } from './session-mcp-tools'

// An Orca sign-in to a host-list server is a list change its chats compare: only one whose server
// it is restarts (its digest names the grant, never a token refresh or a lost sign-in).
onMcpHostListSignInChanged(() => advanceBotToolsEpoch(mcpHostListFolder()))

/** `sessionId`: a chat's, whose agent may keep its tools across a restart (absent: a check's). */
type LaunchRecord = {
  sessionId?: string
  provider: string
  location: { workspaceId: string }
  personaBotId?: string | null
}

/** What a launch read of the host list: the server set this session resolved, and how to read it again. */
export type HostLaunchedTools = {
  folder: string
  agent: string
  workspace: McpLaunchWorkspace
  /** Host server ids/names muted for this bot when launched. */
  excludeIds?: readonly string[]
  /** Each resolved server's digest, by name (`mcpServersForLaunch`). */
  digests: Readonly<Record<string, string>>
  /** The list's epoch read before it: Orca's own writes and sign-ins since then advance it. */
  epoch: number
}

/** What a session launched with: its bot's own tools, and the host list's servers it got. */
export type SessionLaunchedTools = { bot: BotLaunchedTools | null; host: HostLaunchedTools | null }

type HostRead = { host: SessionHostMcpServers; launched: HostLaunchedTools }

/** The host list's servers for this launch, maybe none; undefined when the list can't be read. */
async function hostServersFor(
  agent: string,
  workspace: McpLaunchWorkspace,
  given: string | undefined,
  read?: (folder: string, epoch: number) => ReturnType<McpHostListRead>,
  excludeIds?: readonly string[],
  /** The servers the running session has; what they do now takes none of them away. */
  had?: readonly string[]
): Promise<HostRead | undefined> {
  try {
    const folder = given ?? mcpHostListFolder()
    // Read before the list: a write in between makes this launch look stale, never current.
    const epoch = botToolsEpoch(folder)
    const { servers, sharedProcesses, digests } = await readyMcpServersForLaunch(
      agent,
      workspace,
      folder,
      read ? (listFolder) => read(listFolder, epoch) : undefined,
      excludeIds,
      { had }
    )
    return {
      host: { folder, servers, sharedProcesses },
      launched: {
        folder,
        agent,
        workspace,
        ...(excludeIds?.length ? { excludeIds: [...excludeIds] } : {}),
        digests,
        epoch
      }
    }
  } catch (error) {
    // A broken list never stops a chat starting; its settings page shows the file's problem.
    console.warn(
      '[mcp-servers] the host list could not be read; this session starts without it',
      error
    )
    return undefined
  }
}

/**
 * The session's servers. `bot` is the bot whose home the session runs in, or null. `launched` is
 * what the session's next turns compare against to pick up a change to the servers it got; null
 * when the host list couldn't be read.
 */
export async function sessionMcpLaunchTools(
  bot: Pick<Bot, 'id' | 'hostMcpServers' | 'disabledHostMcpIds'> | null,
  record: LaunchRecord,
  launchDirectory: string,
  deps: {
    relay?: Pick<BotToolRelay, 'grant'> & Partial<Pick<BotToolRelay, 'hostRevocationGeneration'>>
    hostFolder?: string
    relays?: boolean
    /** The launch attempt the tools are for; its front pin is its own. */
    spawnToken?: string
    /** Live check for whether the bot is still opted in to host MCP right before granting. */
    isHostMcpEnabled?: () => boolean
    /** Live check for per-bot muted host MCP server IDs right before granting. */
    getDisabledHostMcpIds?: () => readonly string[] | undefined
    /** The path of the chat's own tool entrance; null where the employee keeps to the commands. */
    entrancePath?: (chat: { sessionId: string; botId: string; engine: string }) => Promise<string | null>
  } = {}
): Promise<{ tools: SessionMcpTools; launched: SessionLaunchedTools | null }> {
  const relay = deps.relay ?? botToolRelay
  // Only an agent the terminal daemon runs may outlive the app, so only its tools reach a front.
  const keep =
    deps.relays && record.sessionId
      ? {
          keepFor: {
            chatKey: record.sessionId,
            cwd: launchDirectory,
            ...(deps.spawnToken ? { spawnToken: deps.spawnToken } : {})
          }
        }
      : {}
  if (bot) {
    const hostGen = relay.hostRevocationGeneration?.(bot.id)
    const own = await readBotLaunchServers(launchDirectory)
    // ZTC: bots inherit all enabled host MCP servers across workspaces, minus per-bot exclusions.
    const hostMcpEnabled = ztcBotHostMcpEnabled(bot.hostMcpServers)
    let read = hostMcpEnabled
      ? await hostServersFor(
          record.provider,
          { botId: bot.id },
          deps.hostFolder,
          undefined,
          bot.disabledHostMcpIds
        )
      : undefined
    const entrancePath = record.sessionId
      ? await deps
          .entrancePath?.({ sessionId: record.sessionId, botId: bot.id, engine: record.provider })
          .catch((error: unknown) => {
            console.warn('[tool-entrance] this chat starts without it', error)
            return null
          })
      : null
    // Re-check opt-in, exclusions, and revocation right before granting (after async entrancePath)
    // so a concurrent mute/disable cannot slip through.
    const isStillEnabled = (): boolean =>
      hostMcpEnabled &&
      (deps.isHostMcpEnabled ? deps.isHostMcpEnabled() : true) &&
      (hostGen === undefined || relay.hostRevocationGeneration?.(bot.id) === hostGen)
    let stillEnabled = isStillEnabled()
    if (stillEnabled && deps.getDisabledHostMcpIds) {
      const liveExcludes = deps.getDisabledHostMcpIds()
      if (excludeKeyOf(liveExcludes) !== excludeKeyOf(bot.disabledHostMcpIds)) {
        read = await hostServersFor(
          record.provider,
          { botId: bot.id },
          deps.hostFolder,
          undefined,
          liveExcludes
        )
        stillEnabled = isStillEnabled()
      }
    }
    // A list it can't read keeps the token's reach, so the bot's running chats keep theirs.
    const host = stillEnabled ? (read?.host ?? botHostMcpAccess(true, deps.hostFolder)) : undefined
    const tools = await SessionMcpTools.for(
      relay,
      {
        bot: { botId: bot.id, folder: launchDirectory },
        agent: record.provider,
        ...(entrancePath ? { entrancePath } : {}),
        ...keep,
        ...(hostGen === undefined ? {} : { hostRevocationGeneration: hostGen })
      },
      { own: own.servers, ...(host ? { host } : {}) }
    )
    return {
      tools,
      launched: { bot: own.launched, host: stillEnabled ? (read?.launched ?? null) : null }
    }
  }
  const key = mcpServerWorkspaceKeyOf(record.location.workspaceId)
  const read = await hostServersFor(
    record.provider,
    { key, ...(record.personaBotId ? { personaBotId: record.personaBotId } : {}) },
    deps.hostFolder
  )
  if (!read) {
    return { tools: SessionMcpTools.none, launched: null }
  }
  // Recorded even with no server on, so turning one on reaches the session's next turn.
  const tools =
    read.host.servers.length > 0
      ? await SessionMcpTools.for(
          relay,
          {
            bot: null,
            agent: record.provider,
            ...keep
          },
          { host: read.host }
        )
      : SessionMcpTools.none
  return { tools, launched: { bot: null, host: read.launched } }
}

/**
 * No I/O: whether Orca itself wrote or signed in to the bot's tools or the host list since launch.
 * A host-list write may not touch this session's servers; `sessionLaunchToolsChanged` decides.
 */
export function sessionLaunchToolsOutdated(launched: SessionLaunchedTools): boolean {
  return (
    (launched.bot !== null && botToolsEpoch(launched.bot.folder) !== launched.bot.epoch) ||
    (launched.host !== null && botToolsEpoch(launched.host.folder) !== launched.host.epoch)
  )
}

/**
 * Whether the bot's tools changed (reread, so edits made outside Orca count too), or a host-list
 * server this session got, or would get now, did. `delivered` is what the session's agent took of
 * the list at launch: a server it left out (its own of the name won) or an agent that takes none
 * makes an edit not this session's. The list is Orca's own file, so it's reread only after Orca
 * wrote or signed in to it; an edit that isn't this session's moves the recorded epoch on instead.
 */
export async function sessionLaunchToolsChanged(
  launched: SessionLaunchedTools,
  delivered: ReadonlySet<string> | 'ignored' | undefined,
  currentExcludeIds?: readonly string[]
): Promise<boolean> {
  if (
    launched.bot &&
    (await currentBotToolsRevision(launched.bot.folder)) !== launched.bot.revision
  ) {
    return true
  }
  const host = launched.host
  if (!host) {
    return false
  }
  const epoch = botToolsEpoch(host.folder)
  const effectiveExcludes = currentExcludeIds !== undefined ? currentExcludeIds : host.excludeIds
  const excludesChanged =
    currentExcludeIds !== undefined &&
    excludeKeyOf(currentExcludeIds) !== excludeKeyOf(host.excludeIds)
  if ((epoch === host.epoch && !excludesChanged) || delivered === 'ignored') {
    syncHostLaunchBaseline(host, epoch, excludesChanged, effectiveExcludes)
    return false
  }
  const now = await hostServersFor(
    host.agent,
    host.workspace,
    host.folder,
    mcpHostListAtEpoch,
    effectiveExcludes, Object.keys(host.digests)
  )
  if (!now) {
    // The list can't be read now: the next turn compares again, so a change isn't lost.
    return false
  }
  // Not knowing what it got, count every server it launched with as its own.
  const got = delivered ?? new Set(Object.keys(host.digests))
  if (touchesSession(host.digests, now.launched.digests, got)) {
    return true
  }
  // Not this session's: nothing to act on.
  syncHostLaunchBaseline(host, epoch, excludesChanged, effectiveExcludes)
  return false
}

type HostChanges = ReadonlyMap<string, 'removed' | 'changed'>
const NO_CHANGES: HostChanges = new Map()
/** The last comparison per launch, by list epoch + bot exclusion key: a tray polls status while nothing moves it. */
const comparedAt = new WeakMap<HostLaunchedTools, { key: string; changes: Promise<HostChanges> }>()

/**
 * The host-list servers this running session got that Orca has since removed or changed, by name:
 * the session keeps the launch's copy until its next turn restarts it. Compares only after Orca
 * wrote or signed in to the list (or changed per-bot exclusions), once per epoch/exclusion snapshot,
 * and moves nothing on, so `sessionLaunchToolsChanged` still acts.
 */
export function sessionHostMcpChanges(
  launched: SessionLaunchedTools,
  delivered: ReadonlySet<string> | 'ignored' | undefined,
  currentExcludeIds?: readonly string[]
): Promise<HostChanges> {
  const host = launched.host
  if (!host || delivered === 'ignored') {
    return Promise.resolve(NO_CHANGES)
  }
  const epoch = botToolsEpoch(host.folder)
  const effectiveExcludes = currentExcludeIds !== undefined ? currentExcludeIds : host.excludeIds
  const nextExcludeKey = excludeKeyOf(effectiveExcludes)
  const excludesChanged =
    currentExcludeIds !== undefined && nextExcludeKey !== excludeKeyOf(host.excludeIds)
  if (epoch === host.epoch && !excludesChanged) {
    return Promise.resolve(NO_CHANGES)
  }
  const cacheKey = `${epoch}\0${nextExcludeKey}`
  const seen = comparedAt.get(host)
  if (seen?.key === cacheKey) {
    return seen.changes
  }
  // Not knowing what it got, count every server it launched with as its own.
  const got = delivered ?? new Set(Object.keys(host.digests))
  if (got.size === 0) {
    return Promise.resolve(NO_CHANGES)
  }
  const changes = compareHostServers(host, got, effectiveExcludes).then((compared) => {
    // A list that can't be read now is compared again on the next poll.
    if (compared === null) {
      comparedAt.delete(host)
    }
    return compared ?? NO_CHANGES
  })
  comparedAt.set(host, { key: cacheKey, changes })
  return changes
}

async function compareHostServers(
  host: HostLaunchedTools,
  got: ReadonlySet<string>,
  excludeIds: readonly string[] | undefined = host.excludeIds
): Promise<HostChanges | null> {
  const now = await hostServersFor(
    host.agent,
    host.workspace,
    host.folder,
    mcpHostListAtEpoch,
    excludeIds, Object.keys(host.digests)
  )
  if (!now) {
    return null
  }
  const after = now.launched.digests
  return new Map(
    Object.entries(host.digests).flatMap(([name, digest]) =>
      !got.has(name) || after[name] === digest
        ? []
        : [[name, Object.hasOwn(after, name) ? 'changed' : 'removed'] as const]
    )
  )
}

/** A new server whose name the agent's own config already has restarts once; reading the agent's
 *  config every turn to spare it would cost more. */
function touchesSession(
  before: Readonly<Record<string, string>>,
  after: Readonly<Record<string, string>>,
  delivered: ReadonlySet<string>
): boolean {
  const leftOut = (name: string) => Object.hasOwn(before, name) && !delivered.has(name)
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].some(
    (name) => !leftOut(name) && before[name] !== after[name]
  )
}
