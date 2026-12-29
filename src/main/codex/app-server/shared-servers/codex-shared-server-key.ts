import { createHash, randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'
import {
  ORCA_AGENT_SESSION_ID_ENV,
  ORCA_AGENT_SESSION_SPAWN_TOKEN_ENV
} from '../../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import {
  LEGACY_NATIVE_CHAT_VISUALS_DIR_ENV,
  NATIVE_CHAT_SCRATCH_DIR_ENV
} from '../../../native-chat/conversation-files/native-chat-visuals-delivery'
import { compareAppVersions } from '../../../../shared/app-lifecycle/identity/app-version'
import { parseCodexCliVersion } from '../../../../shared/agent-launch/startup/codex-cli-installation'
import type { CodexAppServerLaunch } from '../codex-app-server-connection'
import { parseTomlKeyPath } from '../../configuration/toml/config-toml-key-path'

const THREAD_UNLOAD_DELAY = 'thread_unload_delay_secs'
const MODEL_CATALOG_JSON_KEY = 'model_catalog_json'

/** Per-chat keys: each thread gets them through shell_environment_policy.set, never the shared env. */
const PER_CHAT_ENV_KEYS = [
  ORCA_AGENT_SESSION_ID_ENV,
  ORCA_AGENT_SESSION_SPAWN_TOKEN_ENV,
  'ORCA_TERMINAL_HANDLE',
  NATIVE_CHAT_SCRATCH_DIR_ENV,
  LEGACY_NATIVE_CHAT_VISUALS_DIR_ENV
] as const

export type CodexSharedServerSpec = {
  key: string
  launch: CodexAppServerLaunch
  /** This chat's own identity values, set on each of its threads' commands instead. */
  chatEnv: Readonly<Record<string, string>>
}

/** Drain generation: the version this launch's `codex --version` reported, plus the mtimes of the
 *  command, any absolute path in args, and any absolute `model_catalog_json` file it names,
 *  so an upgraded Codex or rewritten catalog gets new servers. */
async function launchGeneration(
  launch: CodexAppServerLaunch,
  codexVersion: string | null,
  modelCatalogPath: string | null
): Promise<unknown[]> {
  const paths = [
    launch.command,
    ...launch.args,
    ...(modelCatalogPath && isAbsolute(modelCatalogPath) ? [modelCatalogPath] : [])
  ].filter((part) => isAbsolute(part))
  const mtimes = await Promise.all(
    paths.map(async (path) => {
      try {
        return (await stat(path)).mtimeMs
      } catch {
        return null
      }
    })
  )
  // Without a version an upgrade can't be told apart (a PATH shim's target changes, its mtime
  // doesn't): never share, so a chat can't be leased a server still running the old binary.
  return codexVersion === null ? [randomUUID()] : [codexVersion, ...mtimes]
}

/** Chats share a server only when the binary, flags, account home, base env and skill roots match. */
export async function codexSharedServerSpec(
  launch: CodexAppServerLaunch,
  skillRoots: readonly string[],
  codexVersion: string | null = null
): Promise<CodexSharedServerSpec> {
  const configs = configValues(launch.args)
  const modelCatalogPath = effectiveModelCatalogPath(configs)
  const generation = await launchGeneration(launch, codexVersion, modelCatalogPath)
  const version = parseCodexCliVersion(codexVersion)
  // Codex otherwise keeps an idle unsubscribed writer beyond the resume retry budget.
  const args =
    version &&
    compareAppVersions(version, '0.154.0') >= 0 &&
    launch.args.at(-1) === 'app-server' &&
    !configs.some((value) => parseTomlKeyPath(value)?.segments[0] === THREAD_UNLOAD_DELAY)
      ? [...launch.args.slice(0, -1), '-c', `${THREAD_UNLOAD_DELAY}=0`, 'app-server']
      : launch.args
  // A --config value may be a path Codex resolves from its folder, so such a launch keeps its own.
  const cwd = configs.some((value) => !isFolderIndependentConfig(value))
    ? launch.cwd
    : sharedServerFolder(launch)
  const env = { ...launch.env }
  const chatEnv: Record<string, string> = {}
  for (const key of PER_CHAT_ENV_KEYS) {
    const value = env[key]
    if (typeof value === 'string') {
      chatEnv[key] = value
    }
    delete env[key]
  }
  const envToDelete = [...new Set([...(launch.envToDelete ?? []), ...PER_CHAT_ENV_KEYS])].sort()
  const key = createHash('sha256')
    .update(
      JSON.stringify({
        command: launch.command,
        generation,
        args,
        modelCatalogPath,
        env: Object.entries(env).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        envToDelete,
        skillRoots,
        cwd
      })
    )
    .digest('hex')
  return {
    key,
    // Otherwise the stock CLI runs the same from any folder, and a worktree cwd would pin that
    // folder (Windows can't delete it) for every chat on the server.
    launch: { command: launch.command, args, cwd, env, envToDelete },
    chatEnv
  }
}

/** Codex reads `<folder>/.codex/config.toml` as project config unless that folder is CODEX_HOME,
 *  so a server started in home under another CODEX_HOME would load the user's ~/.codex twice. */
function sharedServerFolder(launch: CodexAppServerLaunch): string {
  const codexHome = launch.env?.CODEX_HOME
  return codexHome && isAbsolute(codexHome) && !launch.envToDelete?.includes('CODEX_HOME')
    ? codexHome
    : homedir()
}

function configValues(args: readonly string[]): string[] {
  return args.flatMap((arg, index) => {
    if (arg === '-c' || arg === '--config') {
      return [args[index + 1] ?? '']
    }
    const inline = /^(?:--config=|-c=?)(.+)$/.exec(arg)
    return inline ? [inline[1]!] : []
  })
}

const HOOK_STATE_OFF = /"((?:[^"\\]|\\.)*)"=\{enabled=false\}/g

function parseModelCatalogConfigPath(value: string): string | null {
  const parsedKey = parseTomlKeyPath(value)
  if (!parsedKey || parsedKey.segments.length !== 1 || parsedKey.segments[0] !== MODEL_CATALOG_JSON_KEY) {
    return null
  }
  const eq = value.indexOf('=')
  if (eq === -1) {
    return null
  }
  const raw = value.slice(eq + 1).trim()
  if (!raw) {
    return null
  }
  if (raw.startsWith('"') && raw.endsWith('"')) {
    try {
      const decoded: unknown = JSON.parse(raw)
      return typeof decoded === 'string' && decoded.length > 0 ? decoded : null
    } catch {
      return null
    }
  }
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2) {
    return raw.slice(1, -1)
  }
  return raw
}

function effectiveModelCatalogPath(configs: readonly string[]): string | null {
  let found: string | null = null
  for (const value of configs) {
    const path = parseModelCatalogConfigPath(value)
    if (path !== null) {
      found = path
    }
  }
  return found
}

function isFolderIndependentConfig(value: string): boolean {
  if (isOrcaHooksState(value)) {
    return true
  }
  const catalogPath = parseModelCatalogConfigPath(value)
  return catalogPath !== null && isAbsolute(catalogPath)
}

/** Orca's own hooks-off override (`hooks.state={"<absolute hooks.json>:<event>:<g>:<h>"=
 *  {enabled=false},…}`): every entry names a hooks.json by absolute path, so nothing in it
 *  depends on the folder. Any other hooks.state value counts as folder-sensitive. */
function isOrcaHooksState(value: string): boolean {
  const body = /^hooks\.state=\{(.+)\}$/.exec(value)?.[1]
  if (!body || body.replace(HOOK_STATE_OFF, '').replace(/,/g, '') !== '') {
    return false
  }
  return [...body.matchAll(HOOK_STATE_OFF)].every((match) => {
    let trustKey: string
    try {
      trustKey = JSON.parse(`"${match[1]}"`)
    } catch {
      return false
    }
    return isAbsolute(trustKey.split(':').slice(0, -3).join(':'))
  })
}
