// Conversations of its own program a chat went on from: at a natural end it begins a new one there, from overviews. The
// old ones stay the chat's: they are listed and deleted with it, and named here so that nothing of them is lost.
import type { AgentSessionRecord } from '../agent-session-record'
import {
  decodePersistedAgentSessionProviderHandleChain,
  encodePersistedAgentSessionProviderHandleChain,
  type AgentSessionProviderHandleLink,
  type PersistedAgentSessionProviderHandleLink,
  type StructuredAgentId
} from '../provider-handles/agent-session-provider-handle'

export type AgentSessionLeftThread = {
  provider: StructuredAgentId
  handleChain: PersistedAgentSessionProviderHandleLink[]
  leftAt: number
}

/** A chat of years; the oldest give way, and with them only their place in this list. */
const MAX_LEFT_THREADS = 200

export function isAgentSessionLeftThreads(value: unknown): value is AgentSessionLeftThread[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof entry.provider === 'string' &&
        typeof entry.leftAt === 'number' &&
        decodePersistedAgentSessionProviderHandleChain(entry.handleChain) !== null
    )
  )
}

export function withLeftThread(
  record: Pick<AgentSessionRecord, 'provider' | 'providerHandleChain' | 'leftProviderThreads'>,
  now: number
): { leftProviderThreads?: AgentSessionLeftThread[] } {
  const left = record.leftProviderThreads ?? []
  if (record.providerHandleChain.length === 0) {
    return left.length > 0 ? { leftProviderThreads: left } : {}
  }
  const entry: AgentSessionLeftThread = {
    provider: record.provider,
    handleChain: encodePersistedAgentSessionProviderHandleChain(record.providerHandleChain),
    leftAt: now
  }
  return { leftProviderThreads: [...left, entry].slice(-MAX_LEFT_THREADS) }
}

/** Every conversation of its present program that a chat held, the one it goes on in last. */
export function heldProviderThreads(
  record: Pick<AgentSessionRecord, 'provider' | 'providerHandleChain' | 'leftProviderThreads'>
): readonly AgentSessionProviderHandleLink[] {
  const left = record.leftProviderThreads?.filter(({ provider }) => provider === record.provider) ?? []
  return left.length === 0
    ? record.providerHandleChain
    : [
        ...left.flatMap(({ handleChain }) => decodePersistedAgentSessionProviderHandleChain(handleChain) ?? []),
        ...record.providerHandleChain
      ]
}
