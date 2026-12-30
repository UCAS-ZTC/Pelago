// Antigravity and Codex reach a tool server without a saved key by themselves. Pelago hears that a call failed, not
// why, and not that a server did not start. Then it asks the server itself, so its state in the owner's table is true.
import { mcpHostListFolder } from '../../mcp-servers/mcp-host-list-folder'
import { toolCallerName } from '../../mcp-servers/tool-caller-scope'
import { getHostPelagoCredentialVaultStore } from '../pelago-vault/pelago-credential-vault-store'
import type { CompanyToolContext } from './pelago-company-tool-context'
import { companyToolStates, type CompanyToolResult } from './pelago-company-tool-state'
import { tryCompanyTool } from './pelago-company-tool-try'
import { idOfToolServer, isRelayed, listedToolServers, noteServerAnswer } from './pelago-company-tool-use'

/** A failing call is often tried again at once; the server is asked once for all of them. */
const ASK_AGAIN_MS = 60_000
/** For a chat that opens while nothing speaks against the server. */
const STILL_GOOD_MS = 5 * 60_000
/** After the agent has started its own: two starts of `npx` at once can break the package they fetch. */
const AFTER_OPENING_MS = 20_000

type Ports = {
  listFolder: () => string
  tryServer: (id: string, listFolder: string, use?: CompanyToolResult['use']) => Promise<unknown>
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
    .filter((entry) => isNamed(entry.server.name) && !isRelayed(entry))
    .flatMap((entry) => idOfToolServer(entry) ?? [])

/** A call another engine made to a server it runs or reaches by itself. */
export async function noteEngineToolCall(
  call: { botId: string; server: string; failed: boolean },
  ports: Ports = PORTS
): Promise<void> {
  const listFolder = ports.listFolder()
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
    await ask(id, listFolder, ports).catch((error: unknown) =>
      console.warn('[company-tools] could not look at a tool server that did not start', error)
    )
  }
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
