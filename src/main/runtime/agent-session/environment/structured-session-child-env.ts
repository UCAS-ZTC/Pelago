/** Name children by stable Orca session id; provider ids rotate on clear. Reject cross-host claims; retain worker handles for non-orchestration surfaces.
 * Pin the CLI by absolute launcher and user-data path because login shells can reorder PATH; older CLIs refuse the structured marker.
 * Reuse the PTY CLI-path rule: Linux installs as orca-ide to avoid GNOME Orca (#7904). Never fall back to bare or inherited launchers.
 * Empty remote selectors to mask the parent env; explicit flags still work, and login profiles can re-export selectors.
 * Omit pane identity: hooks and mobile status assume a live PTY leaf. Resolve worker identity at every spawn, including recovery and clear. */

import { join } from 'node:path'
import {
  getAppEnvironment,
  hasAppEnvironment
} from '../../../../shared/app-lifecycle/app-environment'
import {
  CALLER_IDENTITY_ENV,
  ORCA_AGENT_SESSION_ID_ENV,
  ORCA_AGENT_SESSION_SPAWN_TOKEN_ENV
} from '../../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import {
  ORCA_SCRUB_SAFE_LAUNCH_ENV,
  ORCA_SCRUB_SAFE_PANE_ENV
} from '../../../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'
import { ORCA_STRUCTURED_SESSION_ENV } from '../../../../shared/agent-launch/environment/structured-session-marker'
import { withCliRuntimeOnPath } from '../../../../shared/shell/command-resolution/node-cli-command-resolution'
import { withCliRuntimeOnPathAsync } from '../../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import { prependOrcaCliDirToChildPath } from '../../../cli/launchers/orca-cli-child-path'
import {
  AGENT_HOOK_RUNTIME_ENV_KEYS,
  AGENT_PANE_HOOK_GATE_ENV_KEYS
} from '../../../ipc/pty/host-env/spawn-env-keys'
import { REMOTE_RUNTIME_SELECTOR_ENV_KEYS } from '../../../ipc/pty/host-env/inherited-orca-identity-env'
import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import { resolveStructuredWorkerIdentityForSession } from '../../orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import { LAYOUT_OWNER_ENV_KEYS } from '../../../../shared/workspace-layout/layout-owner-startup'
import { RUNTIME_SOURCE_PROFILE_PATH_ENV } from '../../../../shared/remote-runtime/host-catalog/runtime-source-env'
import {
  provisionBotCliRuntimeProfile,
  provisionWorkspaceCliRuntimeProfile
} from '../../rpc/server/bot-cli-auth-tokens'

/** Substituted by the dark builds (config/dark-build-switches.cjs); undeclared elsewhere. */
declare const ORCA_LAYOUT_OWNER: 'window' | 'main' | undefined

/** Remove inherited pane identity so hooks and the CLI cannot attribute the chat to the host's launching pane; the seal keeps a worker's own handle. */
export const STRUCTURED_CHILD_ENV_TO_DELETE: readonly string[] = [
  'ORCA_PANE_KEY',
  'ORCA_TAB_ID',
  'ORCA_WORKTREE_ID',
  'ORCA_WORKSPACE_ID',
  'ORCA_TERMINAL_HANDLE',
  'ORCA_AGENT_LAUNCH_TOKEN',
  'FEISHU_APP_SECRET',
  'FEISHU_APP_ID',
  'FEISHU_ENCRYPT_KEY',
  'FEISHU_VERIFICATION_TOKEN',
  'LARK_APP_SECRET',
  'LARK_APP_ID',
  'LARK_ENCRYPT_KEY',
  'LARK_VERIFICATION_TOKEN',
  'TELEGRAM_BOT_TOKEN',
  ORCA_SCRUB_SAFE_PANE_ENV,
  ORCA_SCRUB_SAFE_LAUNCH_ENV,
  ...AGENT_PANE_HOOK_GATE_ENV_KEYS,
  ...AGENT_HOOK_RUNTIME_ENV_KEYS,
  // Orca's own layout path, as in terminals (build-mode-env.ts).
  // oxlint-disable-next-line unicorn/no-typeof-undefined -- undeclared outside dark builds; a bare read throws.
  ...(typeof ORCA_LAYOUT_OWNER !== 'undefined' && ORCA_LAYOUT_OWNER === 'main'
    ? LAYOUT_OWNER_ENV_KEYS
    : [])
]

export type StructuredChildCliAuthMode = 'bot' | 'workspace'

export type SealedStructuredSessionChild = {
  env: Record<string, string>
  /** Removed from what the child inherits, after `env` is laid over it. */
  envToDelete: string[]
  /** Reapply session identity when agents rebuild command env. Exclude the child-only spawn token and PATH, which would freeze login-shell restoration; Codex core already inherits PATH. */
  commandEnv: Record<string, string>
}

function scrubEnvCaseVariants(env: Record<string, string>, canonicalKey: string): void {
  const upper = canonicalKey.toUpperCase()
  for (const key of Object.keys(env)) {
    if (key !== canonicalKey && key.toUpperCase() === upper) {
      delete env[key]
    }
  }
}

function collectEnvCaseVariants(
  env: Readonly<Record<string, string | undefined>>,
  canonicalKey: string,
  includeCanonical: boolean
): string[] {
  const upper = canonicalKey.toUpperCase()
  const out: string[] = []
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === upper && (includeCanonical || key !== canonicalKey)) {
      out.push(key)
    }
  }
  return out
}

function isDynamicPelagoSecretEnvKey(key: string): boolean {
  const upper = key.toUpperCase()
  return (
    upper.startsWith('PELAGO_IM_') ||
    upper.startsWith('ORCA_IM_') ||
    upper.startsWith('PELAGO_A2A_') ||
    upper.startsWith('ORCA_A2A_')
  )
}

function collectDynamicImEnvKeys(env: Readonly<Record<string, string | undefined>>): string[] {
  const out: string[] = []
  for (const key of Object.keys(env)) {
    if (isDynamicPelagoSecretEnvKey(key)) {
      out.push(key)
    }
  }
  return out
}

function stripPrefixedImEnv(env: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    if (!isDynamicPelagoSecretEnvKey(key)) {
      out[key] = value
    }
  }
  return out
}

/** Strip the inherited keys composition names; sealed identity keys survive. Put cliRuntimeCommand's directory behind this app's CLI so the Node launcher finds its runtime. */
export function sealStructuredSessionChild(input: {
  sessionId: string
  spawnToken: string
  env: Record<string, string>
  inheritedEnvToDelete: readonly string[]
  cliRuntimeCommand?: string
  /** Fail-closed default `'bot'`; only positively verified non-employee workspace chats pass `'workspace'`. */
  cliAuthMode?: StructuredChildCliAuthMode
}): SealedStructuredSessionChild {
  // Why: pair before naming the child so this app's CLI dir stays ahead of a runtime dir holding another `orca`.
  const cleanInput = stripPrefixedImEnv(input.env)
  const paired = input.cliRuntimeCommand
    ? withCliRuntimeOnPath(input.cliRuntimeCommand, cleanInput, { platform: process.platform })
    : cleanInput
  const identity = childIdentity(input.sessionId, paired, input.cliAuthMode ?? 'bot')
  const named = new Set([...Object.keys(identity.commandEnv), ORCA_AGENT_SESSION_SPAWN_TOKEN_ENV])
  const deleteList = [
    ...new Set([
      ...input.inheritedEnvToDelete,
      ...identity.extraEnvToDelete,
      ...collectDynamicImEnvKeys(process.env)
    ])
  ]
  return {
    env: { ...identity.env, [ORCA_AGENT_SESSION_SPAWN_TOKEN_ENV]: input.spawnToken },
    envToDelete: deleteList.filter((key) => !named.has(key)),
    commandEnv: identity.commandEnv
  }
}

/** Async counterpart to sealStructuredSessionChild, keeping runtime PATH pairing off the main thread. */
export async function sealStructuredSessionChildAsync(input: {
  sessionId: string
  spawnToken: string
  env: Record<string, string>
  inheritedEnvToDelete: readonly string[]
  cliRuntimeCommand?: string
  /** Fail-closed default `'bot'`; only positively verified non-employee workspace chats pass `'workspace'`. */
  cliAuthMode?: StructuredChildCliAuthMode
}): Promise<SealedStructuredSessionChild> {
  const cleanInput = stripPrefixedImEnv(input.env)
  const paired = input.cliRuntimeCommand
    ? await withCliRuntimeOnPathAsync(input.cliRuntimeCommand, cleanInput, {
        platform: process.platform
      })
    : cleanInput
  const identity = childIdentity(input.sessionId, paired, input.cliAuthMode ?? 'bot')
  const named = new Set([...Object.keys(identity.commandEnv), ORCA_AGENT_SESSION_SPAWN_TOKEN_ENV])
  const deleteList = [
    ...new Set([
      ...input.inheritedEnvToDelete,
      ...identity.extraEnvToDelete,
      ...collectDynamicImEnvKeys(process.env)
    ])
  ]
  return {
    env: { ...identity.env, [ORCA_AGENT_SESSION_SPAWN_TOKEN_ENV]: input.spawnToken },
    envToDelete: deleteList.filter((key) => !named.has(key)),
    commandEnv: identity.commandEnv
  }
}

function childIdentity(
  sessionId: string,
  childEnv: Record<string, string>,
  cliAuthMode: StructuredChildCliAuthMode
): { env: Record<string, string>; commandEnv: Record<string, string>; extraEnvToDelete: string[] } {
  const identity = resolveStructuredWorkerIdentityForSession(sessionId, null)
  const effectiveCliAuthMode: StructuredChildCliAuthMode =
    identity !== null || isBotGroupMemberSession(sessionId) ? 'bot' : cliAuthMode
  const named: Record<string, string> = {
    ...(identity ? { ORCA_TERMINAL_HANDLE: identity.handle } : {}),
    [ORCA_AGENT_SESSION_ID_ENV]: sessionId,
    [ORCA_STRUCTURED_SESSION_ENV]: '1'
  }
  const env = { ...childEnv, ...named }
  const cli = applyThisAppCli(env, sessionId, effectiveCliAuthMode)
  return {
    env,
    commandEnv: { ...named, ...cli.commandEnv },
    extraEnvToDelete: cli.extraEnvToDelete
  }
}

/** Dedicated fail-closed profile path (guaranteed devoid of owner authToken) when bot-cli provisioning fails. */
export function getBotCliDeniedProfileDir(userDataPath: string): string {
  return join(userDataPath, 'bot-cli-sessions', '_denied')
}

/** Without an installed app environment, no user-data root is known; inventing one would write the CLI shim into the wrong directory. */
function applyThisAppCli(
  env: Record<string, string>,
  sessionId: string | null,
  cliAuthMode: StructuredChildCliAuthMode = 'bot'
): { commandEnv: Record<string, string>; extraEnvToDelete: string[] } {
  delete env.ORCA_CLI_COMMAND
  scrubEnvCaseVariants(env, 'ORCA_CLI_COMMAND')
  if (!hasAppEnvironment()) {
    return { commandEnv: {}, extraEnvToDelete: [] }
  }
  const app = getAppEnvironment()
  const userDataPath = app.getPath('userData')
  const isPackaged = app.isPackaged()
  scrubEnvCaseVariants(env, 'ORCA_USER_DATA_PATH')
  scrubEnvCaseVariants(env, RUNTIME_SOURCE_PROFILE_PATH_ENV)
  const extraEnvToDelete: string[] = [
    ...collectEnvCaseVariants(process.env, 'ORCA_USER_DATA_PATH', false),
    ...collectEnvCaseVariants(process.env, 'ORCA_CLI_COMMAND', false)
  ]
  const set: Record<string, string> = {}
  const botCliProfile =
    cliAuthMode === 'workspace'
      ? provisionWorkspaceCliRuntimeProfile(userDataPath)
      : provisionBotCliRuntimeProfile(userDataPath, sessionId)
  // Fail closed: EVERY structured session uses an isolated bot-cli profile (never host userDataPath).
  // When provisioning fails, pin ORCA_USER_DATA_PATH to an empty denied directory so CLI metadata
  // lookup never falls back to %APPDATA%\orca (owner token).
  const runtimeUserDataPath = botCliProfile
    ? botCliProfile.profileDir
    : getBotCliDeniedProfileDir(userDataPath)
  set.ORCA_USER_DATA_PATH = runtimeUserDataPath
  if (botCliProfile && env[RUNTIME_SOURCE_PROFILE_PATH_ENV]) {
    set[RUNTIME_SOURCE_PROFILE_PATH_ENV] = botCliProfile.profileDir
    extraEnvToDelete.push(
      ...collectEnvCaseVariants(process.env, RUNTIME_SOURCE_PROFILE_PATH_ENV, false)
    )
  } else {
    delete env[RUNTIME_SOURCE_PROFILE_PATH_ENV]
    extraEnvToDelete.push(
      RUNTIME_SOURCE_PROFILE_PATH_ENV,
      ...collectEnvCaseVariants(process.env, RUNTIME_SOURCE_PROFILE_PATH_ENV, true)
    )
  }
  for (const key of REMOTE_RUNTIME_SELECTOR_ENV_KEYS) {
    set[key] = ''
  }
  Object.assign(env, set)
  const launcher = prependOrcaCliDirToChildPath(env, {
    isPackaged,
    userDataPath,
    runtimeUserDataPath,
    resourcesPath: process.resourcesPath ?? null
  })
  if (launcher) {
    set.ORCA_CLI_COMMAND = launcher
    env.ORCA_CLI_COMMAND = launcher
  } else {
    console.warn(
      "[structured-session] This app's CLI launcher did not resolve; the session's child has no ORCA_CLI_COMMAND."
    )
  }
  return { commandEnv: set, extraEnvToDelete }
}

/** A sealed child's environment without its caller identity; the structured marker stays, so
 *  Orca's CLI refuses to guess a caller rather than name another chat. */
export function withoutCallerIdentity(
  env: Readonly<Record<string, string>>,
  envToDelete: readonly string[]
): { env: Record<string, string>; envToDelete: string[] } {
  const kept = Object.fromEntries(
    Object.entries(env).filter(([key]) => !CALLER_IDENTITY_ENV.includes(key))
  )
  return { env: kept, envToDelete: [...new Set([...envToDelete, ...CALLER_IDENTITY_ENV])] }
}

/** A chat's seal with no caller, for a shared tool process that a non-chat spawn may start: it keeps
 *  this environment for every later chat, so it carries the marker and this app's CLI too. */
export function sealSharedToolProcessChild(
  env: Readonly<Record<string, string>>,
  envToDelete: readonly string[]
): { env: Record<string, string>; envToDelete: string[] } {
  const sealed: Record<string, string> = {
    ...stripPrefixedImEnv(env),
    [ORCA_STRUCTURED_SESSION_ENV]: '1'
  }
  const cli = applyThisAppCli(sealed, null)
  const keepKeys = new Set(Object.keys(cli.commandEnv))
  return withoutCallerIdentity(
    sealed,
    [
      ...envToDelete,
      ...STRUCTURED_CHILD_ENV_TO_DELETE,
      ...cli.extraEnvToDelete,
      ...collectDynamicImEnvKeys(process.env)
    ].filter((key) => !keepKeys.has(key))
  )
}
