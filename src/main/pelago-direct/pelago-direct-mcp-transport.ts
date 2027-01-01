// Relay, DNS-pinned HTTP, and sealed stdio transport factory + process-tree teardown for Pelago Direct MCP.
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { BlockList, isIP } from 'node:net'
import { homedir } from 'node:os'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { spawnProcess } from '@orca/process-host'
import {
  forceTerminateProcessTree,
  signalProcessTree
} from '@orca/process-host/process-tree-termination'
import type { BotToolServer } from '../../shared/bot-tools'
import {
  botToolRelay,
  MCP_HOST_LIST_RELAY_OWNER,
  relayToolUrl
} from '../bots/tool-relay/bot-tool-relay'
import { relayProcessUrl } from '../bots/tool-relay/bot-tool-relay-grants'
import { ToolReasonError } from '../bots/pelago-company-tools/pelago-tool-reason'
import { toolFolder } from '../mcp-servers/mcp-server-folder'
import { ChildStdioMcpTransport } from '../mcp-servers/shared-process/child-stdio-mcp-transport'
import {
  isAwsImdsIpv6,
  parseIpv6Bytes,
  stripBracketsAndZone
} from '../model-fabric/model-fabric-ip-parsing'
import {
  getPelagoVaultRevision,
  type PelagoCredentialVaultStore,
  type VaultProxyCallerScope
} from '../bots/pelago-vault/pelago-credential-vault-store'
import {
  buildSealedDirectMcpStdioEnv,
  createGuardedMcpHttpFetch,
  resolveDirectMcpStdioProgram
} from './pelago-direct-mcp-env-http'
import { createChildWords } from './pelago-direct-mcp-child-words'
import {
  resolveDirectMcpVaultBindings,
  type BoundMcpVaultEntry
} from './pelago-direct-mcp-vault'
import { collectInternalControlLoopbackPorts } from './pelago-direct-vault-precheck'
import { scrubVaultProxyText } from './pelago-direct-vault-scrubber'

export { buildSealedDirectMcpStdioEnv } from './pelago-direct-mcp-env-http'

const STOP_GRACE_MS = 1_500

const EXPLICIT_PRIVATE_LAN_V4 = new BlockList()
EXPLICIT_PRIVATE_LAN_V4.addSubnet('10.0.0.0', 8, 'ipv4') // ztc-privacy-allow
EXPLICIT_PRIVATE_LAN_V4.addSubnet('172.16.0.0', 12, 'ipv4') // ztc-privacy-allow
EXPLICIT_PRIVATE_LAN_V4.addSubnet('192.168.0.0', 16, 'ipv4') // ztc-privacy-allow
EXPLICIT_PRIVATE_LAN_V4.addSubnet('100.64.0.0', 10, 'ipv4')

const PRIVATE_MCP_HOST_SUFFIXES = ['.ts.net', '.local', '.lan', '.home.arpa'] as const

/**
 * Decides whether a direct HTTP MCP server should permit private LAN / Tailscale targets.
 * Cloud metadata endpoints (`169.254.169.254`, `100.100.100.200`, `fd00:ec2::254`) and public-domain
 * DNS rebinding remain unconditionally blocked by `assertUpstreamUrlAllowed`.
 */
export function shouldAllowPrivateMcpNetwork(
  url: URL,
  options?: { server?: BotToolServer; allowPrivateNetwork?: boolean }
): boolean {
  if (typeof options?.allowPrivateNetwork === 'boolean') {
    return options.allowPrivateNetwork
  }
  const serverOpt =
    options?.server && 'url' in options.server ? options.server.allowPrivateNetwork : undefined
  if (typeof serverOpt === 'boolean') {
    return serverOpt
  }
  const host = stripBracketsAndZone(url.hostname).toLowerCase()
  if (!host) {
    return false
  }
  const ipVer = isIP(host)
  if (ipVer === 4) {
    if (host === '100.100.100.200') {
      return false
    }
    return EXPLICIT_PRIVATE_LAN_V4.check(host, 'ipv4')
  }
  if (ipVer === 6) {
    const bytes = parseIpv6Bytes(host)
    if (!bytes || isAwsImdsIpv6(bytes)) {
      return false
    }
    return (bytes[0]! & 0xfe) === 0xfc
  }
  return PRIVATE_MCP_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length)
}

export type DirectMcpTransportContext = {
  server: BotToolServer
  serverId?: string | null
  hostFolder: string
  credentialScope?: 'host' | 'bot'
  allowHostRelay?: boolean
  allowPrivateNetwork?: boolean
  sharedProcessId?: string
  relayOwner?: string
  botFolder?: string
  hostRevocationGeneration?: number
  verifyBeforeGrant?: () => void
  vaultSecrets?: readonly string[]
  callerVaultScope?: VaultProxyCallerScope
  vaultStore?: PelagoCredentialVaultStore
  signal?: AbortSignal
  onProcessError?: (message: string) => void
  createTransport?: (server: BotToolServer) => Promise<Transport>
}

export type DirectMcpTransportResult = {
  transport: Transport
  child?: ChildProcessWithoutNullStreams
  /** What its error output says about its end, cleaned of keys. */
  childSaid?: () => string | null
  relayToken?: string
  boundVaultBindings: BoundMcpVaultEntry[]
  vaultRevision: number
  vaultScopeKey: string
  injectedVaultSecrets: string[]
  basicLogins: string[]
}

export async function terminateDirectMcpStdioChild(
  child: ChildProcessWithoutNullStreams
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    if (process.platform !== 'win32' && child.pid !== undefined) {
      await signalProcessTree(child, 'SIGTERM').catch(() => undefined)
    }
    return
  }
  if (child.pid === undefined) {
    return
  }
  await new Promise<void>((resolve) => {
    let settled = false
    const finish = (): void => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        child.off('close', finish)
        resolve()
      }
    }
    const timer = setTimeout(() => {
      void forceTerminateProcessTree(child)
        .catch(() => undefined)
        .finally(finish)
    }, STOP_GRACE_MS)
    timer.unref()
    child.once('close', finish)
    void signalProcessTree(child, 'SIGTERM').catch(() => undefined)
  })
}

export async function createDirectMcpTransport(
  ctx: DirectMcpTransportContext
): Promise<DirectMcpTransportResult> {
  if (ctx.signal?.aborted) {
    throw new Error('Aborted before connecting MCP transport.')
  }
  if (ctx.createTransport) {
    return {
      transport: await ctx.createTransport(ctx.server),
      boundVaultBindings: [],
      vaultRevision: getPelagoVaultRevision(),
      vaultScopeKey: '',
      injectedVaultSecrets: [],
      basicLogins: []
    }
  }
  const { server } = ctx
  const relayOwner = ctx.relayOwner ?? MCP_HOST_LIST_RELAY_OWNER
  const scope = ctx.credentialScope ?? 'host'
  const allowHostRelay = ctx.allowHostRelay ?? scope === 'host'
  if (scope === 'host' && !allowHostRelay) {
    throw new Error('Host MCP relay access is disabled for this bot.')
  }
  if (scope === 'bot' && !ctx.botFolder) {
    throw new Error('Bot MCP relay access requires a bot home folder.')
  }
  const vaultBindings = await resolveDirectMcpVaultBindings({
    server,
    serverId: ctx.serverId,
    scope,
    hostFolder: ctx.hostFolder,
    botFolder: ctx.botFolder,
    callerScope: ctx.callerVaultScope ?? { botId: null, departmentIds: [], isLocalDesktopOwner: false },
    vaultStore: ctx.vaultStore
  })
  const relayFolders = {
    ...(ctx.botFolder ? { bot: ctx.botFolder } : {}),
    ...(allowHostRelay ? { host: ctx.hostFolder } : {})
  }
  const grantOpts =
    allowHostRelay && ctx.hostRevocationGeneration !== undefined
      ? { hostRevocationGeneration: ctx.hostRevocationGeneration }
      : {}

  const baseResult = (extra?: Partial<DirectMcpTransportResult>) => ({
    boundVaultBindings: [] as BoundMcpVaultEntry[],
    vaultRevision: vaultBindings.vaultRevision,
    vaultScopeKey: vaultBindings.vaultScopeKey,
    injectedVaultSecrets: [] as string[],
    basicLogins: [] as string[],
    ...extra
  })

  // Never share a pooled Host MCP stdio child process when `${vault:...}` credentials are resolved per bot/dept.
  if (ctx.sharedProcessId && !('url' in server) && !vaultBindings.hasVaultRefs) {
    if (!allowHostRelay) { throw new Error('Shared Host MCP process access is disabled for this bot.') }
    const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
    ctx.verifyBeforeGrant?.()
    const { origin, token } = await botToolRelay.grant(relayOwner, relayFolders, grantOpts)
    return {
      ...baseResult({ relayToken: token }),
      transport: new StreamableHTTPClientTransport(new URL(relayProcessUrl(origin, ctx.sharedProcessId, true)), {
        requestInit: { headers: { authorization: `Bearer ${token}` } }
      })
    }
  }

  if ('url' in server) {
    const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
    if (vaultBindings.hasVaultRefs && vaultBindings.httpUrl) {
      ctx.verifyBeforeGrant?.()
      if (vaultBindings.vaultRevision !== getPelagoVaultRevision()) {
        throw new Error('Vault permissions changed before connecting MCP server.')
      }
      const parsed = new URL(vaultBindings.httpUrl)
      return {
        transport: new StreamableHTTPClientTransport(parsed, {
          requestInit: { headers: vaultBindings.httpHeaders },
          fetch: createGuardedMcpHttpFetch({
            allowPrivateNetwork: vaultBindings.allowPrivateNetwork, rejectRedirects: true,
            pinnedOrigin: parsed.origin, forbiddenLoopbackPorts: collectInternalControlLoopbackPorts(), enforceHttpsForPublic: true
          })
        }),
        boundVaultBindings: vaultBindings.boundVaultBindings, vaultRevision: vaultBindings.vaultRevision,
        vaultScopeKey: vaultBindings.vaultScopeKey, injectedVaultSecrets: vaultBindings.injectedSecrets, basicLogins: vaultBindings.basicLogins
      }
    }
    if (server.credential) {
      ctx.verifyBeforeGrant?.()
      const { origin, token } = await botToolRelay.grant(relayOwner, relayFolders, grantOpts)
      return {
        ...baseResult({ relayToken: token }),
        transport: new StreamableHTTPClientTransport(new URL(relayToolUrl(origin, scope, server.credential, true)), {
          requestInit: { headers: { authorization: `Bearer ${token}` } }
        })
      }
    }
    if (Object.keys(server.headers ?? {}).length > 0) {
      throw new ToolReasonError(
        `MCP server "${server.name}" has unmigrated inline headers; migrate credentials in Automations -> Integrations -> Connected Tools.`,
        'secret_missing'
      )
    }
    const parsed = new URL(server.url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new ToolReasonError(`Unsupported MCP URL protocol "${parsed.protocol}".`, 'address_refused')
    }
    if (parsed.username || parsed.password) {
      throw new ToolReasonError('MCP URL cannot embed credentials.', 'address_refused')
    }
    const allowPrivateNetwork = shouldAllowPrivateMcpNetwork(parsed, { server, allowPrivateNetwork: ctx.allowPrivateNetwork })
    return {
      ...baseResult(),
      transport: new StreamableHTTPClientTransport(parsed, {
        fetch: createGuardedMcpHttpFetch({ allowPrivateNetwork, forbiddenLoopbackPorts: collectInternalControlLoopbackPorts() })
      })
    }
  }

  const effectiveStdioEnv = vaultBindings.hasVaultRefs ? vaultBindings.stdioEnv : server.env
  const env = await buildSealedDirectMcpStdioEnv(effectiveStdioEnv, ctx.vaultSecrets, undefined, vaultBindings.vaultInjectedEnvKeys)
  const cwd = server.cwd ? await toolFolder(server.cwd) : homedir()
  const program = await resolveDirectMcpStdioProgram(server.command, env, cwd)
  if (ctx.signal?.aborted) { throw new Error('Aborted before spawning MCP stdio server.') }
  ctx.verifyBeforeGrant?.()
  if (vaultBindings.hasVaultRefs && vaultBindings.vaultRevision !== getPelagoVaultRevision()) {
    throw new Error('Vault permissions changed before spawning MCP stdio server.')
  }
  const child = spawnProcess({
    program, args: [...(vaultBindings.stdioArgs ?? server.args)], cwd, env, stdio: 'pipe', detached: process.platform !== 'win32', timeoutMs: null
  })
  const baseSecrets = [...(ctx.vaultSecrets ?? []), ...Object.values(effectiveStdioEnv ?? {}).filter((v) => v.length >= 6)]
  const scrubChildLine = (raw: string): string =>
    scrubVaultProxyText(raw, vaultBindings.injectedSecrets, vaultBindings.basicLogins, baseSecrets)
  child.on('error', (error) => {
    const safeMsg = scrubChildLine(error.message).slice(0, 300)
    console.warn(`[pelago-direct-mcp] stdio error (${server.name}): ${safeMsg}`)
    ctx.onProcessError?.(safeMsg)
  })
  let stderrBuf = ''
  const words = createChildWords()
  const flushStderrLines = (final = false): void => {
    const parts = stderrBuf.split(/\r?\n/)
    stderrBuf = final ? '' : (parts.pop() ?? '').slice(0, 4096)
    for (const rawLine of parts) {
      const line = scrubChildLine(rawLine).trim().slice(0, 300)
      if (line) { words.note(line); console.warn(`[pelago-direct-mcp:${server.name}] ${line}`) }
    }
  }
  child.stderr.on('data', (chunk: Buffer) => {
    stderrBuf = `${stderrBuf}${chunk.toString('utf8')}`.slice(-8192)
    if (stderrBuf.includes('\n') || stderrBuf.length >= 4096) { flushStderrLines(false) }
  })
  child.stderr.on('end', () => flushStderrLines(true))
  return {
    transport: new ChildStdioMcpTransport(child), child, childSaid: words.reason,
    boundVaultBindings: vaultBindings.boundVaultBindings, vaultRevision: vaultBindings.vaultRevision,
    vaultScopeKey: vaultBindings.vaultScopeKey, injectedVaultSecrets: vaultBindings.injectedSecrets, basicLogins: vaultBindings.basicLogins
  }
}
