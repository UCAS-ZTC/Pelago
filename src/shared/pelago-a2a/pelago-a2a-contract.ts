// Shared contracts for Pelago Phase 3 A2A Cross-Team Interoperability (Agent Card, Server, Peers & Tasks).
import type { PelagoTaskState } from '../ztc-bots/pelago-verified-artifact-contract'

export const PELAGO_A2A_PROTOCOL_VERSION = '0.2.5' as const
export const PELAGO_A2A_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,62}$/i
export const PELAGO_A2A_DEFAULT_PORT = 47835
export const PELAGO_A2A_MAX_BODY_BYTES = 256 * 1024
export const PELAGO_A2A_MAX_PEERS = 64
export const PELAGO_A2A_MAX_TOKENS = 32
export const PELAGO_A2A_MAX_SSE_STREAMS = 8

export type PelagoA2aMessagePart =
  | { kind: 'text'; text: string; metadata?: Record<string, unknown> }
  | { kind: 'data'; data: Record<string, unknown>; metadata?: Record<string, unknown> }
  | {
      kind: 'file'
      file: {
        uri?: string
        name?: string
        mimeType?: string
      }
      metadata?: Record<string, unknown>
    }

export type PelagoA2aMessage = {
  role: 'user' | 'agent'
  parts: PelagoA2aMessagePart[]
  messageId?: string
  taskId?: string
  contextId?: string
  metadata?: Record<string, unknown>
}

export type PelagoA2aTaskArtifact = {
  artifactId: string
  name?: string
  description?: string
  parts: PelagoA2aMessagePart[]
  metadata?: Record<string, unknown>
}

export type PelagoA2aTask = {
  id: string
  contextId: string
  status: {
    state: PelagoTaskState
    timestamp: string
    message?: PelagoA2aMessage
  }
  artifacts?: PelagoA2aTaskArtifact[]
  metadata?: Record<string, unknown>
}

export type PelagoA2aAgentSkill = {
  id: string
  name: string
  description: string
  tags?: string[]
  inputModes?: string[]
  outputModes?: string[]
  pelago?: {
    pipelineId: string
    hasGroundingGate: boolean
    maxTotalCostUsd: number | null
  }
}

export type PelagoA2aAgentCard = {
  name: string
  description: string
  url: string
  version: string
  protocolVersion: string
  capabilities: {
    streaming: boolean
    pushNotifications: boolean
    stateTransitionHistory: boolean
  }
  defaultInputModes: string[]
  defaultOutputModes: string[]
  authentication?: {
    schemes: string[]
  }
  skills: PelagoA2aAgentSkill[]
  pelago?: {
    verifiedArtifacts: true
    groundingEngine: 'utf16-deterministic'
  }
}

export type PelagoA2aClientTokenMeta = {
  tokenId: string
  label: string
  tokenTail: string
  /** Pipeline IDs this bearer token is authorized to invoke (`*` = all exposed pipelines). */
  allowedSkillIds: string[]
  maxRequestsPerHour: number
  maxCostUsdPerRun: number
  enabled: boolean
  createdAt: number
  lastUsedAt: number | null
}

export type PelagoA2aServerConfig = {
  enabled: boolean
  bindHost: '127.0.0.1' | '0.0.0.0'
  port: number
  publicBaseUrl: string | null
  /** Whether unauthenticated GET /.well-known/agent-card.json is served (auto-false recommended on 0.0.0.0). */
  publicCard: boolean
  companyName: string
  companyDescription: string
  exposedPipelineIds: string[]
  tokens: PelagoA2aClientTokenMeta[]
}

export type PelagoA2aPeerAuthKind = 'none' | 'bearer'

export type PelagoA2aPeerConfig = {
  peerId: string
  name: string
  cardUrl: string
  endpointUrl: string
  allowPrivateNetwork: boolean
  authKind: PelagoA2aPeerAuthKind
  hasToken: boolean
  tokenTail?: string
  enabled: boolean
  cachedCard: PelagoA2aAgentCard | null
  lastProbedAt: number | null
  lastProbeError: string | null
  createdAt: number
  updatedAt: number
}

export type PelagoA2aPersistedConfig = {
  version: 1
  server: PelagoA2aServerConfig
  peers: PelagoA2aPeerConfig[]
}

export type PelagoA2aStatusSnapshot = {
  server: PelagoA2aServerConfig & {
    listening: boolean
    listeningPort: number | null
    cardUrl: string | null
    endpointUrl: string | null
    activeStreams: number
    lastError: string | null
  }
  agentCard: PelagoA2aAgentCard
  peers: PelagoA2aPeerConfig[]
  vaultProtection: string | null
}
