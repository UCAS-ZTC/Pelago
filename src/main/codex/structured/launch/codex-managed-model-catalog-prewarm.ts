// Background pre-warming for managed Codex model catalogs on startup and model selection.
import type { Bot } from '../../../../shared/bot-types'
import { hasAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import type { ModelFabricSelectionRef } from '../../../../shared/model-fabric/model-fabric-identifiers'
import { getHostModelFabricProviderStore } from '../../../model-fabric/model-fabric-provider-store'
import { resolveStructuredAgentCommandAsync } from '../../../native-chat/agent-launch/structured-agent-command-resolution'
import type { StructuredAgentCommandSettings } from '../../../native-chat/agent-launch/structured-agent-command-resolution'
import { getProfileUserDataPath } from '../../../orca-profiles/profile-storage-paths'
import { readCodexCliVersion } from './codex-cli-installation-error'
import { prewarmCodexManagedCatalog } from './codex-managed-model-catalog-store'

export type CodexCatalogPrewarmInput = {
  selections: readonly ModelFabricSelectionRef[]
  settings: StructuredAgentCommandSettings
  stateDirectory?: string
  env?: NodeJS.ProcessEnv
}

/**
 * Pre-writes and verifies managed Codex model catalogs in the background so the first turn
 * does not pay cold `codex debug models` latency. Never throws; skips outside real app hosts.
 */
export function scheduleCodexManagedCatalogPrewarm(input: CodexCatalogPrewarmInput): void {
  if (!hasAppEnvironment() || input.selections.length === 0) {
    return
  }
  const unique = new Map<string, ModelFabricSelectionRef>()
  for (const sel of input.selections) {
    if (sel.providerId && sel.modelId) {
      unique.set(`${sel.providerId}\0${sel.modelId}`, sel)
    }
  }
  if (unique.size === 0) {
    return
  }
  const stateDirectory = input.stateDirectory ?? getProfileUserDataPath()
  void (async () => {
    const env = input.env ?? process.env
    const { command, prefixArgs } = await resolveStructuredAgentCommandAsync('codex', input.settings, {
      pathEnv: env.PATH ?? env.Path ?? null,
      homePath: env.HOME ?? env.USERPROFILE
    })
    const { version: codexVersion } = await readCodexCliVersion({
      program: command,
      prefixArgs,
      cwd: stateDirectory,
      env
    })
    const store = getHostModelFabricProviderStore()
    for (const selection of unique.values()) {
      await prewarmCodexManagedCatalog({
        stateDirectory,
        command,
        prefixArgs,
        codexVersion,
        cwd: stateDirectory,
        env,
        providerId: selection.providerId,
        modelId: selection.modelId,
        store
      })
    }
  })().catch(() => undefined)
}

/** Collects Model Routing Center selections from Codex employees for idle pre-warming. */
export function codexManagedSelectionsOfBots(bots: readonly Bot[]): ModelFabricSelectionRef[] {
  return bots.flatMap((bot) =>
    bot.agent === 'codex' && bot.modelFabric?.providerId && bot.modelFabric?.modelId
      ? [{ providerId: bot.modelFabric.providerId, modelId: bot.modelFabric.modelId }]
      : []
  )
}
