// Typed data-source adapters for all 12 Pelago reference entity kinds.
import type { PelagoScratchPool } from './pelago-scratch-pool'

export type PelagoRefWorkspaceRecord = {
  readonly id: string
  readonly name: string
  readonly path: string
  readonly branch?: string | null
  readonly status?: string | null
}

export type PelagoRefBotRecord = {
  readonly id: string
  readonly name: string
  readonly role?: string | null
  readonly department?: string | null
  readonly paused?: boolean
  readonly modelTier?: string | null
  readonly description?: string | null
}

export type PelagoRefChatRecord = {
  readonly id: string
  readonly title: string
  readonly botId?: string | null
  readonly botName?: string | null
  readonly chatType?: 'bot-home' | 'direct'
  readonly workspaceId?: string | null
  readonly updatedAt?: number
  readonly summary?: string | null
  readonly readTranscript?: () => Promise<string | null> | string | null
}

export type PelagoRefSopRecord = {
  readonly id: string
  readonly name: string
  readonly description?: string | null
  readonly stageCount?: number
  readonly schedule?: string | null
  readonly lastStatus?: string | null
  readonly body?: string | null
  readonly updatedAt?: number
}

export type PelagoRefApprovalRecord = {
  readonly id: string
  readonly action: string
  readonly actorBotId?: string | null
  readonly actorBotName: string
  readonly targetId: string
  readonly summary: string
  readonly reason?: string | null
  readonly status: string
  readonly screenAskId?: string | null
  readonly payloadJson?: string | null
  readonly createdAt?: number
}

export type PelagoRefTaskRecord = {
  readonly id: string
  readonly title: string
  readonly status: string
  readonly assigneeBotId?: string | null
  readonly requesterBotId?: string | null
  readonly assigneeName?: string | null
  readonly summary?: string | null
  readonly body?: string | null
  readonly acceptanceCriteria?: string | null
  readonly updatedAt?: number
}

export type PelagoRefMemoryRecord = {
  readonly id: string
  readonly scope: string
  readonly title: string
  readonly content: string
  readonly botId?: string | null
  readonly memoryScopeType?: 'employee' | 'shared' | 'department'
  readonly ownerName?: string | null
  readonly provenance?: string | null
  readonly updatedAt?: number
}

export type PelagoRefArtifactRecord = {
  readonly id: string
  readonly title: string
  readonly verdict: string
  readonly spanCount: number
  readonly producerBotId?: string | null
  readonly sessionId?: string | null
  readonly sourceLabel?: string | null
  readonly summary?: string | null
  readonly fullText?: string | null
  readonly readFullText?: () => Promise<string | null> | string | null
  readonly createdAt?: number
}

export type PelagoRefCronRecord = {
  readonly id: string
  readonly name: string
  readonly schedule: string
  readonly enabled: boolean
  readonly botId?: string | null
  readonly lastStatus?: string | null
  readonly prompt?: string | null
  readonly updatedAt?: number
}

export type PelagoRefPrRecord = {
  readonly id: string
  readonly number: number
  readonly title: string
  readonly branch: string
  readonly status: string
  readonly botId?: string | null
  readonly worktreeId?: string | null
  readonly ciStatus?: string | null
  readonly url?: string | null
  readonly summary?: string | null
  readonly updatedAt?: number
}

export type PelagoReferenceDataSources = {
  readonly scratchPool: PelagoScratchPool
  readonly listWorktrees?: () => Promise<readonly PelagoRefWorkspaceRecord[]> | readonly PelagoRefWorkspaceRecord[]
  readonly listWorkspaceFiles?: (
    workspacePath: string,
    query: string,
    limit: number
  ) => Promise<readonly string[]> | readonly string[]
  readonly listBots?: () => Promise<readonly PelagoRefBotRecord[]> | readonly PelagoRefBotRecord[]
  readonly listChats?: () => Promise<readonly PelagoRefChatRecord[]> | readonly PelagoRefChatRecord[]
  readonly listSops?: () => Promise<readonly PelagoRefSopRecord[]> | readonly PelagoRefSopRecord[]
  readonly listApprovals?: () => Promise<readonly PelagoRefApprovalRecord[]> | readonly PelagoRefApprovalRecord[]
  readonly listTasks?: () => Promise<readonly PelagoRefTaskRecord[]> | readonly PelagoRefTaskRecord[]
  readonly listMemories?: () => Promise<readonly PelagoRefMemoryRecord[]> | readonly PelagoRefMemoryRecord[]
  readonly listArtifacts?: () => Promise<readonly PelagoRefArtifactRecord[]> | readonly PelagoRefArtifactRecord[]
  readonly listCrons?: () => Promise<readonly PelagoRefCronRecord[]> | readonly PelagoRefCronRecord[]
  readonly listPrs?: () => Promise<readonly PelagoRefPrRecord[]> | readonly PelagoRefPrRecord[]
}
