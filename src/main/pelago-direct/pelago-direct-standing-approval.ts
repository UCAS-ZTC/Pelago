// An approval the owner gave before this call: of the whole matter, of the workflow plan the call belongs to,
// of this address of a saved service for good, or a persistent standing permission.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoStandingWhat } from '../../shared/ztc-bots/pelago-standing-permission'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type {
  OwnerSaidSoActionRequest,
  OwnerSaidSoApproval
} from '../bots/pelago-org/pelago-owner-said-so'
import type { WorkflowCallApproval } from '../bots/pelago-pipelines/pelago-workflow-tool-approval'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import type { MatterScope } from './pelago-direct-matter-scope'
import { isSensitiveOrDestructiveMcpTool } from './pelago-direct-mcp-readonly'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import type { PinnedVaultApprovalState, VaultProxyPrecheckSuccess } from './pelago-direct-vault-precheck'

export type StandingPermissionApproval = {
  id: string
  botId: string | null
  what: PelagoStandingWhat
}

/** Host-side grant pinned to a waiting approval sheet when the owner may answer with `scope: 'for_good'`. */
export type StandingOfferGrant = {
  botId: string | null
  what: PelagoStandingWhat
  serverDigest?: string
}

export type StandingApproval = {
  approved: true
  interrupted?: undefined
  note?: undefined
  proposalId?: string
  workflowApproval?: WorkflowCallApproval
  /** A persistent standing permission allowed this call without asking. */
  standingPermission?: StandingPermissionApproval
  /** The owner allowed this address of the saved service for good. */
  isAddressRule?: true
  /** The owner's verified words in this matter explicitly approved this boundary action. */
  ownerSaidSo?: OwnerSaidSoApproval
}

/** Null: nothing given before covers this call, so it is asked about. A failed look-up covers nothing. */
export async function standingApprovalOf(input: {
  bridge: PelagoDirectExecutionGovernanceBridge
  sessionId: string
  botId?: string
  turnId?: string
  actsForOwner?: boolean
  readOnlyMode?: ReadOnlySessionMode | null
  matterScope: MatterScope | null
  ownerSaidSoRequest?: OwnerSaidSoActionRequest | null
  mcpMeta?: PelagoDirectMcpToolMeta
  governancePolicy: PelagoGovernancePolicy
  /** The live check of the saved key this call uses. */
  vault?: VaultProxyPrecheckSuccess | null
  /** True while running a pre-launch automation trial. */
  isTrialRun?: boolean
  /** True when the action is outward publishing, spending money, or irreversible delete. */
  trialAlwaysAsk?: boolean
}): Promise<StandingApproval | null> {
  const { bridge, sessionId, matterScope, mcpMeta, governancePolicy } = input
  // Pre-launch trials always ask the owner before outward publishing, spending, or permanent deletes.
  if (input.isTrialRun === true && input.trialAlwaysAsk === true) {
    return null
  }
  if (matterScope) {
    // The scope is there only for a turn of the owner and outside the mode in which they approve everything.
    if (matterScope.kind === 'service' && input.vault?.standing?.isAllowedForGood) {
      return { approved: true, isAddressRule: true }
    }
    const proposalId = await bridge
      .approvedMatterProposalId?.({ sessionId, matterScope, governancePolicy })
      .catch(() => null)
    if (proposalId) {
      return { approved: true, proposalId }
    }
    // A server without a digest cannot be told from one whose configuration changed.
    if (mcpMeta?.serverDigest && matterScope.kind === 'tool') {
      const workflowApproval = await bridge
        .workflowApprovalOf?.({
          sessionId,
          matterKey: matterScope.key,
          readOnlyHint: mcpMeta.readOnlyHint,
          governancePolicy
        })
        .catch(() => null)
      if (workflowApproval) {
        return { approved: true, workflowApproval }
      }
    }
    if (
      governancePolicy !== 'approval' &&
      input.actsForOwner !== false &&
      (matterScope.kind === 'work' || matterScope.kind === 'tool')
    ) {
      const standingPermission = await bridge
        .standingPermissionOf?.({
          sessionId,
          botId: input.botId,
          turnId: input.turnId,
          actsForOwner: input.actsForOwner === true,
          matterScope,
          mcpMeta,
          governancePolicy
        })
        .catch(() => null)
      if (standingPermission) {
        return { approved: true, standingPermission }
      }
    }
  }
  if (
    governancePolicy === 'balanced' &&
    input.actsForOwner === true &&
    input.readOnlyMode == null &&
    input.ownerSaidSoRequest
  ) {
    const ownerSaidSo = await bridge
      .ownerSaidSoOf?.({
        sessionId,
        turnId: input.turnId,
        governancePolicy,
        actsForOwner: true,
        readOnlyMode: input.readOnlyMode,
        request: input.ownerSaidSoRequest
      })
      .catch(() => null)
    if (ownerSaidSo) {
      return { approved: true, ownerSaidSo }
    }
  }
  return null
}

/** Candidate standing-permission offer for an approval sheet; undefined when the request must always stand alone. */
export function standingOfferGrantForRequest(input: {
  matterScope: MatterScope | null
  mcpMeta?: PelagoDirectMcpToolMeta
  governancePolicy: PelagoGovernancePolicy
  actsForOwner?: boolean
}): StandingOfferGrant | undefined {
  if (
    input.governancePolicy === 'approval' ||
    input.actsForOwner === false ||
    !input.matterScope
  ) {
    return undefined
  }
  if (input.matterScope.kind === 'work') {
    return { botId: null, what: { kind: 'work' } }
  }
  if (input.matterScope.kind === 'tool') {
    const { mcpMeta } = input
    if (
      !mcpMeta ||
      isSensitiveOrDestructiveMcpTool(mcpMeta) ||
      mcpMeta.serverSource === 'bot' ||
      !mcpMeta.serverId ||
      !mcpMeta.serverDigest
    ) {
      return undefined
    }
    return {
      botId: null,
      what: {
        kind: 'tool',
        serverId: mcpMeta.serverId,
        serverName: mcpMeta.serverTitle || mcpMeta.serverName,
        tool: mcpMeta.rawToolName
      },
      serverDigest: mcpMeta.serverDigest
    }
  }
  return undefined
}

/** The key of the matter a call of a saved service belongs to; none while the owner approves everything. */
export function vaultMatterKeyOf(
  vault: VaultProxyPrecheckSuccess | null,
  governancePolicy: PelagoGovernancePolicy
): string | undefined {
  return governancePolicy === 'approval' ? undefined : vault?.standing?.matterKey
}

/** The check of the saved key with what let the call through, for its use record. */
export function withApprovalBasis(
  pinned: PinnedVaultApprovalState,
  standing: StandingApproval | null,
  proposalId: string | undefined
): PinnedVaultApprovalState {
  const basis = standing?.isAddressRule
    ? 'address_rule'
    : standing?.ownerSaidSo
      ? `owner_message:${standing.ownerSaidSo.messageId}`
      : `${standing ? 'matter' : 'asked'}:${proposalId ?? 'unknown'}`
  return { ...pinned, basis }
}
