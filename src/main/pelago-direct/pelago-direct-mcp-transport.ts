// Relay, DNS-pinned HTTP, and sealed stdio transport factory + process-tree teardown for Pelago Direct MCP.
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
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
import { ChildStdioMcpTransport } from '../mcp-servers/shared-process/child-stdio-mcp-transport'
import {
  buildSealedDirectMcpStdioEnv,
  createGuardedMcpHttpFetch,
  resolveDirectMcpStdioProgram
} from './pelago-direct-mcp-env-http'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

export { buildSealedDirectMcpStdioEnv } from './pelago-direct-mcp-env-http'

const STOP_GRACE_MS = 1_500

export type DirectMcpTransportContext = {
  server: BotToolServer
  hostFolder: string
  credentialScope?: 'host' | 'bot'
  allowHostRelay?: boolean
  sharedProcessId?: string
  relayOwner?: string
  botFolder?: string
  hostRevocationGeneration?: number
  verifyBeforeGrant?: () => void
  vaultSecrets?: readonly string[]
  signal?: AbortSignal
  onProcessError?: (message: string) => void
  createTransport?: (server: BotToolServer) => Promise<Transport>
}

export type DirectMcpTransportResult = {
  transport: Transport
  child?: ChildProcessWithoutNullStreams
  relayToken?: string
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
    return { transport: await ctx.createTransport(ctx.server) }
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
  const relayFolders = {
    ...(ctx.botFolder ? { bot: ctx.botFolder } : {}),
    ...(allowHostRelay ? { host: ctx.hostFolder } : {})
  }
  const grantOpts =
    allowHostRelay && ctx.hostRevocationGeneration !== undefined
      ? { hostRevocationGeneration: ctx.hostRevocationGeneration }
      : {}

  if (ctx.sharedProcessId && !('url' in server)) {
    if (!allowHostRelay) {
      throw new Error('Shared Host MCP process access is disabled for this bot.')
    }
    const { StreamableHTTPClientTransport } =
      await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
    ctx.verifyBeforeGrant?.()
    const { origin, token } = await botToolRelay.grant(relayOwner, relayFolders, grantOpts)
    const url = new URL(relayProcessUrl(origin, ctx.sharedProcessId, true))
    return {
      transport: new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { authorization: `Bearer ${token}` } }
      }),
      relayToken: token
    }
  }

  if ('url' in server) {
    const { StreamableHTTPClientTransport } =
      await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
    if (server.credential) {
      ctx.verifyBeforeGrant?.()
      const { origin, token } = await botToolRelay.grant(relayOwner, relayFolders, grantOpts)
      const url = new URL(relayToolUrl(origin, scope, server.credential, true))
      return {
        transport: new StreamableHTTPClientTransport(url, {
          requestInit: { headers: { authorization: `Bearer ${token}` } }
        }),
        relayToken: token
      }
    }
    if (Object.keys(server.headers ?? {}).length > 0) {
      throw new Error(
        `MCP server "${server.name}" has unmigrated inline headers; migrate credentials in Settings -> MCP Servers.`
      )
    }
    const parsed = new URL(server.url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Unsupported MCP URL protocol "${parsed.protocol}".`)
    }
    if (parsed.username || parsed.password) {
      throw new Error('MCP URL cannot embed credentials.')
    }
    return {
      transport: new StreamableHTTPClientTransport(parsed, {
        fetch: createGuardedMcpHttpFetch()
      })
    }
  }

  const env = await buildSealedDirectMcpStdioEnv(server.env, ctx.vaultSecrets)
  const cwd = homedir()
  const program = await resolveDirectMcpStdioProgram(server.command, env, cwd)
  if (ctx.signal?.aborted) {
    throw new Error('Aborted before spawning MCP stdio server.')
  }
  const child = spawnProcess({
    program,
    args: [...server.args],
    cwd,
    env,
    stdio: 'pipe',
    detached: process.platform !== 'win32',
    timeoutMs: null
  })
  const secrets = [
    ...(ctx.vaultSecrets ?? []),
    ...Object.values(server.env ?? {}).filter((v) => v.length >= 6)
  ]
  child.on('error', (error) => {
    const safeMsg = scrubDirectToolText(error.message, secrets).slice(0, 300)
    console.warn(`[pelago-direct-mcp] stdio error (${server.name}): ${safeMsg}`)
    ctx.onProcessError?.(safeMsg)
  })
  child.stderr.on('data', (chunk: Buffer) => {
    const line = scrubDirectToolText(chunk.toString('utf8'), secrets).trim().slice(0, 300)
    if (line) {
      console.warn(`[pelago-direct-mcp:${server.name}] ${line}`)
    }
  })
  return { transport: new ChildStdioMcpTransport(child), child }
}
