// A Codex chat on a model of the Model Routing Center: Codex is told of the gateway as a provider of its own.
import {
  isModelFabricLaunchEnv,
  PELAGO_MODEL_FABRIC_MODEL_ENV,
  PELAGO_MODEL_FABRIC_PROVIDER_ENV
} from '../../../model-fabric/model-fabric-harness-env'
import type { StructuredAgentSessionLogger } from '../../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import { resolveProviderChildEnv } from '../../../provider-process/provider-process-launch'
import type { StructuredAgentLaunchResolver } from '../../../runtime/agent-session/launch/structured-agent-launch-composition'
import type { CodexStructuredLaunch } from '../session-lifecycle/codex-structured-session-state'
import type { CodexManagedModelStore } from './codex-managed-model-catalog'
import {
  prepareVerifiedCodexManagedCatalog,
  type CodexCatalogVerifier,
  type PrepareVerifiedCodexCatalogInput
} from './codex-managed-model-catalog-store'

/** Its id in Codex's configuration; a saved thread keeps it. */
export const CODEX_MANAGED_PROVIDER_ID = 'pelago'

export type ManagedLaunch = Pick<CodexStructuredLaunch, 'args' | 'env' | 'model' | 'modelProvider'> &
  Partial<
    Pick<CodexStructuredLaunch, 'command' | 'prefixArgs' | 'cwd' | 'envToDelete' | 'codexVersion'>
  >

export type ManagedCodexProviderOptions = {
  stateDirectory?: string
  modelFabricStore?: () => CodexManagedModelStore
  verifyCatalog?: CodexCatalogVerifier
  catalogTimeoutMs?: number
  logger?: Pick<StructuredAgentSessionLogger, 'warn'>
  prepareCatalog?: (input: PrepareVerifiedCodexCatalogInput) => Promise<string | null>
}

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
 * When a verified single-model catalog is available, it is also passed via `-c model_catalog_json=...`
 * so Codex exposes `apply_patch` and accurate context/vision metadata for the owner's model.
 */
export function withManagedCodexProvider<L extends ManagedLaunch>(
  resolveLaunch: StructuredAgentLaunchResolver<L>,
  options: ManagedCodexProviderOptions = {}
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
    // Without its name Codex takes its own newest model for it: the wrong identity, and tools in a form made
    // for that one.
    const model = launch.env?.[PELAGO_MODEL_FABRIC_MODEL_ENV]
    const providerId = launch.env?.[PELAGO_MODEL_FABRIC_PROVIDER_ENV]
    if (model) {
      toldModels.add(model)
      if (options.stateDirectory && launch.command) {
        const fullEnv = resolveProviderChildEnv(
          { env: launch.env, envToDelete: launch.envToDelete },
          process.env
        )
        const { OPENAI_API_KEY: _omitKey, ...probeEnv } = fullEnv
        const prepare = options.prepareCatalog ?? prepareVerifiedCodexManagedCatalog
        const catalogPath = await prepare({
          stateDirectory: options.stateDirectory,
          command: launch.command,
          prefixArgs: launch.prefixArgs,
          codexVersion: launch.codexVersion,
          cwd: launch.cwd ?? process.cwd(),
          env: probeEnv,
          providerId,
          modelId: model,
          store: options.modelFabricStore?.(),
          verify: options.verifyCatalog,
          timeoutMs: options.catalogTimeoutMs,
          logger: options.logger
        }).catch(() => null)
        if (catalogPath) {
          overrides.push('-c', `model_catalog_json=${JSON.stringify(catalogPath)}`)
        }
      }
    }
    // After the user's own arguments, so that none of them names another provider or catalog.
    const at = launch.args.lastIndexOf('app-server')
    const args =
      at === -1
        ? [...launch.args, ...overrides]
        : [...launch.args.slice(0, at), ...overrides, ...launch.args.slice(at)]
    return {
      ...launch,
      args,
      modelProvider: CODEX_MANAGED_PROVIDER_ID,
      ...(model ? { model } : {})
    }
  }
}
