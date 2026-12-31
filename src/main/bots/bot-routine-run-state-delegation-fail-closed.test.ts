// Regression test for D059:
// readRuntimeBotRoutineRunInputs must fail closed (return null) whenever pelagoOrg delegation
// states are unreadable, so routine runs with pending delegations are never folded away.
import { describe, expect, it } from 'vitest'
import { readRuntimeBotRoutineRunInputs } from './bot-routine-run-state'

describe('readRuntimeBotRoutineRunInputs fails closed when org delegation states are unreadable (D059)', () => {
  it('returns null when readBotDelegationChatStates resolves to null or throws', async () => {
    const nullResult = await readRuntimeBotRoutineRunInputs(
      {
        pelagoOrg: {
          readBotDelegationChatStates: async () => null
        } as never,
        listPendingExternalCliAsks: () => []
      },
      'bot-1'
    )
    expect(nullResult).toBeNull()

    const errorResult = await readRuntimeBotRoutineRunInputs(
      {
        pelagoOrg: {
          readBotDelegationChatStates: async () => {
            throw new Error('EACCES: org database unreadable')
          }
        } as never,
        listPendingExternalCliAsks: () => []
      },
      'bot-1'
    )
    expect(errorResult).toBeNull()
  })
})
