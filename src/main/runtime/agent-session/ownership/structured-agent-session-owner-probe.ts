import type { AgentSessionOwnerProbe } from '../../../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import {
  probeAgentSessionProcessIdentities,
  probeAgentSessionProcessIdentity,
  probeAgentSessionReservation
} from './agent-session-process-identity-probe'
import { findAgentSessionSpawnTokenProcesses } from './agent-session-spawn-token-process-scan'
import { readEchoedAgentSessionSpawnToken } from './agent-session-spawn-token-readback'
import { providerRelayRunLiveness } from '../../../provider-relay/app-provider-relays'

/**
 * An owner whose run may still be going under the terminal host is this app's to reattach, not an
 * orphan to stop: it reads as unprovable, which recovery releases without signalling it. Only the
 * run's placement and its own daemon start decide.
 */
async function keptRunningProbe(
  record: AgentSessionRecord
): Promise<AgentSessionOwnerProbe | null> {
  if (!record.lease.ownerProcess) {
    return null
  }
  const verdict = await providerRelayRunLiveness(record)
  if (verdict === 'gone') {
    return null
  }
  return {
    outcome: 'indeterminate',
    reason:
      verdict === 'kept'
        ? 'owner kept running under the terminal host'
        : "the terminal host holding this run can't say yet whether it still runs"
  }
}

/** Probe previous owners with PID-reuse-safe evidence; unresolved ownership remains indeterminate. */
export function createStructuredAgentSessionOwnerProbe(
  hostId: string,
  probe = probeAgentSessionProcessIdentity,
  findSpawnTokenProcesses = findAgentSessionSpawnTokenProcesses
): (record: AgentSessionRecord) => Promise<AgentSessionOwnerProbe> {
  return async (record) => {
    const owner = record.lease.ownerProcess
    if (owner && owner.hostId !== hostId) {
      // A remote pid has no meaning in this machine's process table (even for in-process agents).
      return {
        outcome: 'indeterminate',
        reason: `owner runs on ${owner.hostId}, which this host cannot probe`
      }
    }
    if (record.provider === 'pelago-direct') {
      if (!owner) {
        return { outcome: 'reservation-unused' }
      }
      const liveInCurrentHost =
        !record.lease.unreconciled &&
        record.lease.claimStatus === 'live' &&
        record.lease.handoffStage !== 'recovering' &&
        owner.pid === process.pid
      return liveInCurrentHost
        ? { outcome: 'identity-matched', matchedOn: ['held-child'] }
        : { outcome: 'exit-observed' }
    }
    if (owner && owner.pid === process.pid) {
      const liveInCurrentHost =
        !record.lease.unreconciled &&
        record.lease.claimStatus === 'live' &&
        record.lease.handoffStage !== 'recovering'
      return liveInCurrentHost
        ? { outcome: 'identity-matched', matchedOn: ['held-child'] }
        : { outcome: 'exit-observed' }
    }
    const kept = await keptRunningProbe(record)
    if (kept) {
      return kept
    }
    if (!owner) {
      const spawnToken = record.lease.reservedSpawnToken
      if (spawnToken === null) {
        if (record.lease.claimStatus === 'reserved') {
          return {
            outcome: 'indeterminate',
            reason: 'reservation recorded no spawn token to scan for'
          }
        }
        // No owner or minted token means no child could hold this lease; indeterminate would trap a free record in recovery.
        return { outcome: 'reservation-unused' }
      }
      // Release requires positive evidence of no spawn; unreadable process environments yield null.
      return probeAgentSessionReservation({
        spawnToken,
        findProcessesWithSpawnToken: (token) => findSpawnTokenProcesses(token),
        hasProviderActivitySinceReservation: async () =>
          agentSessionReservationTouchedProvider(record)
      })
    }
    if (owner.hostId !== hostId) {
      // A remote pid has no meaning in this machine's process table.
      return {
        outcome: 'indeterminate',
        reason: `owner runs on ${owner.hostId}, which this host cannot probe`
      }
    }
    // Environment read-back can prove identity without start time; unsupported hosts return null.
    return probe({
      identity: owner,
      deps: { readEchoedSpawnToken: readEchoedAgentSessionSpawnToken }
    })
  }
}

export function createStructuredAgentSessionOwnerProbes(
  hostId: string,
  probeMany: typeof probeAgentSessionProcessIdentities = probeAgentSessionProcessIdentities,
  probeOne = createStructuredAgentSessionOwnerProbe(hostId)
): (records: readonly AgentSessionRecord[]) => Promise<Map<string, AgentSessionOwnerProbe>> {
  return async (records) => {
    const results = new Map<string, AgentSessionOwnerProbe>()
    const localOwners: {
      record: AgentSessionRecord
      owner: NonNullable<AgentSessionRecord['lease']['ownerProcess']>
    }[] = []
    // Each relayed run asks its own daemon start; the rest answer at once.
    const keptProbes = await Promise.all(records.map(keptRunningProbe))
    for (const [index, record] of records.entries()) {
      const owner = record.lease.ownerProcess
      const kept = keptProbes[index]
      if (owner && owner.hostId !== hostId) {
        results.set(record.sessionId, {
          outcome: 'indeterminate',
          reason: `owner runs on ${owner.hostId}, which this host cannot probe`
        })
      } else if (record.provider === 'pelago-direct' || owner?.pid === process.pid) {
        results.set(record.sessionId, await probeOne(record))
      } else if (kept) {
        results.set(record.sessionId, kept)
      } else if (owner?.hostId === hostId) {
        localOwners.push({ record, owner })
      } else {
        results.set(record.sessionId, await probeOne(record))
      }
    }
    const probes = await probeMany({
      identities: localOwners.map(({ owner }) => owner),
      deps: { readEchoedSpawnToken: readEchoedAgentSessionSpawnToken }
    })
    for (const [index, { record }] of localOwners.entries()) {
      results.set(
        record.sessionId,
        probes[index] ?? { outcome: 'indeterminate', reason: 'owner probe returned no result' }
      )
    }
    return results
  }
}

/** A handle link at this fence proves provider contact only after owner identity commit; pair it with the token scan to cover unrecorded activity. */
function agentSessionReservationTouchedProvider(record: AgentSessionRecord): boolean {
  return record.providerHandleChain.at(-1)?.mintedAtFence === record.lease.runtimeFence
}
