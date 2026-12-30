// Shared dependency types for PelagoDelegationSupervisor.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoCodeDeliverySummary } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type {
  PelagoModelSpecialty,
  PelagoRoutableTier
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import type { PelagoVerifiedArtifactSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { DelegationSessionRouteBinding } from './pelago-delegation-routing'
import type { PelagoOrgRemote } from './pelago-org-ops'

export type PelagoSupervisorDeps = {
  store: () => PelagoOrgRemote
  listBots: () => readonly Bot[]
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  readPolicy: () => Promise<{ policy: PelagoGovernancePolicy; defaultTimeoutMinutes: number }>
  startSubordinateSession: (
    bot: Bot,
    prompt: string,
    route?: DelegationSessionRouteBinding | null
  ) => Promise<string>
  resolveDelegationRoute?: (
    target: Bot,
    input: {
      taskKind?: 'delegation_code' | 'delegation_general'
      tier?: PelagoRoutableTier
      specialty?: PelagoModelSpecialty
      title: string
      body: string
    }
  ) => Promise<DelegationSessionRouteBinding | null>
  resolveDelegationRetry?: (
    target: Bot,
    record: PelagoDelegationRecord,
    errorText: string
  ) => Promise<DelegationSessionRouteBinding | null>
  withdrawQueuedDelegationWakes?: (
    bot: Bot,
    sessionId: string | null,
    delegationId: string,
    options?: { keepMessageId?: string }
  ) => Promise<void>
  sendToBotSession: (
    bot: Bot,
    sessionId: string | null,
    prompt: string,
    routing?: {
      taskKind?: 'report_upward' | 'delegation_code' | 'delegation_general'
      messageId?: string
    }
  ) => Promise<string | void>
  cancelSessionTurn?: (sessionId: string, delegationId?: string) => Promise<void>
  hasActiveWorkersForSession: (sessionId: string) => boolean
  /** Open colleague questions or peer handoffs sent from `sessionId` still awaiting a reply. */
  hasOpenPeerRequestsForSession?: (sessionId: string) => boolean
  emitEvent: (input: {
    type: string
    source: string
    subject?: string
    actorBotId?: string
    payload?: Record<string, unknown>
    result?: Record<string, unknown>
  }) => Promise<unknown>
  notifyChanged: () => void
  now?: () => number
  botsRoot?: string | null
  collectVaultSecrets?: () => Promise<readonly string[]>
  collectCodeDelivery?: (
    sessionId: string,
    vaultSecrets: readonly string[],
    options?: { sinceAt?: number }
  ) => Promise<PelagoCodeDeliverySummary | null>
  collectCodeDeliveries?: (
    sessionId: string,
    vaultSecrets: readonly string[],
    options?: { sinceAt?: number }
  ) => Promise<PelagoCodeDeliverySummary[]>
  trackDeliveryPullRequests?: (input: {
    text?: string
    deliveries: readonly PelagoCodeDeliverySummary[]
    botId?: string
    sessionId?: string
  }) => Promise<PelagoCodeDeliverySummary[]>
  untrackSessionPullRequests?: (sessionId: string) => void
  getArtifactSummaries?: (
    artifactIds: readonly string[]
  ) => Promise<readonly PelagoVerifiedArtifactSummary[]>
  syncDelegationBriefingCard?: (delegation: PelagoDelegationRecord) => Promise<void>
  /** Ensures the single delegation watchdog timer is armed (e.g. when work enters `submitted`). */
  armWatchdog?: () => void
  /** True when the superior is actively working on this delegation's chat/session right now. */
  isSuperiorBusyWithDelegation?: (
    superiorBot: Bot,
    sessionId: string | null,
    delegation: PelagoDelegationRecord
  ) => Promise<boolean> | boolean
  /** Writes a short human-readable notice into the owner's chat when review escalates to the top. */
  notifyOwnerChat?: (input: {
    sessionId: string | null
    delegation: PelagoDelegationRecord
    assigneeName: string
    superiorName: string
    superiorUnavailable: boolean
    deliverablePaths: readonly string[]
    text: string
  }) => Promise<void>
}
