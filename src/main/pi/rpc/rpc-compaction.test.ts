// Unit tests for Pi RPC manual /compact settlement and compaction-skipped presentation tagging.
import { describe, expect, it, vi } from 'vitest'
import { AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION } from '../../../shared/agent-session/conversation-context/agent-session-compaction'
import type { StructuredAgentSessionCommandRun } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { JsonlRpcResponseError } from '../../jsonl-rpc/peer-reply'
import { compactPiRpcSession } from './rpc-compaction'
import type { PiRpcSession } from './rpc-session'

function makeCommand(turnId = 'compact:pi-1'): StructuredAgentSessionCommandRun {
  return {
    clientMessageId: 'msg-1',
    turnId,
    identity: { provider: 'orca', clientMessageId: 'turn-1' },
    resultIdentity: { provider: 'orca', clientMessageId: 'res-1' },
    running: {
      kind: 'turn',
      turnId,
      state: 'running',
      userItemId: 'user-1',
      startedAt: 100
    }
  }
}

describe('compactPiRpcSession', () => {
  it('tags Pi session-too-small warning status with compaction-skipped presentation', async () => {
    const apply = vi.fn()
    const beginCommand = vi.fn()
    const commandCompleted = vi.fn()
    const commandRejected = vi.fn()
    const session = {
      connection: {
        request: vi.fn(async () => {
          throw new JsonlRpcResponseError('compact', 'Nothing to compact (session too small)')
        })
      },
      lane: { apply },
      turns: { beginCommand, commandCompleted, commandRejected }
    } as unknown as PiRpcSession

    const admission = await compactPiRpcSession(session, makeCommand('compact:pi-small'))
    expect(admission).toEqual({ state: 'accepted', providerIdentity: null })
    expect(beginCommand).toHaveBeenCalledTimes(1)
    expect(commandCompleted).toHaveBeenCalledTimes(1)
    expect(commandRejected).not.toHaveBeenCalled()
    expect(apply).toHaveBeenCalledWith([
      {
        type: 'item.close',
        item: 'compact-noop:compact:pi-small',
        body: {
          kind: 'status',
          tone: 'warning',
          text: 'Nothing to compact (session too small)',
          presentation: AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION
        }
      }
    ])
  })

  it('completes the command turn cleanly on successful Pi compaction', async () => {
    const commandCompleted = vi.fn()
    const session = {
      connection: { request: vi.fn(async () => ({})) },
      lane: { apply: vi.fn() },
      turns: { beginCommand: vi.fn(), commandCompleted, commandRejected: vi.fn() }
    } as unknown as PiRpcSession

    const admission = await compactPiRpcSession(session, makeCommand('compact:pi-ok'))
    expect(admission).toEqual({ state: 'accepted', providerIdentity: null })
    expect(commandCompleted).toHaveBeenCalledTimes(1)
  })
})
