// Runtime wiring helpers for PelagoA2aRuntimeService (server config patching and HTTP server deps builder).
import type { PelagoA2aServerConfig } from '../../shared/pelago-a2a/pelago-a2a-contract'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-model-catalog'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { resolvePelagoA2aAppVersion } from './pelago-a2a-card-projector'
import type { PelagoA2aConfigStore } from './pelago-a2a-config-store'
import type { PelagoA2aRateLimitStore } from './pelago-a2a-rate-limit-store'
import type { PelagoA2aServerDeps } from './pelago-a2a-server'
import type { PelagoA2aSecretVault } from './pelago-a2a-vault'

export type PelagoA2aServerConfigUpdates = Partial<
  Pick<
    PelagoA2aServerConfig,
    | 'enabled'
    | 'bindHost'
    | 'port'
    | 'publicBaseUrl'
    | 'publicCard'
    | 'companyName'
    | 'companyDescription'
    | 'exposedPipelineIds'
  >
>

export function applyPelagoA2aServerConfigUpdates(
  current: PelagoA2aServerConfig,
  updates: PelagoA2aServerConfigUpdates
): PelagoA2aServerConfig {
  const nextBindHost = updates.bindHost ?? current.bindHost
  const nextPublicCard =
    updates.publicCard !== undefined
      ? updates.publicCard
      : updates.bindHost === '0.0.0.0' && current.bindHost !== '0.0.0.0'
        ? false
        : current.publicCard
  const canonicalBase =
    updates.publicBaseUrl === '' || updates.publicBaseUrl === null
      ? null
      : updates.publicBaseUrl !== undefined
        ? new URL(updates.publicBaseUrl.trim()).toString().replace(/\/+$/, '')
        : current.publicBaseUrl
  return {
    ...current,
    ...updates,
    bindHost: nextBindHost,
    publicCard: nextPublicCard,
    publicBaseUrl: canonicalBase
  }
}

export function buildPelagoA2aServerDeps(args: {
  runtime: () => OrcaRuntimeService
  configStore: PelagoA2aConfigStore
  vault: PelagoA2aSecretVault
  rateLimitStore?: PelagoA2aRateLimitStore
  appVersion?: string
  onTokenUsed: (tokenId: string) => void
  onRunProgressSubscribe: (listener: () => void) => () => void
}): PelagoA2aServerDeps {
  return {
    getConfig: async () => (await args.configStore.read()).server,
    listDefinitions: () => args.runtime().pelagoPipelines.listDefinitions(false),
    startExternalPipelineRun: (input) =>
      args.runtime().pelagoPipelines.engine.startRun({
        pipelineId: input.pipelineId,
        input: input.input,
        triggerKind: 'a2a',
        provenance: 'external',
        actsForOwner: false,
        correlationId: input.correlationId,
        maxTotalCostUsdOverride: input.maxCostUsd,
        a2aCallerTokenId: input.callerTokenId,
        a2aMessageId: input.messageId
      }),
    waitForRun: (runId) => args.runtime().pelagoPipelines.engine.waitForRun(runId),
    getRun: (runId) => args.runtime().pelagoPipelines.getRun(runId),
    cancelRun: (runId, reason) => args.runtime().pelagoPipelines.engine.cancelRun(runId, reason),
    getArtifacts: async (ids) => {
      const list = await Promise.all(
        ids.map((id) =>
          args
            .runtime()
            .pelagoArtifacts.get(id, false)
            .catch(() => null)
        )
      )
      return list.filter((a): a is NonNullable<typeof a> => a !== null)
    },
    listTrajectory: (runId) => args.runtime().pelagoPipelines.listTrajectory(runId, 100),
    rateLimitStore: args.rateLimitStore,
    collectSecrets: async () => {
      const [globalSecrets, localSecrets] = await Promise.all([
        collectActiveModelFabricVaultSecrets().catch(() => []),
        args.vault.listAllSecrets().catch(() => [])
      ])
      return [...new Set([...globalSecrets, ...localSecrets])]
    },
    onTokenUsed: args.onTokenUsed,
    onRunProgressSubscribe: args.onRunProgressSubscribe,
    vault: args.vault,
    appVersion: resolvePelagoA2aAppVersion(args.appVersion)
  }
}
