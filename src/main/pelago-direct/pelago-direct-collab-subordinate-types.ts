// Subordinate, A2A, and governance matrix method types for PelagoDirectCollabServices.
import type { PelagoDirectA2aPrecheckResult } from './pelago-direct-collab-a2a-ops'
import type { PelagoDirectCollabCaller } from './pelago-direct-collab-types'

export type PelagoDirectCollabExtendedServices = {
  precheckA2aDelegate?: (input: {
    sessionId: string
    peerId: string
    skillId?: string
    prompt: string
    context?: Record<string, unknown>
    vaultSecrets?: readonly string[]
    skipRateLimitCheck?: boolean
  }) => Promise<PelagoDirectA2aPrecheckResult>
  listA2aPeers?: (
    caller: PelagoDirectCollabCaller,
    input: {
      refreshPeerId?: string
      interactionMode?: string
      secrets?: readonly string[]
    },
    signal?: AbortSignal
  ) => Promise<{ result: Record<string, unknown>; untrustedSourceLabel: string }>
  delegateA2a?: (
    caller: PelagoDirectCollabCaller,
    input: {
      peerId: string
      prompt: string
      skillId?: string
      context?: Record<string, unknown>
      timeoutSeconds?: number
      secrets?: readonly string[]
      expectedToctouAnchor?: string | null
    },
    signal?: AbortSignal
  ) => Promise<{ result: Record<string, unknown>; untrustedSourceLabel: string }>
  inspectSubordinate?: (
    caller: PelagoDirectCollabCaller,
    input: {
      bot: string
      includeMemory?: boolean
      includeSkills?: boolean
      skillName?: string
      topicName?: string
    }
  ) => Promise<Record<string, unknown>>
  writeSubordinate?: (
    caller: PelagoDirectCollabCaller,
    input: {
      bot: string
      target: 'soul' | 'description' | 'private_memory' | 'private_skill'
      mode?: 'replace' | 'append'
      content: string
      topic?: string
      skill?: string
      reason?: string
      dryRun?: boolean
      expectedBaseSha256?: string
    }
  ) => Promise<Record<string, unknown>>
  getGovernanceMatrix?: (
    caller: PelagoDirectCollabCaller,
    input: { bot?: string }
  ) => Promise<Record<string, unknown>>
}
