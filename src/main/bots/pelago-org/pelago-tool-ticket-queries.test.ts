import { describe, expect, it } from 'vitest'
import type { ToolTicketRow } from '../../pelago-tools/entrance/tool-tickets'
import { PelagoOrgStore } from './pelago-org-store'

const ticket: ToolTicketRow = {
  ticketId: 'T-1', botId: 'ada', sessionId: 'chat-1', tool: 'server_run', label: 'server_run · web',
  phase: 'sheet', resultText: null, isError: false, createdAt: 5
}

describe('open tool requests in the company database', () => {
  it('are kept until they were delivered, with their latest state', () => {
    const store = PelagoOrgStore.open(':memory:')
    try {
      store.saveToolTicket(ticket)
      store.saveToolTicket({ ...ticket, phase: 'settled', resultText: 'restarted' })
      expect(store.listUndeliveredToolTickets()).toEqual([
        { ...ticket, phase: 'settled', resultText: 'restarted' }
      ])
      store.markToolTicketDelivered('T-1')
      expect(store.listUndeliveredToolTickets()).toEqual([])
      // A late save of a stopped request does not bring it back.
      store.saveToolTicket({ ...ticket, phase: 'working' })
      expect(store.listUndeliveredToolTickets()).toEqual([])
    } finally {
      store.dispose()
    }
  })

  it('keep one address per chat; the older one ends', () => {
    const store = PelagoOrgStore.open(':memory:')
    try {
      store.saveToolEntranceKey({ sessionId: 'chat-1', botId: 'ada', keyHash: 'one' })
      store.saveToolEntranceKey({ sessionId: 'chat-1', botId: 'ada', keyHash: 'two' })
      expect(store.findToolEntranceKey('one')).toBeNull()
      expect(store.findToolEntranceKey('two')).toEqual({ sessionId: 'chat-1', botId: 'ada' })
      expect(store.readToolEntranceTold('chat-1')).toBeNull()
      store.saveToolEntranceTold('chat-1', 'five tools')
      // A new address of the same chat does not make it forget.
      store.saveToolEntranceKey({ sessionId: 'chat-1', botId: 'ada', keyHash: 'three' })
      expect(store.readToolEntranceTold('chat-1')).toBe('five tools')
    } finally {
      store.dispose()
    }
  })
})
