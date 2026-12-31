/** Transport stamps proven scope; unstamped calls are local desktop/owner CLI. Non-owner methods require an explicitly granted permission. */
import { MOBILE_RPC_METHOD_ALLOWLIST } from '../server/runtime-rpc-mobile-method-allowlist'
import type { BotCliAuthSession } from '../server/bot-cli-auth-tokens'
import type { RpcMethodPermission, RuntimeDeviceGrant } from './rpc-method-permission'

export type RpcCallerScope =
  | { kind: 'owner' }
  /** Delegated phones inherit at most their paired desktop's scope, which never includes pairing-admin. */
  | { kind: 'mobile'; delegated?: boolean }
  | { kind: 'runtime-paired'; grants: readonly RuntimeDeviceGrant[]; browser?: true }
  /** Transport-sealed bot/agent CLI, shared tool processes, and workspace code chats: workspace only (+ desktop-control for workspace chats); never host/account/settings/skills/pairing admin. */
  | { kind: 'bot-cli'; sessionKind: BotCliAuthSession['kind'] }
  /** In-process plugin host RPC bridge: workspace only, never host/account/settings/skills/desktop/pairing admin. */
  | { kind: 'plugin' }

export const OWNER_RPC_CALLER_SCOPE: RpcCallerScope = { kind: 'owner' }

export const BOT_CLI_RPC_CALLER_SCOPE: RpcCallerScope = {
  kind: 'bot-cli',
  sessionKind: 'session'
}

export const SHARED_TOOL_PROCESS_RPC_CALLER_SCOPE: RpcCallerScope = {
  kind: 'bot-cli',
  sessionKind: 'shared-tool-process'
}

export const WORKSPACE_CLI_RPC_CALLER_SCOPE: RpcCallerScope = {
  kind: 'bot-cli',
  sessionKind: 'workspace'
}

export const PLUGIN_RPC_CALLER_SCOPE: RpcCallerScope = { kind: 'plugin' }

export function botCliRpcCallerScope(sessionKind: BotCliAuthSession['kind']): RpcCallerScope {
  if (sessionKind === 'session') {
    return BOT_CLI_RPC_CALLER_SCOPE
  }
  if (sessionKind === 'workspace') {
    return WORKSPACE_CLI_RPC_CALLER_SCOPE
  }
  return SHARED_TOOL_PROCESS_RPC_CALLER_SCOPE
}

export const BOT_CLI_RPC_CALLER_PERMISSIONS: ReadonlySet<RpcMethodPermission> = new Set([
  'workspace'
])

export const WORKSPACE_CLI_RPC_CALLER_PERMISSIONS: ReadonlySet<RpcMethodPermission> = new Set([
  'workspace',
  'desktop-control'
])

// Remote UI needs settings/accounts/skills/SSH/updates; workspace already runs host-user commands (rpc-method-permission.ts).
// Desktop control requires pairing-time grant; pairing admin is never granted.
const RUNTIME_PAIRED_STANDARD: ReadonlySet<RpcMethodPermission> = new Set([
  'workspace',
  'settings-write',
  'accounts-admin',
  'skills-admin',
  'host-admin',
  'device-self'
])

// Browser-paired sessions never receive host/account/settings/skills/desktop/pairing admin permissions.
export const RUNTIME_PAIRED_BROWSER_STANDARD: ReadonlySet<RpcMethodPermission> = new Set([
  'workspace',
  'device-self'
])

export const RUNTIME_PAIRED_BROWSER_DENIED: ReadonlySet<RpcMethodPermission> = new Set([
  'accounts-admin',
  'host-admin',
  'pairing-admin',
  'settings-write',
  'skills-admin',
  'desktop-control'
])

/** Mobile checks unknown methods by name because older phones interpret forbidden as unsupported; other callers retain method_not_found. */
export function denyRpcMethodForCaller(
  scope: RpcCallerScope,
  methodName: string,
  permission: RpcMethodPermission | undefined
): string | null {
  if (scope.kind === 'mobile') {
    if (!MOBILE_RPC_METHOD_ALLOWLIST.has(methodName)) {
      return `Method '${methodName}' is not available to mobile clients`
    }
    return scope.delegated && permission === 'pairing-admin'
      ? `Method '${methodName}' is not available to a phone connected through a paired desktop`
      : null
  }
  if (scope.kind === 'owner' || permission === undefined) {
    return null
  }
  if (scope.kind === 'bot-cli') {
    const allowed =
      scope.sessionKind === 'workspace'
        ? WORKSPACE_CLI_RPC_CALLER_PERMISSIONS
        : BOT_CLI_RPC_CALLER_PERMISSIONS
    return allowed.has(permission)
      ? null
      : `Method '${methodName}' requires '${permission}', which is not available to sealed bot/agent CLI sessions.`
  }
  if (scope.kind === 'plugin') {
    return BOT_CLI_RPC_CALLER_PERMISSIONS.has(permission)
      ? null
      : `Method '${methodName}' requires '${permission}', which is not available to plugins.`
  }
  if (scope.browser === true) {
    if (RUNTIME_PAIRED_BROWSER_DENIED.has(permission)) {
      return `Method '${methodName}' requires '${permission}', which is not available to browser-paired clients.`
    }
    return !RUNTIME_PAIRED_BROWSER_STANDARD.has(permission) &&
      !scope.grants.some((grant) => grant === permission)
      ? `Method '${methodName}' needs the '${permission}' permission, which this browser-paired client was not granted when it paired.`
      : null
  }
  return !RUNTIME_PAIRED_STANDARD.has(permission) &&
    !scope.grants.some((grant) => grant === permission)
    ? `Method '${methodName}' needs the '${permission}' permission, which this paired client was not granted when it paired.`
    : null
}
