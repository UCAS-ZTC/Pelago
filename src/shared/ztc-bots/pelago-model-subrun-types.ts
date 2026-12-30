// Shared types for persistent async/sync `pelago bot model run` subtask records.
import type { BotAgent } from '../bot-types'
import type {
  PelagoModelSpecialty,
  PelagoRoutableTier
} from './pelago-model-registry-schema'

export const PELAGO_MODEL_SUBRUN_STATUSES = [
  'running',
  'completed',
  'failed',
  'timeout',
  'canceled'
] as const
export type PelagoModelSubrunStatus = (typeof PELAGO_MODEL_SUBRUN_STATUSES)[number]

export const PELAGO_MODEL_SUBRUN_DELIVERY_STATES = [
  'pending',
  'delivered_in_turn',
  'woken',
  'none'
] as const
export type PelagoModelSubrunDeliveryState =
  (typeof PELAGO_MODEL_SUBRUN_DELIVERY_STATES)[number]

export type PelagoModelSubrunRecord = {
  runId: string
  botId: string
  callerSessionId: string | null
  callerTurnId: string | null
  batchKey: string | null
  childSessionId: string
  asyncMode: boolean
  actsForOwner: boolean
  agent: BotAgent
  providerId: string | null
  model: string | null
  tier: PelagoRoutableTier
  specialty: PelagoModelSpecialty | null
  promptPreview: string
  status: PelagoModelSubrunStatus
  summary: string | null
  modifiedFiles: string[]
  errorMessage: string | null
  deliveryState: PelagoModelSubrunDeliveryState
  startedAt: number
  settledAt: number | null
  updatedAt: number
}
