// Lazy per-server MCP SDK client connector with bounded timeouts, pagination, and clean teardown.
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { BotToolServer } from '../../shared/bot-tools'
import type { PelagoCompanyToolProblem } from '../../shared/ztc-bots/pelago-company-tool'
import {
  connectionProblem,
  noteServerAnswer,
  noteServerError,
  toolServerProblem
} from '../bots/pelago-company-tools/pelago-company-tool-use'
import type {
  PelagoCredentialVaultStore,
  VaultProxyCallerScope
} from '../bots/pelago-vault/pelago-credential-vault-store'
import type { BoundMcpVaultEntry } from './pelago-direct-mcp-vault-scope'
import {
  formatMcpCallToolResult,
  PELAGO_DIRECT_MAX_MCP_TOOLS_PER_SERVER
} from './pelago-direct-mcp-schema'
import {
  createDirectMcpTransport,
  terminateDirectMcpStdioChild
} from './pelago-direct-mcp-transport'
import {
  expandSecretScrubVariants,
  scrubVaultProxyText
} from './pelago-direct-vault-scrubber'

const CONNECT_TIMEOUT_MS = 15_000
const CALL_TIMEOUT_MS = 60_000
const LIST_TOOLS_MAX_PAGES = 4

export type RawMcpListedTool = {
  name: string
  description?: string
  inputSchema?: unknown
  annotations?: {
    readOnlyHint?: boolean
    destructiveHint?: boolean
    idempotentHint?: boolean
    openWorldHint?: boolean
  }
}

export type PelagoDirectMcpServerHandle = {
  readonly serverId: string | null
  readonly serverTitle?: string
  readonly serverName: string
  readonly source: 'host' | 'bot'
  readonly digest: string
  readonly tools: readonly RawMcpListedTool[]
  readonly extraSecrets: readonly string[]
  readonly boundVaultBindings: readonly BoundMcpVaultEntry[]
  readonly vaultRevision: number
  readonly vaultScopeKey: string
  isAlive: () => boolean
  callTool: (
    rawToolName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ) => Promise<{ text: string; isError: boolean }>
  close: () => Promise<void>
}

/** `problem`: what it says about the server; null when it says nothing. */
export class DirectMcpConnectError extends Error {
  constructor(
    message: string,
    readonly problem: PelagoCompanyToolProblem | null
  ) {
    super(message)
  }
}

export type PelagoDirectMcpConnectContext = {
  server: BotToolServer
  serverId?: string | null
  serverTitle?: string
  source?: 'host' | 'bot'
  allowHostRelay?: boolean
  digest: string
  hostFolder: string
  sharedProcessId?: string
  relayOwner?: string
  botFolder?: string
  hostRevocationGeneration?: number
  verifyBeforeGrant?: () => void
  vaultSecrets?: readonly string[]
  callerVaultScope?: VaultProxyCallerScope
  vaultStore?: PelagoCredentialVaultStore
  signal?: AbortSignal
  /** Longer for a first start, which may fetch a package. */
  connectTimeoutMs?: number
  createTransport?: (server: BotToolServer) => Promise<Transport>
}

function buildCombinedSignal(
  timeoutMs: number,
  parent?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController()
  const onParentAbort = (): void => controller.abort(parent?.reason ?? new Error('Aborted'))
  if (parent) {
    if (parent.aborted) {
      controller.abort(parent.reason ?? new Error('Aborted'))
    } else {
      parent.addEventListener('abort', onParentAbort, { once: true })
    }
  }
  const timer = setTimeout(() => {
    controller.abort(new Error(`MCP operation timed out after ${timeoutMs}ms.`))
  }, timeoutMs)
  timer.unref()
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer)
      parent?.removeEventListener('abort', onParentAbort)
    }
  }
}

async function listServerToolsBounded(
  client: Client,
  signal: AbortSignal
): Promise<RawMcpListedTool[]> {
  const collected: RawMcpListedTool[] = []
  let cursor: string | undefined
  for (let page = 0; page < LIST_TOOLS_MAX_PAGES; page += 1) {
    const res = await client.listTools(cursor ? { cursor } : undefined, {
      signal,
      timeout: CONNECT_TIMEOUT_MS
    })
    for (const tool of res.tools) {
      if (collected.length >= PELAGO_DIRECT_MAX_MCP_TOOLS_PER_SERVER) {
        return collected
      }
      collected.push({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations
          ? { readOnlyHint: tool.annotations.readOnlyHint, destructiveHint: tool.annotations.destructiveHint, idempotentHint: tool.annotations.idempotentHint, openWorldHint: tool.annotations.openWorldHint }
          : undefined
      })
    }
    if (!res.nextCursor) {
      break
    }
    cursor = res.nextCursor
  }
  return collected
}

/** Connects one Host MCP server, fetches its bounded tool catalog, and returns a disposable handle. */
export async function connectPelagoDirectMcpServer(
  ctx: PelagoDirectMcpConnectContext
): Promise<PelagoDirectMcpServerHandle> {
  if (ctx.signal?.aborted) {
    throw new Error('Aborted before connecting MCP server.')
  }
  const [{ Client }, { McpError }] = await Promise.all([
    import('@modelcontextprotocol/sdk/client/index.js'),
    import('@modelcontextprotocol/sdk/types.js')
  ])
  let alive = true
  const source = ctx.source ?? 'host'
  const {
    transport,
    child,
    relayToken,
    boundVaultBindings,
    vaultRevision,
    vaultScopeKey,
    injectedVaultSecrets,
    basicLogins
  } = await createDirectMcpTransport({
    ...ctx,
    credentialScope: source,
    allowHostRelay: ctx.allowHostRelay,
    onProcessError: () => {
      alive = false
    }
  }).catch((error: unknown) => {
    // Before anything was sent: the program is missing, or its key.
    const words = error instanceof Error ? error.message : String(error)
    noteServerError(source === 'host' ? ctx.serverId : null, ctx.server, error, words)
    throw new DirectMcpConnectError(words, toolServerProblem(ctx.server, error))
  })
  // Through the relay every request is seen there, whichever engine sends it.
  const seenId = relayToken || source !== 'host' ? null : ctx.serverId
  const expandedInjected = expandSecretScrubVariants(injectedVaultSecrets, basicLogins)
  const extraSecrets = [
    ...new Set([
      ...(relayToken ? [relayToken] : []),
      ...expandedInjected,
      ...(!('url' in ctx.server)
        ? Object.values(ctx.server.env ?? {}).filter((v) => v.length >= 6)
        : [])
    ])
  ]
  const allSecrets = [...(ctx.vaultSecrets ?? []), ...extraSecrets]
  const client = new Client({ name: 'pelago-direct', version: '1.0.0' }, { capabilities: {} })
  let closePromise: Promise<void> | null = null
  const close = (): Promise<void> => {
    if (closePromise) {
      return closePromise
    }
    alive = false
    closePromise = (async () => {
      try {
        const sessionTransport = transport as { terminateSession?: () => Promise<void> }
        await sessionTransport.terminateSession?.()
      } catch {
        // Ignore session termination failures on already-closed transports.
      }
      try {
        await client.close()
      } catch {
        // Ignore close error on broken transport.
      }
      try {
        await transport.close()
      } catch {
        // Ignore secondary transport close error.
      }
      if (child) {
        await terminateDirectMcpStdioChild(child)
      }
    })()
    return closePromise
  }
  transport.onclose = () => {
    alive = false
  }
  // Do NOT flip `alive = false` on non-fatal out-of-band Streamable HTTP errors (e.g. GET SSE 400/501).
  transport.onerror = (error) => {
    const safeMsg = scrubVaultProxyText(error.message, injectedVaultSecrets, basicLogins, allSecrets).slice(0, 300)
    console.warn(`[pelago-direct-mcp] transport warning (${ctx.server.name}): ${safeMsg}`)
  }
  if (child) {
    child.once('exit', () => {
      alive = false
    })
  }

  const connectTimeout = ctx.connectTimeoutMs ?? CONNECT_TIMEOUT_MS
  const connectGuard = buildCombinedSignal(connectTimeout, ctx.signal)
  try {
    await client.connect(transport, { signal: connectGuard.signal, timeout: connectTimeout })
    const tools = await listServerToolsBounded(client, connectGuard.signal)
    noteServerAnswer(seenId)
    return {
      serverId: ctx.serverId ?? null,
      ...(ctx.serverTitle ? { serverTitle: ctx.serverTitle } : {}),
      serverName: ctx.server.name,
      source,
      digest: ctx.digest,
      tools,
      extraSecrets,
      boundVaultBindings,
      vaultRevision,
      vaultScopeKey,
      isAlive: () => alive && closePromise === null,
      callTool: async (rawToolName, args, signal) => {
        if (!alive || closePromise !== null) {
          return { text: `MCP server "${ctx.server.name}" is disconnected.`, isError: true }
        }
        const callGuard = buildCombinedSignal(CALL_TIMEOUT_MS, signal)
        try {
          const result = await client.callTool({ name: rawToolName, arguments: args }, undefined, {
            signal: callGuard.signal,
            timeout: CALL_TIMEOUT_MS
          })
          noteServerAnswer(seenId, { usedBy: ctx.relayOwner })
          const formatted = formatMcpCallToolResult(result)
          return {
            ...formatted,
            text: scrubVaultProxyText(formatted.text, injectedVaultSecrets, basicLogins, allSecrets)
          }
        } catch (error) {
          if (signal?.aborted) {
            throw error
          }
          const msg = scrubVaultProxyText(
            error instanceof Error ? error.message : String(error),
            injectedVaultSecrets,
            basicLogins,
            allSecrets
          )
          if (error instanceof McpError && !connectionProblem(error) && alive) {
            // It answered, though with a refusal of its own.
            noteServerAnswer(seenId, { usedBy: ctx.relayOwner })
          } else {
            noteServerError(seenId, ctx.server, error, msg, { usedBy: ctx.relayOwner })
          }
          return {
            text: `MCP tool "${ctx.server.name}/${rawToolName}" failed: ${msg}`,
            isError: true
          }
        } finally {
          callGuard.cleanup()
        }
      },
      close
    }
  } catch (error) {
    await close()
    const rawMsg = error instanceof Error ? error.message : String(error)
    const words = scrubVaultProxyText(rawMsg, injectedVaultSecrets, basicLogins, allSecrets)
    if (!ctx.signal?.aborted) {
      noteServerError(seenId, ctx.server, error, words)
    }
    throw new DirectMcpConnectError(words, toolServerProblem(ctx.server, error))
  } finally {
    connectGuard.cleanup()
  }
}
