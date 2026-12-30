// Settles a delegation whose dispatch failed, so no row is left open with nobody working on it.
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { cleanupStagedDelegationSharedFiles } from './pelago-delegation-shared-files-cleanup'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { abortBatchSiblingsOnFailFast, notifyBatchBarrierIfComplete } from './pelago-delegation-wake'

/**
 * Marks it failed and settles its batch. The dispatch error is what the caller must report, so a
 * store that also refuses these writes is only logged. A row that settled meanwhile stays as it is.
 */
export async function failDelegationDispatch(
  deps: PelagoSupervisorDeps,
  delegationId: string,
  step: string,
  error: unknown,
  now: number
): Promise<void> {
  const vaultSecrets = deps.collectVaultSecrets
    ? await deps.collectVaultSecrets().catch(() => [])
    : []
  const detail = scrubDirectToolText(
    error instanceof Error ? error.message : String(error),
    vaultSecrets
  )
  const lastError = `${step}: ${detail}`
  try {
    // The write that threw may still have landed, so the row can be in progress already.
    const failed = await deps
      .store()
      .updateDelegation(delegationId, { status: 'failed', lastError, settledAt: now }, now, [
        'assigned',
        'in_progress'
      ])
    if (failed) {
      if (failed.sharedFiles?.length) {
        await cleanupStagedDelegationSharedFiles({
          files: failed.sharedFiles,
          delegationId: failed.delegationId,
          botsRoot: deps.botsRoot
        }).catch(() => undefined)
      }
      await deps.syncDelegationBriefingCard?.(failed).catch(() => undefined)
      await abortBatchSiblingsOnFailFast(deps, failed, lastError, now)
      await notifyBatchBarrierIfComplete(deps, failed, now)
    }
  } catch {
    console.warn('[pelago-delegation] could not settle a failed dispatch:', delegationId)
  }
  deps.notifyChanged()
}
