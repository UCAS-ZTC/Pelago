// Live Vault ACL scope calculation, env key allowlist, and MCP vault binding revocation verifier (P3-2).
import type { Bot } from '../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { ancestorDepartmentsOf } from '../../shared/ztc-bots/pelago-department-tree'
import {
  getHostPelagoCredentialVaultStore,
  getPelagoVaultRevision,
  type PelagoCredentialVaultStore,
  type VaultProxyCallerScope
} from '../bots/pelago-vault/pelago-credential-vault-store'

export type BoundMcpVaultEntry = {
  entryId: string
  slot: 'secretValue' | 'secondarySecret' | 'loginIdentifier'
  /** Set for a key saved for this one tool server. */
  toolServerId?: string | null
}

const FORBIDDEN_VAULT_INJECTION_ENV_EXACT = new Set([
  'PATH', 'PATHEXT', 'COMSPEC', 'SHELL', 'HOME', 'USERPROFILE',
  'SYSTEMROOT', 'WINDIR', 'APPDATA', 'LOCALAPPDATA', 'PSMODULEPATH',
  'NODE_OPTIONS', 'NODE_REPL_EXTERNAL_MODULE', 'NODE_PATH', 'NODE_TLS_REJECT_UNAUTHORIZED',
  'NODE_EXTRA_CA_CERTS', 'ELECTRON_RUN_AS_NODE',
  'PYTHONPATH', 'PYTHONSTARTUP', 'PYTHONHOME', 'PYTHONUSERBASE',
  'RUBYLIB', 'RUBYOPT', 'PERL5LIB', 'PERL5OPT',
  'JAVA_TOOL_OPTIONS', '_JAVA_OPTIONS', 'JDK_JAVA_OPTIONS',
  'DOTNET_STARTUP_HOOKS', 'COR_PROFILER', 'CORECLR_PROFILER',
  'BASH_ENV', 'ENV', 'ZDOTDIR', 'GIT_SSH_COMMAND', 'GIT_EXEC_PATH',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY',
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE'
])

const FORBIDDEN_VAULT_INJECTION_ENV_PREFIXES = [
  'ORCA_', 'PELAGO_', 'AGY_LLM_GATEWAY_', 'DYLD_', 'LD_'
] as const

/** Blocks injecting or co-locating protected host runtime, linker, proxy, or Orca/Pelago control env vars. */
export function isForbiddenVaultInjectionEnvKey(key: string): boolean {
  const trimmed = key.trim()
  if (!trimmed || trimmed !== key || /\p{Cc}/u.test(key)) {
    return true
  }
  const upper = trimmed.toUpperCase()
  return (
    FORBIDDEN_VAULT_INJECTION_ENV_EXACT.has(upper) ||
    FORBIDDEN_VAULT_INJECTION_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix))
  )
}

export function serializeVaultCallerScopeKey(scope: VaultProxyCallerScope): string {
  return JSON.stringify([
    scope.botId,
    [...scope.departmentIds].sort(),
    scope.isLocalDesktopOwner === true
  ])
}

/** Computes live fail-closed Vault ACL scope; NEVER escalates paused/untrusted/deleted bots to desktop owner. */
export function computeLiveBotVaultScope(input: {
  bot: Bot | null
  actsForOwner: boolean
  sessionId?: string
  departments?: readonly PelagoDepartmentRecord[]
  allowLocalDesktopOwner?: boolean
}): VaultProxyCallerScope {
  if (!input.actsForOwner) {
    return { botId: null, departmentIds: [], isLocalDesktopOwner: false }
  }
  if (!input.bot) {
    return {
      botId: null,
      departmentIds: [],
      isLocalDesktopOwner: input.allowLocalDesktopOwner === true
    }
  }
  if (input.bot.paused) {
    return { botId: null, departmentIds: [], isLocalDesktopOwner: false }
  }
  const departments = input.departments ?? []
  const selfDeptId =
    input.bot.org?.departmentId ??
    departments.find((d) => d.headBotId === input.bot!.id)?.deptId ??
    null
  const departmentIds =
    selfDeptId && departments.length > 0
      ? [selfDeptId, ...ancestorDepartmentsOf(departments, selfDeptId).map((d) => d.deptId)]
      : selfDeptId
        ? [selfDeptId]
        : []
  return {
    botId: input.bot.id,
    botName: input.bot.name,
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    departmentIds,
    isLocalDesktopOwner: false
  }
}

/** Creates a live per-call Vault ACL scope resolver that fails closed whenever a bound bot/persona/worker is missing or paused. */
export function createDirectTurnVaultScopeResolver(input: {
  readBot?: () => Bot | null
  fallbackBot: Bot | null
  initialBotId: string | null
  sessionId?: string
  isBotHomeSession: boolean
  hasBoundPersona: boolean
  isStructuredWorkerSession: boolean
  personaUnavailable: boolean
  readEffectiveActsForOwner: () => boolean
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
}): () => Promise<VaultProxyCallerScope> {
  const isPureLocalPersonalChat =
    !input.isBotHomeSession &&
    !input.hasBoundPersona &&
    !input.isStructuredWorkerSession &&
    input.initialBotId === null
  return async () => {
    const liveOwnerOk = input.readEffectiveActsForOwner()
    if (!liveOwnerOk) {
      return { botId: null, departmentIds: [], isLocalDesktopOwner: false }
    }
    const currentBot = input.readBot ? input.readBot() : input.fallbackBot
    if (!isPureLocalPersonalChat) {
      if (
        input.personaUnavailable ||
        !currentBot ||
        currentBot.paused ||
        (input.initialBotId !== null && currentBot.id !== input.initialBotId)
      ) {
        return { botId: null, departmentIds: [], isLocalDesktopOwner: false }
      }
    }
    const scopedBot = isPureLocalPersonalChat ? null : currentBot
    const liveDepts =
      scopedBot && input.listDepartments ? await input.listDepartments().catch(() => []) : []
    return computeLiveBotVaultScope({
      bot: scopedBot,
      actsForOwner: liveOwnerOk,
      sessionId: input.sessionId,
      departments: liveDepts,
      allowLocalDesktopOwner: isPureLocalPersonalChat
    })
  }
}

/** Pull-verifies every vault credential (and exact bound slot) on a live MCP handle before executing any tool call. */
export async function verifyLiveMcpVaultBindings(input: {
  boundVaultBindings: readonly BoundMcpVaultEntry[]
  boundVaultRevision: number
  callerScope: VaultProxyCallerScope
  serverName: string
  vaultStore?: PelagoCredentialVaultStore
}): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (input.boundVaultBindings.length === 0) {
    return { ok: true }
  }
  if (input.boundVaultRevision !== getPelagoVaultRevision()) {
    return {
      ok: false,
      reason: `Vault credentials or permissions changed; MCP server "${input.serverName}" was closed and must reconnect.`
    }
  }
  const vaultStore = input.vaultStore ?? getHostPelagoCredentialVaultStore()
  for (const binding of input.boundVaultBindings) {
    const check = await vaultStore.resolveAuthorizedSecretForProxy({
      entryRef: binding.entryId,
      scope: input.callerScope,
      slot: binding.slot,
      requireProxyEnabled: true,
      ...(binding.toolServerId ? { toolServerId: binding.toolServerId } : {})
    })
    if (!check.ok) {
      if (check.entryId && check.entryLabel) {
        await vaultStore
          .recordProxyAudit(
            'proxy_denied',
            check.entryId,
            check.entryLabel,
            `bot=${input.callerScope.botId ?? 'owner'} mcp=${input.serverName} reason=revoked_${check.code}`
          )
          .catch(() => undefined)
      }
      return {
        ok: false,
        reason: `Vault authorization for MCP server "${input.serverName}" was revoked: ${check.reason}`
      }
    }
  }
  return { ok: true }
}
