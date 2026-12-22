// Sealed child-shell environment builder for Pelago Direct (strips BYOK keys, tokens & owner userData).
import {
  getAppEnvironment,
  hasAppEnvironment
} from '../../shared/app-lifecycle/app-environment'
import { BOT_TOOLS_TOKEN_ENV } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { RUNTIME_SOURCE_PROFILE_PATH_ENV } from '../../shared/remote-runtime/host-catalog/runtime-source-env'
import {
  getBotCliDeniedProfileDir,
  sealStructuredSessionChildAsync,
  STRUCTURED_CHILD_ENV_TO_DELETE
} from '../runtime/agent-session/environment/structured-session-child-env'

/** Kernel-guaranteed non-directory sentinel preventing child `orca` CLIs from falling back to owner userData. */
export const DIRECT_SHELL_DENIED_USER_DATA_PATH =
  process.platform === 'win32'
    ? '\\\\.\\NUL\\pelago-denied-user-data'
    : '/dev/null/pelago-denied-user-data'

function resolveDeniedUserDataPath(): string {
  if (hasAppEnvironment()) {
    try {
      const userDataPath = getAppEnvironment().getPath('userData')
      if (userDataPath) {
        return getBotCliDeniedProfileDir(userDataPath)
      }
    } catch {
      // Fall back to kernel-guaranteed non-directory sentinel below.
    }
  }
  return DIRECT_SHELL_DENIED_USER_DATA_PATH
}

/** Sensitive key/token env names scrubbed unconditionally from Pelago Direct child shells. */
export const BLOCKED_SECRET_ENV_NAMES = new Set([
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_CUSTOM_HEADERS',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'OPENAI_API_KEY',
  'AZURE_OPENAI_API_KEY',
  'CODEX_API_KEY',
  'OPENCODE_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'OPENROUTER_API_KEY',
  'DEEPSEEK_API_KEY',
  'DASHSCOPE_API_KEY',
  'MOONSHOT_API_KEY',
  'ZHIPU_API_KEY',
  'MINIMAX_API_KEY',
  'SILICONFLOW_API_KEY',
  'VOLCENGINE_API_KEY',
  'ARK_API_KEY',
  'GROQ_API_KEY',
  'XAI_API_KEY',
  'AWS_BEARER_TOKEN_BEDROCK',
  'PELAGO_MODEL_FABRIC_TOKEN',
  'ORCA_MODEL_FABRIC_TOKEN',
  'ORCA_BOT_TOOLS_TOKEN',
  'ORCA_MCP_TOKEN',
  'ORCA_AGENT_TEAMS_TOKEN',
  'ORCA_AGENT_SESSION_TOOL_TOKEN',
  'ORCA_PAIRING_CODE',
  'ORCA_REMOTE_PAIRING',
  'FEISHU_APP_SECRET',
  'FEISHU_APP_ID',
  'FEISHU_ENCRYPT_KEY',
  'FEISHU_VERIFICATION_TOKEN',
  'LARK_APP_SECRET',
  'LARK_APP_ID',
  'LARK_ENCRYPT_KEY',
  'LARK_VERIFICATION_TOKEN',
  'TELEGRAM_BOT_TOKEN',
  'BRAVE_API_KEY',
  'BRAVE_SEARCH_API_KEY',
  'TAVILY_API_KEY',
  'EXA_API_KEY',
  'SERPER_API_KEY',
  'BOCHA_API_KEY',
  'SEARXNG_API_KEY'
])

const BLOCKED_SECRET_ENV_PREFIXES = [
  'PELAGO_MODEL_FABRIC_',
  'ORCA_MODEL_FABRIC_',
  'PELAGO_IM_',
  'ORCA_IM_',
  'PELAGO_A2A_',
  'ORCA_A2A_',
  'PELAGO_WEB_SEARCH_',
  'AGY_LLM_GATEWAY_'
]

export function isBlockedSecretEnvName(key: string): boolean {
  const upper = key.toUpperCase()
  return (
    BLOCKED_SECRET_ENV_NAMES.has(upper) ||
    BLOCKED_SECRET_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix))
  )
}

export function matchesActiveSecret(
  val: string,
  shortSecrets: readonly string[],
  longSecrets: readonly string[]
): boolean {
  const trimmed = val.trim()
  if (shortSecrets.some((sec) => trimmed === sec)) {
    return true
  }
  return longSecrets.some((sec) => val.includes(sec))
}

export function dedupeWin32EnvKeys(
  env: Record<string, string>,
  extraDeleteUpper: ReadonlySet<string>,
  allowVaultInjectedUpper?: ReadonlySet<string>
): Record<string, string> {
  if (process.platform !== 'win32') {
    for (const key of Object.keys(env)) {
      const trimmed = key.trim()
      const upper = trimmed.toUpperCase()
      if (
        trimmed !== key ||
        /\p{Cc}/u.test(key) ||
        extraDeleteUpper.has(upper) ||
        (isBlockedSecretEnvName(trimmed) && !allowVaultInjectedUpper?.has(upper))
      ) {
        delete env[key]
      }
    }
    return env
  }
  const seen = new Map<string, string>()
  const out: Record<string, string> = {}
  for (const [key, val] of Object.entries(env)) {
    const trimmed = key.trim()
    const upper = trimmed.toUpperCase()
    if (
      trimmed !== key ||
      /\p{Cc}/u.test(key) ||
      extraDeleteUpper.has(upper) ||
      (isBlockedSecretEnvName(trimmed) && !allowVaultInjectedUpper?.has(upper))
    ) {
      continue
    }
    const prev = seen.get(upper)
    if (prev !== undefined) {
      delete out[prev]
    }
    seen.set(upper, key)
    out[key] = val
  }
  return out
}

/** Builds a clean child env free of pane hooks, gateway tokens, vendor keys & active vault secrets.
 *  Exposes `ORCA_BOT_TOOLS_TOKEN` ONLY when explicitly passed for a bot session (never inherited).
 *  Fails closed on `ORCA_USER_DATA_PATH` using a deny sentinel whenever `spawnToken` is absent or
 *  bot-CLI profile provisioning fails so child CLIs never fall back to the owner userData directory. */
export async function buildSealedDirectShellEnv(args: {
  sessionId: string
  spawnToken?: string
  botToolsToken?: string
  baseEnv?: Readonly<Record<string, string | undefined>>
  vaultSecrets?: readonly string[]
}): Promise<Record<string, string>> {
  const source = args.baseEnv ?? process.env
  const normalizedSecrets = (args.vaultSecrets ?? [])
    .map((s) => s.trim())
    .filter((s) => s.length >= 3)
  const shortSecrets = normalizedSecrets.filter((s) => s.length < 6)
  const longSecrets = normalizedSecrets.filter((s) => s.length >= 6)
  const deleteNames = new Set(STRUCTURED_CHILD_ENV_TO_DELETE.map((k) => k.toUpperCase()))
  const clean: Record<string, string> = {}

  for (const [key, val] of Object.entries(source)) {
    if (typeof val !== 'string') {
      continue
    }
    if (deleteNames.has(key.toUpperCase()) || isBlockedSecretEnvName(key)) {
      continue
    }
    if (matchesActiveSecret(val, shortSecrets, longSecrets)) {
      continue
    }
    clean[key] = val
  }

  let sealedEnv: Record<string, string>
  if (args.spawnToken) {
    const sealed = await sealStructuredSessionChildAsync({
      sessionId: args.sessionId,
      spawnToken: args.spawnToken,
      env: clean,
      inheritedEnvToDelete: STRUCTURED_CHILD_ENV_TO_DELETE
    })
    const sealedDeletes = new Set(sealed.envToDelete.map((k) => k.toUpperCase()))
    sealedEnv = dedupeWin32EnvKeys(sealed.env, sealedDeletes)
    if (!sealedEnv.ORCA_USER_DATA_PATH) {
      sealedEnv.ORCA_USER_DATA_PATH = resolveDeniedUserDataPath()
      delete sealedEnv[RUNTIME_SOURCE_PROFILE_PATH_ENV]
    }
  } else {
    const unsealedDeletes = new Set([
      ...deleteNames,
      'ORCA_USER_DATA_PATH',
      'ORCA_CLI_COMMAND',
      RUNTIME_SOURCE_PROFILE_PATH_ENV.toUpperCase()
    ])
    sealedEnv = dedupeWin32EnvKeys(clean, unsealedDeletes)
    sealedEnv.ORCA_USER_DATA_PATH = resolveDeniedUserDataPath()
  }
  const sessionBotToken = args.botToolsToken?.trim() || undefined
  if (sessionBotToken) {
    sealedEnv[BOT_TOOLS_TOKEN_ENV] = sessionBotToken
  }
  return sealedEnv
}
