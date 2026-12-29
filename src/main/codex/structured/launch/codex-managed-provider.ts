// A Codex chat on a model of the Model Routing Center: Codex is told of the gateway as a provider of its own.
import {
  isModelFabricLaunchEnv,
  PELAGO_MODEL_FABRIC_MODEL_ENV
} from '../../../model-fabric/model-fabric-harness-env'
import type { StructuredAgentLaunchResolver } from '../../../runtime/agent-session/launch/structured-agent-launch-composition'
import type { CodexStructuredLaunch } from '../session-lifecycle/codex-structured-session-state'

/** Its id in Codex's configuration; a saved thread keeps it. */
export const CODEX_MANAGED_PROVIDER_ID = 'pelago'

export type ManagedLaunch = Pick<CodexStructuredLaunch, 'args' | 'env' | 'model' | 'modelProvider'>

const toldModels = new Set<string>()

/** Codex remarks on a model that is not in its own list, and on a chat that changed its model. Both are the
 *  owner's choice in Pelago, where the chat already shows them. */
export function isRemarkOnManagedModel(text: string): boolean {
  const model =
    /^Model metadata for `([^`]+)` not found\b/.exec(text)?.[1] ??
    /^This session was recorded with model `[^`]+` but is resuming with `([^`]+)`/.exec(text)?.[1]
  return model !== undefined && toldModels.has(model)
}

/**
 * Codex 0.180 no longer reads OPENAI_BASE_URL and asks its own login instead, so the address goes in as a
 * provider table. Its key stays in the environment; it needs no Codex login and touches none.
 */
export function withManagedCodexProvider<L extends ManagedLaunch>(
  resolveLaunch: StructuredAgentLaunchResolver<L>
): StructuredAgentLaunchResolver<L> {
  return async (request) => {
    const launch = await resolveLaunch(request)
    const baseUrl = launch.env?.OPENAI_BASE_URL
    if (!isModelFabricLaunchEnv(launch.env) || !baseUrl) {
      return launch
    }
    const provider = [
      'name="Pelago"',
      `base_url=${JSON.stringify(baseUrl)}`,
      'env_key="OPENAI_API_KEY"',
      'wire_api="responses"'
    ].join(',')
    const overrides = [
      '-c',
      `model_providers.${CODEX_MANAGED_PROVIDER_ID}={${provider}}`,
      '-c',
      `model_provider=${CODEX_MANAGED_PROVIDER_ID}`
    ]
    // After the user's own arguments, so that none of them names another provider.
    const at = launch.args.lastIndexOf('app-server')
    const args =
      at === -1
        ? [...launch.args, ...overrides]
        : [...launch.args.slice(0, at), ...overrides, ...launch.args.slice(at)]
    // Without its name Codex takes its own newest model for it: the wrong identity, and tools in a form made
    // for that one.
    const model = launch.env?.[PELAGO_MODEL_FABRIC_MODEL_ENV]
    if (model) {
      toldModels.add(model)
    }
    return {
      ...launch,
      args,
      modelProvider: CODEX_MANAGED_PROVIDER_ID,
      ...(model ? { model } : {})
    }
  }
}
