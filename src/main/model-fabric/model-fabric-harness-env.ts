// Per-child harness environment overlays for Model Fabric sessions (zero global dotfile mutation).
import type { BotAgent } from '../../shared/bots/bot-agent-ids'
import {
  getHarnessByokCapability,
  isHarnessCompatibleWithProtocol
} from '../../shared/model-fabric/model-fabric-harness-capabilities'
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import { withLoopbackNoProxy } from '../mcp-servers/session-mcp-tools'

export const PELAGO_MODEL_FABRIC_MANAGED_ENV = 'PELAGO_MODEL_FABRIC_MANAGED'
/** The model of the Model Routing Center a program was started for, by the name it is told. */
export const PELAGO_MODEL_FABRIC_MODEL_ENV = 'PELAGO_MODEL_FABRIC_MODEL'
/** The Model Routing Center provider (or route group) id a program was started for. */
export const PELAGO_MODEL_FABRIC_PROVIDER_ENV = 'PELAGO_MODEL_FABRIC_PROVIDER'

const CLAUDE_CONFLICTING_ENV_VARS: readonly string[] = [
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'AWS_BEARER_TOKEN_BEDROCK',
  'ANTHROPIC_CUSTOM_HEADERS',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'ANTHROPIC_MODEL',
  'ANTHROPIC_SMALL_FAST_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL'
]

const CODEX_CONFLICTING_ENV_VARS: readonly string[] = [
  'OPENAI_API_BASE',
  'CODEX_API_KEY',
  'OPENAI_ORG_ID',
  'OPENAI_PROJECT'
]

const ANTIGRAVITY_CONFLICTING_ENV_VARS: readonly string[] = [
  'GOOGLE_API_KEY',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'GOOGLE_CLOUD_PROJECT',
  'GOOGLE_CLOUD_LOCATION',
  'GOOGLE_CLOUD_QUOTA_PROJECT',
  'CLOUDSDK_CORE_PROJECT',
  'GCLOUD_PROJECT',
  'AGY_ADC_AUTH',
  'AGY_ACCOUNT',
  'AGY_LLM_GATEWAY_URL',
  'AGY_LLM_GATEWAY_TOKEN',
  'AGY_LLM_GATEWAY_API_KEY'
]

export type SessionModelFabricLaunchEnv = {
  env: Record<string, string>
  /** Keys removed from `inheritedEnvToDelete` so harness sanitizers do not strip the loopback token. */
  envToKeep: readonly string[]
  /** Inherited keys explicitly deleted so conflicting OAuth/token vars are not sent alongside ours. */
  envToDelete: readonly string[]
  /** Called if child launch sealing/admission fails so the ephemeral token is immediately revoked. */
  onRejected: () => void
}

export function isModelFabricLaunchEnv(env: Readonly<Record<string, string>> | undefined): boolean {
  return env?.[PELAGO_MODEL_FABRIC_MANAGED_ENV] === '1'
}

export function assertHarnessSupportsManagedProtocol(
  agent: BotAgent,
  protocol: ModelFabricProtocol
): void {
  const cap = getHarnessByokCapability(agent)
  if (cap.byokMode !== 'managed' || !isHarnessCompatibleWithProtocol(agent, protocol)) {
    throw new Error(`Harness "${agent}" does not support protocol "${protocol}".`)
  }
}

/** Builds isolated loopback env variables for a single child session without touching user dotfiles. */
export function buildHarnessModelFabricEnv(params: {
  agent: BotAgent
  upstreamProtocol: ModelFabricProtocol
  gatewayBaseUrl: string
  token: string
  providerId?: string
  modelId?: string
  onRejected: () => void
}): SessionModelFabricLaunchEnv {
  const { agent, upstreamProtocol, gatewayBaseUrl, token, onRejected } = params
  const cap = getHarnessByokCapability(agent)
  if (cap.byokMode !== 'managed') {
    throw new Error(
      `Harness "${agent}" is native-only (${cap.reason}) and does not support custom Model Routing Center endpoints.`
    )
  }
  if (!isHarnessCompatibleWithProtocol(agent, upstreamProtocol)) {
    throw new Error(
      `Harness "${agent}" (${cap.wireProtocol}) cannot bridge to upstream protocol "${upstreamProtocol}".`
    )
  }

  const openaiBase = `${gatewayBaseUrl}/v1`
  switch (agent) {
    case 'claude': {
      const env = {
        ANTHROPIC_BASE_URL: gatewayBaseUrl,
        ANTHROPIC_API_KEY: token,
        [PELAGO_MODEL_FABRIC_MANAGED_ENV]: '1'
      }
      return {
        env,
        envToKeep: [...Object.keys(env), 'NO_PROXY', 'no_proxy'],
        envToDelete: CLAUDE_CONFLICTING_ENV_VARS,
        onRejected
      }
    }
    case 'codex': {
      const env = {
        OPENAI_BASE_URL: openaiBase,
        OPENAI_API_KEY: token,
        [PELAGO_MODEL_FABRIC_MANAGED_ENV]: '1',
        ...(params.providerId ? { [PELAGO_MODEL_FABRIC_PROVIDER_ENV]: params.providerId } : {}),
        ...(params.modelId ? { [PELAGO_MODEL_FABRIC_MODEL_ENV]: params.modelId } : {})
      }
      return {
        env,
        envToKeep: [...Object.keys(env), 'NO_PROXY', 'no_proxy'],
        envToDelete: CODEX_CONFLICTING_ENV_VARS,
        onRejected
      }
    }
    case 'antigravity': {
      const env = {
        GOOGLE_GEMINI_BASE_URL: gatewayBaseUrl,
        GEMINI_API_KEY: token,
        [PELAGO_MODEL_FABRIC_MANAGED_ENV]: '1'
      }
      return {
        env,
        envToKeep: [...Object.keys(env), 'NO_PROXY', 'no_proxy'],
        envToDelete: ANTIGRAVITY_CONFLICTING_ENV_VARS,
        onRejected
      }
    }
    default: {
      throw new Error(`Harness "${agent}" is not managed by Model Routing Center.`)
    }
  }
}

/** Applies `overlay` onto child `env` and `inheritedEnvToDelete` with loopback NO_PROXY & win32 case-folding. */
export function applyModelFabricEnvOverlay(
  env: Record<string, string> | undefined,
  inheritedEnvToDelete: readonly string[],
  overlay: Pick<SessionModelFabricLaunchEnv, 'env' | 'envToKeep' | 'envToDelete'>,
  platform: NodeJS.Platform = process.platform
): { env: Record<string, string>; inheritedEnvToDelete: string[] } {
  const norm = (k: string) => (platform === 'win32' ? k.toUpperCase() : k)
  const keepSet = new Set([...overlay.envToKeep, 'NO_PROXY', 'no_proxy'].map(norm))
  const deleteSet = new Set(overlay.envToDelete.map(norm))
  const overwriteSet = new Set(Object.keys(overlay.env).map(norm))

  const nextEnv: Record<string, string> = {}
  if (env) {
    for (const [k, v] of Object.entries(env)) {
      const nk = norm(k)
      if (!deleteSet.has(nk) && !overwriteSet.has(nk)) {
        nextEnv[k] = v
      }
    }
  }
  Object.assign(nextEnv, overlay.env)
  // Strip any differently cased NO_PROXY twins on win32 before merging loopback bypass.
  const noProxySeed: Record<string, string> = {}
  for (const [k, v] of Object.entries(nextEnv)) {
    if (k.toLowerCase() === 'no_proxy') {
      const targetKey = k === 'NO_PROXY' ? 'NO_PROXY' : 'no_proxy'
      noProxySeed[targetKey] = noProxySeed[targetKey] ? `${noProxySeed[targetKey]},${v}` : v
      if (platform === 'win32' && k !== 'NO_PROXY') {
        delete nextEnv[k]
      }
    }
  }
  const withBypass = withLoopbackNoProxy(noProxySeed)
  if (platform === 'win32') {
    nextEnv.NO_PROXY = withBypass.NO_PROXY
  } else {
    nextEnv.NO_PROXY = withBypass.NO_PROXY
    nextEnv.no_proxy = withBypass.no_proxy
  }

  const filteredDelete = inheritedEnvToDelete.filter((k) => !keepSet.has(norm(k)))
  const seenDelete = new Set(filteredDelete.map(norm))
  for (const k of overlay.envToDelete) {
    const nk = norm(k)
    if (!seenDelete.has(nk) && !keepSet.has(nk)) {
      seenDelete.add(nk)
      filteredDelete.push(k)
    }
  }
  return { env: nextEnv, inheritedEnvToDelete: filteredDelete }
}

/** Resolves an optional per-session Model Fabric overlay and revokes its grant if `seal` throws. */
export async function runWithModelFabricOverlay<T>(
  env: Record<string, string>,
  inheritedEnvToDelete: readonly string[],
  resolveOverlay: (() => Promise<SessionModelFabricLaunchEnv | null>) | undefined,
  seal: (
    merged: { env: Record<string, string>; inheritedEnvToDelete: readonly string[] },
    managed: boolean
  ) => Promise<T>
): Promise<T> {
  const overlay = resolveOverlay ? await resolveOverlay() : null
  const merged = overlay
    ? applyModelFabricEnvOverlay(env, inheritedEnvToDelete, overlay)
    : { env, inheritedEnvToDelete }
  try {
    return await seal(merged, overlay !== null)
  } catch (error) {
    overlay?.onRejected()
    throw error
  }
}
