// What ends an open request and what does not, at the real hooks of the host.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentTurnOutcome } from '../../../shared/agent-status/lifecycle/agent-turn-outcome'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  installToolEntrance,
  stopAutomaticToolRequests,
  stopToolRequestsOfEmployee,
  toolEntranceTurnEnded
} from './tool-entrance-runtime'
import type { ToolEntrance } from './tool-entrance'

const deliver = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('./tool-entrance-delivery', () => ({ deliverToolResults: deliver }))
vi.mock('../../automations/emergency-stop/automation-emergency-stop-session-origin', () => ({
  isAutomaticSessionOrigin: async (_runtime: unknown, sessionId: string) => sessionId === 'scheduled'
}))

let runtime: OrcaRuntimeService
let entrance: ToolEntrance
let signals: Map<string, AbortSignal>

function openRequest(sessionId: string, botId = 'ada'): void {
  void entrance.tickets.call({
    botId,
    sessionId,
    tool: 'server_run',
    args: {},
    label: 'server_run',
    callerGone: new AbortController().signal,
    run: (signal) => {
      signals.set(sessionId, signal)
      return new Promise(() => {})
    }
  })
}

beforeEach(() => {
  signals = new Map()
  const store = { saveToolTicket: async () => {}, markToolTicketDelivered: async () => {} }
  runtime = { pelagoOrg: { store: () => store } } as unknown as OrcaRuntimeService
  entrance = installToolEntrance(runtime)
})
afterEach(() => {
  entrance.tickets.stopWhere(() => true)
  deliver.mockClear()
})

describe('an open request of the tool entrance', () => {
  it('ends when somebody stops the turn, in that chat only', () => {
    openRequest('chat-1')
    openRequest('chat-2')
    toolEntranceTurnEnded(runtime, 'chat-1', 'turn-1', { outcome: 'cancellation' })
    expect(signals.get('chat-1')?.aborted).toBe(true)
    expect(signals.get('chat-2')?.aborted).toBe(false)
    expect(deliver).not.toHaveBeenCalled()
  })

  it.each<AgentTurnOutcome | undefined>(['success', 'failure', 'interruption', 'unconfirmed', undefined])(
    'goes on when the turn ends otherwise (%s)',
    (outcome) => {
      openRequest('chat-1')
      toolEntranceTurnEnded(runtime, 'chat-1', 'turn-1', outcome ? { outcome } : undefined)
      expect(signals.get('chat-1')?.aborted).toBe(false)
      expect(deliver).toHaveBeenCalledTimes(1)
    }
  )

  it('ends with all automatic runs when it belongs to one, and with its employee', async () => {
    openRequest('scheduled')
    openRequest('owner-chat')
    openRequest('bobs', 'bob')
    await stopAutomaticToolRequests(runtime)
    expect(signals.get('scheduled')?.aborted).toBe(true)
    expect(signals.get('owner-chat')?.aborted).toBe(false)
    stopToolRequestsOfEmployee('bob')
    expect(signals.get('bobs')?.aborted).toBe(true)
    expect(signals.get('owner-chat')?.aborted).toBe(false)
  })
})
