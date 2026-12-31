// Sealed stdio env builder, PATH resolver, and DNS-pinned + byte-capped HTTP fetch for Pelago Direct MCP.
import { homedir } from 'node:os'
import { isAbsolute, join, resolve as resolvePath } from 'node:path'
import { overlayEnvironmentVariables } from '../../shared/shell/launch/environment-overlay'
import { resolveCommandOnLocalPath } from '../ipc/command-path/command-path-resolver'
import { dropInheritedOrcaIdentityEnv } from '../ipc/pty/host-env/inherited-orca-identity-env'
import { createGuardedUpstreamFetch } from '../model-fabric/model-fabric-pinned-fetch'
import {
  hostShellEnvironment,
  structuredAgentBaseEnvironment
} from '../runtime/agent-session/environment/structured-agent-shell-environment'
import { STRUCTURED_CHILD_ENV_TO_DELETE } from '../runtime/agent-session/environment/structured-session-child-env'
import {
  dedupeWin32EnvKeys,
  isBlockedSecretEnvName,
  matchesActiveSecret
} from './pelago-direct-shell-runner'
import { ToolReasonError } from '../bots/pelago-company-tools/pelago-tool-reason'
import { isForbiddenVaultInjectionEnvKey } from './pelago-direct-mcp-vault-scope'
import { isPrivateOrLoopbackHostname } from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import { stripBracketsAndZone } from '../model-fabric/model-fabric-ip-parsing'
import { isLoopbackIp } from './pelago-direct-web-url-guard'

const MAX_HTTP_RESPONSE_BYTES = 4 * 1024 * 1024
const INTERNAL_PRIVILEGE_ENV_NAMES = new Set([
  'ORCA_AGENT_SESSION_SPAWN_TOKEN',
  'ORCA_AGENT_SESSION_ID',
  'ORCA_SESSION_ID',
  'ORCA_USER_DATA_PATH',
  'ORCA_TERMINAL_HANDLE',
  'ORCA_BOT_TOOLS_TOKEN',
  'ORCA_MCP_TOKEN',
  'ORCA_AGENT_TEAMS_TOKEN',
  'ORCA_AGENT_SESSION_TOOL_TOKEN',
  'ORCA_PAIRING_CODE',
  'ORCA_REMOTE_PAIRING'
])
const DELETE_UPPER = new Set([
  ...STRUCTURED_CHILD_ENV_TO_DELETE.map((k) => k.toUpperCase()),
  ...INTERNAL_PRIVILEGE_ENV_NAMES
])

/** Builds a sealed stdio MCP env stripped of Orca/Pelago identity vars, vendor keys, and active vault secrets.
 *  Keys listed in `vaultInjectedEnvKeys` were explicitly resolved from authorized Vault entries at launch time
 *  and may carry vendor/app token names (while still forbidding Orca/Pelago/runtime privilege env vars). */
export async function buildSealedDirectMcpStdioEnv(
  userEnv: Readonly<Record<string, string>> | undefined,
  vaultSecrets: readonly string[] = [],
  baseEnvOverride?: NodeJS.ProcessEnv,
  vaultInjectedEnvKeys: readonly string[] = []
): Promise<Record<string, string>> {
  const allowVaultInjectedUpper = new Set(
    vaultInjectedEnvKeys
      .map((k) => k.trim().toUpperCase())
      .filter((k) => k.length > 0 && !DELETE_UPPER.has(k) && !isForbiddenVaultInjectionEnvKey(k))
  )
  const shellEnv = baseEnvOverride ?? (await hostShellEnvironment())
  const base = structuredAgentBaseEnvironment({
    shellEnv,
    policy: { inheritAll: true, names: [] }
  })
  dropInheritedOrcaIdentityEnv(base)
  const normalizedSecrets = vaultSecrets.map((s) => s.trim()).filter((s) => s.length >= 3)
  const shortSecrets = normalizedSecrets.filter((s) => s.length < 6)
  const longSecrets = normalizedSecrets.filter((s) => s.length >= 6)

  const sanitized: Record<string, string> = {}
  for (const [k, v] of Object.entries(base)) {
    if (typeof v !== 'string') {
      continue
    }
    const upper = k.toUpperCase()
    if (
      DELETE_UPPER.has(upper) ||
      isBlockedSecretEnvName(k) ||
      matchesActiveSecret(v, shortSecrets, longSecrets)
    ) {
      continue
    }
    sanitized[k] = v
  }

  let merged = sanitized
  if (userEnv) {
    const safeUserEnv: Record<string, string> = {}
    for (const [k, v] of Object.entries(userEnv)) {
      if (typeof v !== 'string') {
        continue
      }
      const trimmedKey = k.trim()
      if (!trimmedKey || trimmedKey !== k || /\p{Cc}/u.test(k)) {
        continue
      }
      const upper = trimmedKey.toUpperCase()
      const vaultAllowed = allowVaultInjectedUpper.has(upper)
      if (DELETE_UPPER.has(upper) || (isBlockedSecretEnvName(trimmedKey) && !vaultAllowed)) {
        continue
      }
      safeUserEnv[trimmedKey] = v
    }
    merged = overlayEnvironmentVariables(sanitized, safeUserEnv, process.platform)
  }
  return dedupeWin32EnvKeys(merged, DELETE_UPPER, allowVaultInjectedUpper)
}

function capResponseBodyBytes(response: Response, maxBytes: number): Response {
  if (!response.body) {
    return response
  }
  let seen = 0
  const limiter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      seen += chunk.byteLength
      if (seen > maxBytes) {
        controller.error(new Error(`MCP HTTP response exceeded ${maxBytes} byte safety limit.`))
        return
      }
      controller.enqueue(chunk)
    }
  })
  return new Response(response.body.pipeThrough(limiter), {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers
  })
}

export function createGuardedMcpHttpFetch(options?: {
  allowPrivateNetwork?: boolean
  rejectRedirects?: boolean
  pinnedOrigin?: string
  forbiddenLoopbackPorts?: ReadonlySet<number>
  enforceHttpsForPublic?: boolean
}): typeof fetch {
  const guarded = createGuardedUpstreamFetch()
  const allowPrivateNetwork = options?.allowPrivateNetwork === true
  const rejectRedirects = options?.rejectRedirects === true
  const pinnedOrigin = options?.pinnedOrigin
  const forbiddenLoopbackPorts = options?.forbiddenLoopbackPorts
  const enforceHttpsForPublic = options?.enforceHttpsForPublic === true
  return async (input, init) => {
    const rawUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const parsed = new URL(rawUrl)
    if (pinnedOrigin && parsed.origin !== pinnedOrigin) {
      throw new Error(`MCP request origin "${parsed.origin}" deviated from pinned origin "${pinnedOrigin}".`)
    }
    const bare = stripBracketsAndZone(parsed.hostname).toLowerCase().replace(/\.+$/, '')
    const isLoopback = bare === 'localhost' || bare.endsWith('.localhost') || isLoopbackIp(bare)
    if (isLoopback && !allowPrivateNetwork) {
      throw new ToolReasonError(
        'MCP request to loopback host is blocked unless private network access is enabled.',
        'network_blocked'
      )
    }
    const portNum = parsed.port ? Number.parseInt(parsed.port, 10) : parsed.protocol === 'https:' ? 443 : 80
    if (isLoopback && forbiddenLoopbackPorts?.has(portNum)) {
      throw new ToolReasonError(
        'MCP request to Pelago internal control-plane loopback port is blocked.',
        'address_refused'
      )
    }
    if (enforceHttpsForPublic && !isPrivateOrLoopbackHostname(bare) && parsed.protocol !== 'https:') {
      throw new ToolReasonError(
        'Vault-authenticated MCP requests to public hosts require https://.',
        'address_refused'
      )
    }
    const methodRaw = (
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    ).toUpperCase()
    const method: 'GET' | 'POST' | 'PATCH' | 'DELETE' =
      methodRaw === 'POST' || methodRaw === 'PATCH' || methodRaw === 'DELETE' ? methodRaw : 'GET'
    const headers: Record<string, string> = {}
    const sourceHeaders = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined)
    )
    sourceHeaders.forEach((value, key) => {
      headers[key] = value
    })
    let body: Uint8Array | undefined
    if (init?.body !== undefined && init.body !== null) {
      if (typeof init.body === 'string') {
        body = Buffer.from(init.body, 'utf8')
      } else if (init.body instanceof Uint8Array) {
        body = init.body
      } else if (init.body instanceof ArrayBuffer) {
        body = new Uint8Array(init.body)
      } else {
        body = new Uint8Array(await new Response(init.body).arrayBuffer())
      }
    }
    const res = await guarded({
      url: rawUrl,
      method,
      headers,
      body,
      signal: init?.signal ?? undefined,
      allowPrivateNetwork
    })
    if (rejectRedirects && res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => undefined)
      throw new ToolReasonError(
        `MCP upstream redirect (${res.status}) blocked to protect injected vault credentials.`,
        'address_refused'
      )
    }
    return capResponseBodyBytes(res, MAX_HTTP_RESPONSE_BYTES)
  }
}

export async function resolveDirectMcpStdioProgram(
  rawCommand: string,
  env: Readonly<Record<string, string>>,
  cwd: string
): Promise<string> {
  const trimmed = rawCommand.trim()
  if (!trimmed) {
    throw new Error('MCP stdio command cannot be empty.')
  }
  const expanded =
    trimmed.startsWith('~/') || trimmed.startsWith('~\\')
      ? join(homedir(), trimmed.slice(2))
      : trimmed
  const missing = (): ToolReasonError =>
    new ToolReasonError(`MCP stdio command "${expanded}" was not found on PATH.`, 'program_missing', expanded)
  if (isAbsolute(expanded) || expanded.includes('/') || expanded.includes('\\')) {
    const path = resolvePath(cwd, expanded)
    if (!(await resolveCommandOnLocalPath(path, { env, cwd }))) {
      throw missing()
    }
    return path
  }
  // Omit `cwd` on Windows for bare commands so files in `%USERPROFILE%` cannot hijack PATH binaries.
  const resolved = await resolveCommandOnLocalPath(expanded, {
    env,
    ...(process.platform === 'win32' ? {} : { cwd })
  })
  if (!resolved) {
    throw missing()
  }
  return resolved
}
