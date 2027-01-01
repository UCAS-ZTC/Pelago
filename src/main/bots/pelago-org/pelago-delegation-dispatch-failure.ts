// Dispatch input validation and rollback settlement for failed delegation dispatches.
import type { Bot } from '../../../shared/bot-types'
import { PelagoPolicyRouteBlockedError } from '../pelago-model-routing/pelago-auto-routing'
import type { DelegationSessionRouteBinding } from './pelago-delegation-routing'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import {
  canIssuerDelegateGrant,
  effectiveBotAuthority
} from '../../../shared/ztc-bots/pelago-org-authority'
import {
  PELAGO_MAX_DELEGATION_DEPTH,
  PELAGO_MAX_DELEGATION_TIMEOUT_MINUTES,
  PELAGO_MIN_DELEGATION_TIMEOUT_MINUTES,
  type PelagoDelegationGrantScope,
  type PelagoGovernancePolicy
} from '../../../shared/ztc-bots/pelago-org-schema'
import { isOrgAncestor } from '../../../shared/ztc-bots/pelago-org-tree'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { BOT_ORCA_CLI } from '../bot-preamble'
import { cleanupStagedDelegationSharedFiles } from './pelago-delegation-shared-files-cleanup'
import type {
  PelagoDelegationDispatchInput,
  PelagoSupervisorDeps
} from './pelago-delegation-supervisor-types'
import {
  abortBatchSiblingsOnFailFast,
  notifyBatchBarrierIfComplete,
  RECOVERABLE_DELEGATION_STATUSES
} from './pelago-delegation-wake'

/** Validates issuer/target hierarchy, authority, grants, parent linkage, depth, batch, and timeout. */
export async function validateDelegationDispatchInputs(args: {
  deps: PelagoSupervisorDeps
  input: PelagoDelegationDispatchInput
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[] | undefined
  target: Bot
  policy: PelagoGovernancePolicy
}): Promise<{
  parent: PelagoDelegationRecord | null
  depth: number
  grantScopes: PelagoDelegationGrantScope[]
  expectedCount: number | null
}> {
  const { deps, input, bots, departments, target, policy } = args
  if (input.issuerBot?.paused) {
    throw new Error(`Paused bot "${input.issuerBot.name}" cannot dispatch tasks.`)
  }
  if (target.paused) {
    throw new Error(`Cannot dispatch to paused bot "${target.name}". Unpause it first.`)
  }
  if (input.issuerBot?.id === target.id) {
    throw new Error('A bot cannot dispatch a directive to itself.')
  }
  if (input.issuerBot && !isOrgAncestor(bots, input.issuerBot.id, target.id, departments)) {
    throw new Error(
      `${input.issuerBot.name} is not a superior of ${target.name}. Use peer question (\`${BOT_ORCA_CLI} orchestration send --type question\`) or \`${BOT_ORCA_CLI} bot escalate\` instead.`
    )
  }
  if (input.issuerBot && !effectiveBotAuthority(input.issuerBot, policy).manageSubordinates) {
    throw new Error(`${input.issuerBot.name} is not authorized to dispatch subordinate directives.`)
  }
  const grantScopes = [...new Set(input.grantScopes ?? [])]
  if (input.issuerBot) {
    for (const scope of grantScopes) {
      if (!canIssuerDelegateGrant(input.issuerBot, scope, policy)) {
        throw new Error(
          `${input.issuerBot.name} cannot delegate grant "${scope}" because it does not hold that authority.`
        )
      }
    }
  }
  const store = deps.store()
  let parent: PelagoDelegationRecord | null = null
  if (input.parentDelegationId) {
    parent = await store.getDelegation(input.parentDelegationId)
    if (!parent) {
      throw new Error(`Parent delegation not found: ${input.parentDelegationId}`)
    }
    if (!RECOVERABLE_DELEGATION_STATUSES.includes(parent.status)) {
      throw new Error(`Parent delegation ${parent.delegationId} is not active (${parent.status}).`)
    }
    if (input.issuerBot && parent.assigneeBotId !== input.issuerBot.id) {
      throw new Error(
        `Parent delegation ${parent.delegationId} is not assigned to ${input.issuerBot.name}.`
      )
    }
  } else if (input.issuerSessionId) {
    const candidate = await store.findActiveDelegationBySession(input.issuerSessionId)
    if (candidate && (!input.issuerBot || candidate.assigneeBotId === input.issuerBot.id)) {
      parent = candidate
    }
  }
  const depth = (parent?.depth ?? 0) + 1
  if (depth > PELAGO_MAX_DELEGATION_DEPTH) {
    throw new Error(`Delegation depth ${depth} exceeds maximum (${PELAGO_MAX_DELEGATION_DEPTH}).`)
  }
  const notifyPolicy = input.notifyPolicy ?? 'each'
  if (notifyPolicy !== 'each' && !input.batchId?.trim()) {
    throw new Error(`batchId is required when notifyPolicy is "${notifyPolicy}".`)
  }
  const expectedCount =
    typeof input.expectedCount === 'number' &&
    Number.isInteger(input.expectedCount) &&
    input.expectedCount > 0
      ? input.expectedCount
      : null
  if (
    input.timeoutMinutes !== undefined &&
    (!Number.isInteger(input.timeoutMinutes) ||
      input.timeoutMinutes < PELAGO_MIN_DELEGATION_TIMEOUT_MINUTES ||
      input.timeoutMinutes > PELAGO_MAX_DELEGATION_TIMEOUT_MINUTES)
  ) {
    throw new Error(
      `timeoutMinutes must be an integer between ${PELAGO_MIN_DELEGATION_TIMEOUT_MINUTES} and ${PELAGO_MAX_DELEGATION_TIMEOUT_MINUTES}.`
    )
  }
  return { parent, depth, grantScopes, expectedCount }
}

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
        const cleaned = await cleanupStagedDelegationSharedFiles({
          files: failed.sharedFiles,
          delegationId: failed.delegationId,
          botsRoot: deps.botsRoot
        }).catch(() => ({ cleanedAll: false, removedCount: 0 }))
        if (cleaned.cleanedAll) {
          await Promise.resolve(
            deps.store().markSharedFilesCleaned(failed.delegationId, now)
          ).catch(() => false)
        }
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

/** The program and model for a new task; null leaves it to the employee's own. Only the owner's policy stops it. */
export async function routeForDispatch(
  deps: Pick<PelagoSupervisorDeps, 'resolveDelegationRoute'>,
  target: Bot,
  { taskKind, tier, specialty, title, body }: PelagoDelegationDispatchInput
): Promise<DelegationSessionRouteBinding | null> {
  try {
    return (
      (await deps.resolveDelegationRoute?.(target, { taskKind, tier, specialty, title, body })) ?? null
    )
  } catch (err) {
    if (err instanceof PelagoPolicyRouteBlockedError) {
      throw err
    }
    return null
  }
}
