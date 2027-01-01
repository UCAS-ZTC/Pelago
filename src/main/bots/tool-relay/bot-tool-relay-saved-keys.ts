// Saved keys on their way to a tool server of the owner's list, for the agents that reach it through the relay. The
// list names a key only as `${vault:<id>}`; the relay puts it in, for an employee who may use it.
import { createHash } from 'node:crypto'
import { parseVaultRefTokens } from '../../../shared/ztc-bots/pelago-credential-vault-proxy'
import {
  noteServerError,
  noteSignInNeeded,
  watchRelayed as watchUpstream
} from '../pelago-company-tools/pelago-company-tool-use'
import { hasToolServerVaultRefs, toolServerTexts } from '../../../shared/ztc-bots/pelago-tool-server-refs'
import {
  sharedMcpProcessServer,
  type McpCommandServer
} from '../../mcp-servers/mcp-shared-process-servers'
import { isHostToolFor } from '../../mcp-servers/mcp-host-list-audience'
import { toolCallerScope } from '../../mcp-servers/tool-caller-scope'
import { resolveDirectMcpVaultBindings } from '../../pelago-direct/pelago-direct-mcp-vault'
import { botToolEntries, readBotToolsSnapshot } from '../bot-tools-file'
import {
  getHostPelagoCredentialVaultStore,
  getPelagoVaultRevision,
  type VaultProxyCallerScope
} from '../pelago-vault/pelago-credential-vault-store'
import type { BotToolCredentialAnswer } from '../tool-oauth/bot-tool-credential-source'
import { MCP_HOST_LIST_RELAY_OWNER, type RelayFolders } from './bot-tool-relay-grants'
import { RelayRefusal } from './bot-tool-relay-requests'

const OWNER: VaultProxyCallerScope = { botId: null, departmentIds: [], isLocalDesktopOwner: true }

const scopeOf = async (relayOwner: string): Promise<VaultProxyCallerScope> =>
  relayOwner === MCP_HOST_LIST_RELAY_OWNER ? OWNER : toolCallerScope(relayOwner)

const refused = (error: unknown): RelayRefusal =>
  new RelayRefusal(403, error instanceof Error ? error.message : 'This tool\u2019s saved key cannot be used.')

async function assertHostEntryAllowedForRelayOwner(
  relayOwner: string,
  extras: Readonly<Record<string, unknown>> | undefined
): Promise<void> {
  if (relayOwner === MCP_HOST_LIST_RELAY_OWNER || !extras) {
    return
  }
  if (!(await isHostToolFor(extras, relayOwner))) {
    throw new RelayRefusal(403, 'This employee is not authorized to use this tool.')
  }
}

type Target = {
  owner: string
  scope: keyof RelayFolders
  folder: string
  credentialId: string
}

/** The real address and headers, with the saved keys they name. */
export async function withSavedKeys(
  answer: BotToolCredentialAnswer,
  { owner, scope, folder, credentialId }: Target
): Promise<BotToolCredentialAnswer> {
  if (answer.kind !== 'ready') {
    if (answer.kind === 'sign-in-needed' && scope === 'host') {
      void noteSignInNeeded(folder, credentialId)
    }
    return answer
  }
  const texts = { name: 'tool', url: answer.url, headers: answer.headers }
  const needsEntry =
    hasToolServerVaultRefs(texts) || (scope === 'host' && owner !== MCP_HOST_LIST_RELAY_OWNER)
  const entry = needsEntry
    ? botToolEntries(await readBotToolsSnapshot(folder)).find(
        ({ server }) => 'url' in server && server.credential === credentialId
      )
    : undefined
  if (scope === 'host') {
    await assertHostEntryAllowedForRelayOwner(owner, entry?.extras)
  }
  if (!hasToolServerVaultRefs(texts)) {
    return answer
  }
  try {
    const { httpUrl, httpHeaders } = await resolveDirectMcpVaultBindings({
      server: { ...texts, name: entry?.server.name ?? texts.name },
      serverId: typeof entry?.extras.id === 'string' ? entry.extras.id : null,
      scope,
      hostFolder: folder,
      callerScope: await scopeOf(owner)
    })
    return { ...answer, url: httpUrl ?? answer.url, headers: httpHeaders ?? answer.headers }
  } catch (error) {
    noteServerError(typeof entry?.extras.id === 'string' ? entry.extras.id : null, { ...texts }, error, '')
    throw refused(error)
  }
}

type Ready = Extract<BotToolCredentialAnswer, { kind: 'ready' }>

/** Sends the call, and notes what the answer says about the server. */
export function watchRelayed(
  call: Omit<Parameters<typeof watchUpstream>[0], 'isRenewable'>,
  answer: Ready,
  send: (answer: Ready) => Promise<Response>
): Promise<Response> {
  return watchUpstream({ ...call, isRenewable: answer.bearer !== undefined }, () => send(answer))
}

/** A server Pelago runs once for all: whoever asks must be allowed every key it was started with. */
export async function assertMayUseSavedKeys(
  relayOwner: string,
  folder: string,
  serverId: string
): Promise<void> {
  if (relayOwner !== MCP_HOST_LIST_RELAY_OWNER) {
    const entry = botToolEntries(await readBotToolsSnapshot(folder)).find(
      ({ extras }) => extras.id === serverId
    )
    await assertHostEntryAllowedForRelayOwner(relayOwner, entry?.extras)
  }
  const server = await sharedMcpProcessServer(serverId, folder)
  if (!server || !hasToolServerVaultRefs(server)) {
    return
  }
  const scope = await scopeOf(relayOwner)
  const store = getHostPelagoCredentialVaultStore()
  for (const { entryRef, slot } of toolServerTexts(server).flatMap(parseVaultRefTokens)) {
    const found = await store.resolveAuthorizedSecretForProxy({
      entryRef,
      slot,
      scope,
      requireProxyEnabled: true,
      toolServerId: serverId
    })
    if (!found.ok) {
      throw refused(new Error(found.reason))
    }
  }
}

/** The command as it is started, with its saved keys. */
export async function commandWithSavedKeys(
  server: McpCommandServer,
  serverId: string
): Promise<McpCommandServer> {
  if (!hasToolServerVaultRefs(server)) {
    return server
  }
  const { stdioArgs, stdioEnv } = await resolveDirectMcpVaultBindings({
    server,
    serverId,
    scope: 'host',
    hostFolder: '',
    callerScope: OWNER
  })
  return { ...server, args: stdioArgs ?? server.args, env: stdioEnv ?? server.env }
}

const stamps = new Map<string, { revision: number; stamp: string }>()

/** Changes when a saved key of the server does, so a running one starts again with the new key. */
export async function savedKeysStamp(server: McpCommandServer, serverId: string): Promise<string> {
  if (!hasToolServerVaultRefs(server)) {
    return ''
  }
  const revision = getPelagoVaultRevision()
  const known = stamps.get(serverId)
  if (known?.revision === revision) {
    return known.stamp
  }
  const { entries } = await getHostPelagoCredentialVaultStore().listEntries()
  const refs = new Set(toolServerTexts(server).flatMap(parseVaultRefTokens).map(({ entryRef }) => entryRef))
  const used = entries.filter(({ id, alias }) => refs.has(id) || (alias ? refs.has(alias) : false))
  const stamp = createHash('sha256')
    .update(JSON.stringify(used.map(({ id, updatedAt }) => [id, updatedAt])))
    .digest('hex')
  stamps.set(serverId, { revision, stamp })
  return stamp
}
