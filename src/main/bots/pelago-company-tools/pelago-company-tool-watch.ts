// Antigravity and Codex reach a tool server without a saved key by themselves. Pelago hears that a call failed, not
// why, and not that a server did not start. Then it asks the server itself, so its state in the owner's table is true.
import { mcpHostListFolder } from '../../mcp-servers/mcp-host-list-folder'
import { isGivenOut } from '../../mcp-servers/mcp-slow-starters'
import { toolCallerName } from '../../mcp-servers/tool-caller-scope'
import { getHostPelagoCredentialVaultStore } from '../pelago-vault/pelago-credential-vault-store'
import type { CompanyToolContext } from './pelago-company-tool-context'
import { companyToolStates, type CompanyToolResult } from './pelago-company-tool-state'
import { tryCompanyTool } from './pelago-company-tool-try'
import { idOfToolServer, isRelayed, listedToolServers, noteServerAnswer } from './pelago-company-tool-use'
import { titleOfToolEntry } from './pelago-company-tool-title'
import { tellChatAboutTool } from './pelago-tool-chat-notice'

/** A failing call is often tried again at once; the server is asked once for all of them. */
const ASK_AGAIN_MS = 60_000
/** For a chat that opens while nothing speaks against the server. */
const STILL_GOOD_MS = 5 * 60_000
/** After the agent has started its own: two starts of `npx` at once can break the package they fetch. */
const AFTER_OPENING_MS = 20_000

type Ports = {
  listFolder: () => string
  tryServer: (id: string, listFolder: string, use?: CompanyToolResult['use']) => Promise<unknown>
  tellChat?: typeof tellChatAboutTool
}

const PORTS: Ports = {
  listFolder: mcpHostListFolder,
  tryServer: (id, listFolder, use) => {
    const context: CompanyToolContext = {
      store: getHostPelagoCredentialVaultStore(),
      listFolder,
      locale: 'en',
      changed: () => {}
    }
    return tryCompanyTool({ id, kind: 'tool_server', ...(use ? { use } : {}) }, context)
  }
}

const askedAt = new Map<string, number>()

async function ask(id: string, listFolder: string, ports: Ports, use?: CompanyToolResult['use']): Promise<void> {
  const now = Date.now()
  if (now - (askedAt.get(id) ?? 0) < ASK_AGAIN_MS) {
    return
  }
  askedAt.set(id, now)
  await ports.tryServer(id, listFolder, use)
}

const ownWay = async (listFolder: string, isNamed: (name: string) => boolean): Promise<string[]> =>
  (await listedToolServers(listFolder).catch(() => []))
    .filter((entry) => isNamed(entry.server.name) && !isRelayed(entry) && !isGivenOut(idOfToolServer(entry)))
    .flatMap((entry) => idOfToolServer(entry) ?? [])

/** The employee called a tool of a server that turns out not to be there: its chat is told why, once. */
async function tellWhyItFailed(
  { botId, sessionId, server }: { botId: string; sessionId: string; server: string },
  listFolder: string,
  tellChat = tellChatAboutTool
): Promise<void> {
  const entry = (await listedToolServers(listFolder).catch(() => [])).find((known) => known.server.name === server)
  const serverId = idOfToolServer(entry)
  if (!entry || !serverId) {
    return
  }
  const [reach] = await companyToolStates().reachOf([{ kind: 'tool_server', id: serverId }])
  if (reach?.state === 'fails') {
    const { okAt, isLeftAlone: _left, ...known } = reach
    await tellChat({ botId, sessionId }, { name: server, title: titleOfToolEntry(entry), serverId, reach: known, okAt })
  }
}

/** A call another engine made to a server of this computer's list. */
export async function noteEngineToolCall(
  call: { botId: string; sessionId?: string; server: string; failed: boolean },
  ports: Ports = PORTS
): Promise<void> {
  const listFolder = ports.listFolder()
  const { sessionId } = call
  await noteOwnWayCall(call, listFolder, ports)
  if (call.failed && sessionId) {
    await tellWhyItFailed({ ...call, sessionId }, listFolder, ports.tellChat)
  }
}

/** For one the engine runs or reaches by itself; the relay sees every call to the others. */
async function noteOwnWayCall(
  call: { botId: string; server: string; failed: boolean },
  listFolder: string,
  ports: Ports
): Promise<void> {
  const [id] = await ownWay(listFolder, (name) => name === call.server)
  if (!id) {
    return
  }
  if (!call.failed) {
    noteServerAnswer(id, { usedBy: call.botId })
    return
  }
  const name = toolCallerName(call.botId)
  await ask(id, listFolder, ports, name ? { botId: call.botId, name } : undefined).catch((error: unknown) =>
    console.warn('[company-tools] could not look at a tool server after a failed call', error)
  )
}

/** Asks those of `names` nobody has heard of for a while, or that failed last. One after the other. */
export async function lookAtToolServers(names: readonly string[], ports: Ports = PORTS): Promise<void> {
  const listFolder = ports.listFolder()
  const ids = await ownWay(listFolder, (name) => names.includes(name))
  const known = await companyToolStates().statusOf(ids.map((id) => ({ kind: 'tool_server', id })))
  for (const [index, id] of ids.entries()) {
    const { state, checkedAt } = known[index]!
    if (state !== 'works' || Date.now() - (checkedAt ?? 0) > STILL_GOOD_MS) {
      await ask(id, listFolder, ports).catch((error: unknown) =>
        console.warn('[company-tools] could not look at a tool server', error)
      )
    }
  }
}

/** An engine says that a server did not start for it. */
export async function noteServerNotStarted(server: string, ports: Ports = PORTS): Promise<void> {
  const listFolder = ports.listFolder()
  for (const id of await ownWay(listFolder, (name) => name === server)) {
    const tool = { kind: 'tool_server' as const, id }
    // The engine gave up waiting; the chat that runs now does its work without this tool.
    companyToolStates().setStarting(tool, true)
    await ask(id, listFolder, ports).catch((error: unknown) =>
      console.warn('[company-tools] could not look at a tool server that did not start', error)
    )
    companyToolStates().setStarting(tool, false)
  }
}

/** Tries a server nobody waits for, such as one whose package is fetched first. Answers whether it is there now.
 *  `isAskedFor`: somebody wants it tried now, as after opening its program, however short ago it failed. */
export async function tryInBackground(
  id: string,
  listFolder: string,
  ports: Ports = PORTS,
  isAskedFor = false
): Promise<boolean> {
  const tool = { kind: 'tool_server' as const, id }
  if (isAskedFor) {
    askedAt.delete(id)
  }
  if (Date.now() - (askedAt.get(id) ?? 0) < ASK_AGAIN_MS) {
    return false
  }
  companyToolStates().setStarting(tool, true)
  try {
    await ask(id, listFolder, ports)
  } finally {
    companyToolStates().setStarting(tool, false)
  }
  return (await companyToolStates().reachOf([tool]))[0]?.state === 'works'
}

/** A chat on another engine opens with these servers. */
export function toolServersOpened(names: readonly string[]): void {
  if (names.length > 0) {
    setTimeout(() => void lookAtToolServers(names), AFTER_OPENING_MS).unref()
  }
}

export function forgetToolServerLooksForTests(): void {
  askedAt.clear()
}
