// Isolated temporary `--gemini-dir` home for Antigravity look-around sessions.
// Keeps user MCP configs, hooks and `toolPermission: "always-proceed"` out of the run while keeping
// the employee's own sign-in method, selected saved account, or Model Routing Center loopback credentials.
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { resolveAntigravityChatAuthConfig } from '../../shared/agent-accounts/antigravity/antigravity-chat-auth-config'
import type { AgentSessionAccountHome } from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import {
  agentArgTerminatorIndex,
  removeAgentArgOption
} from '../../shared/agent-session/options/launch/agent-session-option-agent-args'
import { ANTIGRAVITY_ACP_HOME } from '../../shared/agent-session/lifecycle/provider-handles/antigravity-session-origin'
import { copyPath } from '../../shared/copy-path'
import type { AcpAccountBinding } from '../acp/launch/acp-account-binding'
import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'
import { acpRunFolder } from '../acp/launch/acp-private-temp'
import type { AcpStructuredLaunch } from '../acp/launch/acp-structured-launch-resolution'
import type { StructuredAgentSessionLogger } from '../native-chat/agent-session-wire/host/structured-agent-session-logger'
import type { StructuredAgentLaunchPartResolver } from '../runtime/agent-session/launch/structured-agent-launch-composition'
import { copyAgyLoginIntoOrcaHome } from './agy-login-copy'
import { prepareAntigravityOverrideAuth } from './antigravity-agy-orca-home'
import { writeAntigravityChatSettings } from './antigravity-chat-account'
import { savedChatAuthOverridesAgyHost } from './antigravity-chat-route'
import { antigravityUserHome } from './antigravity-chat-user-skills'
import { isAntigravityHostAccountHome } from './antigravity-host-acp'
import { restoreSelectedAntigravityAccount } from './native-account-launch'

const GEMINI_HOME_OPTIONS = [
  '--gemini-dir',
  '--gemini_dir',
  '-gemini-dir',
  '-gemini_dir',
  '--app-data-dir',
  '--app_data_dir',
  '-app-data-dir',
  '-app_data_dir'
] as const

const KEYRING_UNAVAILABLE_MARKER = join('cache', 'antigravity-keyring-unavailable')

function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ENOTDIR')
  )
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Extracts only non-permission auth/provider keys from agy's own settings.json; drops toolPermission, hooks and MCP. */
async function readSafeHostAuthSettings(
  userHome: string
): Promise<{ settings: Record<string, unknown>; usesGoogle: boolean } | null> {
  const file = join(userHome, '.gemini', 'antigravity-cli', 'settings.json')
  const raw = await readFile(file, 'utf8').catch(() => null)
  if (raw === null) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw.replace(/^\uFEFF/, ''))
    if (!isPlainRecord(parsed)) {
      return null
    }
    const safe: Record<string, unknown> = {}
    if (isPlainRecord(parsed.auth)) {
      safe.auth = parsed.auth
    }
    if (isPlainRecord(parsed.gcp)) {
      safe.gcp = parsed.gcp
    }
    if (parsed.modelProvider !== undefined && parsed.modelProvider !== null) {
      safe.modelProvider = parsed.modelProvider
    }
    if (Object.keys(safe).length === 0) {
      return null
    }
    const authType = isPlainRecord(safe.auth) && typeof safe.auth.type === 'string' ? safe.auth.type : undefined
    const usesGoogle =
      !('modelProvider' in safe) &&
      (authType === undefined || authType === 'oauth-personal' || authType === 'oauth-business')
    return { settings: safe, usesGoogle }
  } catch {
    return null
  }
}

async function copyKeyringFallbackMarker(homeDir: string, userHome: string): Promise<void> {
  const source = join(userHome, '.gemini', 'antigravity-cli', KEYRING_UNAVAILABLE_MARKER)
  const target = join(homeDir, ANTIGRAVITY_ACP_HOME, KEYRING_UNAVAILABLE_MARKER)
  await copyPath(source, target, { preserveTimestamps: true, dereference: true }).catch((error) => {
    if (!isMissing(error)) {
      throw error
    }
  })
}

function withIsolatedHomeArgs(args: readonly string[], homeDir: string): string[] {
  const kept = removeAgentArgOption('antigravity', args, GEMINI_HOME_OPTIONS, undefined, 'required')
  kept.splice(
    agentArgTerminatorIndex('antigravity', kept),
    0,
    '--gemini-dir',
    homeDir,
    '--app-data-dir',
    ANTIGRAVITY_ACP_HOME
  )
  return kept
}

function antigravityReadOnlyAccount(input: {
  homeDir: string
  sourceAccountHome: AgentSessionAccountHome
  modelFabricManaged: boolean
}): AcpAccountBinding {
  const { homeDir, sourceAccountHome, modelFabricManaged } = input
  return {
    pin: { accountHomeVariable: 'GEMINI_HOME' },
    resolve: async () => ({ variable: 'GEMINI_HOME', path: homeDir }),
    environment: (_home, env) => env,
    prepare: async (env, config, assertCurrent, purpose = 'chat') => {
      await mkdir(join(homeDir, ANTIGRAVITY_ACP_HOME), { recursive: true, mode: 0o700 })
      // Empty config dir ensures agy never loads ~/.gemini/config/{mcp_config,hooks}.json.
      await mkdir(join(homeDir, 'config'), { recursive: true, mode: 0o700 })
      const user = antigravityUserHome(env)
      if (modelFabricManaged) {
        await writeAntigravityChatSettings(homeDir, { method: 'gemini-api-key' }, env, assertCurrent)
        return undefined
      }
      const auth = resolveAntigravityChatAuthConfig(config)
      if (auth.method === 'gemini-api-key' || auth.method === 'agent-platform') {
        await prepareAntigravityOverrideAuth(env, auth, purpose)
        await writeAntigravityChatSettings(homeDir, auth, env, assertCurrent)
        await copyAgyLoginIntoOrcaHome(homeDir, user, false)
        return undefined
      }
      let usesGoogle = true
      if (isAntigravityHostAccountHome(sourceAccountHome) && !savedChatAuthOverridesAgyHost(auth)) {
        const hostAuth = await readSafeHostAuthSettings(user)
        if (hostAuth) {
          usesGoogle = hostAuth.usesGoogle
          await writeFile(
            join(homeDir, ANTIGRAVITY_ACP_HOME, 'settings.json'),
            JSON.stringify(hostAuth.settings),
            { mode: 0o600 }
          )
        } else {
          await writeAntigravityChatSettings(homeDir, auth, env, assertCurrent)
        }
      } else {
        await writeAntigravityChatSettings(homeDir, auth, env, assertCurrent)
      }
      if (!usesGoogle) {
        return undefined
      }
      const login = await restoreSelectedAntigravityAccount(env)
      await copyAgyLoginIntoOrcaHome(homeDir, user, true)
      await copyKeyringFallbackMarker(homeDir, user)
      return login
    }
  }
}

/** Wraps an Antigravity launch so look-around runs execute in a clean temporary `--gemini-dir` on
 *  a dedicated process, isolated from user MCP configs, hooks, and shared pools. Memory tidy-up
 *  (`reply-only` / `toolFree`) keeps its original launch path unchanged. */
export function withAntigravityReadOnlyHome(
  deps: { dataDirectory: string; logger?: StructuredAgentSessionLogger },
  agentSpec: Pick<AcpLaunchSpec, 'agent'>,
  part: StructuredAgentLaunchPartResolver<AcpStructuredLaunch>
): StructuredAgentLaunchPartResolver<AcpStructuredLaunch> {
  if (agentSpec.agent !== 'antigravity') {
    return part
  }
  return async (basis, identity) => {
    if (basis.readOnly !== 'look-around' || basis.toolFree) {
      return part(basis, identity)
    }
    const folder = await acpRunFolder(join(deps.dataDirectory, 'antigravity-read-only'), deps.logger)
    try {
      const homeDir = await realpath(folder.path)
      const composed = await part(basis, identity)
      const { launch } = composed
      const baseSpec = launch.spec
      const isolatedSpec: AcpLaunchSpec = {
        ...baseSpec,
        // Never share the pooled normal-chat server or strip session caller identity.
        sharedServer: undefined,
        sharedToolProcess: undefined,
        authMethod: undefined,
        authMethodBeforeSession: undefined,
        args: (options) => withIsolatedHomeArgs(baseSpec.args(options), homeDir),
        account: antigravityReadOnlyAccount({
          homeDir,
          sourceAccountHome: launch.accountHome ?? basis.record.accountHome,
          modelFabricManaged: basis.modelFabricManaged === true
        })
      }
      const previousRelease = launch.release
      const release = async (): Promise<void> => {
        try {
          await previousRelease?.()
        } finally {
          await folder.remove()
        }
      }
      const prefixCount = launch.prefixArgs.length
      const updatedArgs = [
        ...launch.prefixArgs,
        ...withIsolatedHomeArgs(launch.args.slice(prefixCount), homeDir)
      ]
      return {
        ...composed,
        launch: {
          ...launch,
          spec: isolatedSpec,
          args: updatedArgs,
          ownOutputDir: join(homeDir, ANTIGRAVITY_ACP_HOME, 'brain'),
          release
        }
      }
    } catch (error) {
      await folder.remove()
      throw error
    }
  }
}
