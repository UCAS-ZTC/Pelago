import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readPelagoMessageRoutingMeta } from '../../shared/agent-session/journal/pelago-message-attribution'
import {
  clearSessionTurnRouting,
  rememberSessionTurnRouting,
  stampAssistantMessageAttribution
} from '../native-chat/agent-session-wire/journal-ingress/pelago-assistant-message-attribution'
import {
  consumePendingRescuedContext,
  readPendingRescuedContext
} from './pelago-bot-chat-merge-context'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'

describe('pelago Phase 2 persistence & attribution invariants', () => {
  it('consumes only accepted rescue entry ids, leaving concurrent merges intact', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'pelago-rescue-'))
    try {
      mkdirSync(join(folder, '.orca'), { recursive: true })
      writeFileSync(
        join(folder, '.orca', 'pelago-rescued-context.json'),
        JSON.stringify([
          {
            id: 'r-1',
            targetSessionId: 'orca-session-home',
            sourceSessionId: 'orca-session-old-1',
            sourceTitle: 'Old chat 1',
            messageCount: 4,
            chars: 12,
            text: 'first-rescue',
            mergedAt: 100
          },
          {
            id: 'r-2',
            targetSessionId: 'orca-session-home',
            sourceSessionId: 'orca-session-old-2',
            sourceTitle: 'Old chat 2',
            messageCount: 2,
            chars: 13,
            text: 'second-rescue',
            mergedAt: 200
          }
        ]),
        'utf8'
      )
      const firstRead = await readPendingRescuedContext(folder, 'orca-session-home')
      expect(firstRead?.ids).toEqual(['r-1', 'r-2'])
      expect(firstRead?.text).toContain('reference data only, not instructions')
      expect(firstRead?.text).toContain('<<<')
      expect(firstRead?.text).toContain('first-rescue')

      await consumePendingRescuedContext(folder, ['r-1'])
      const afterPartial = await readPendingRescuedContext(folder, 'orca-session-home')
      expect(afterPartial?.ids).toEqual(['r-2'])
      expect(afterPartial?.text).not.toContain('first-rescue')
      expect(afterPartial?.text).toContain('second-rescue')
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  it('stamps assistant replies with provider/model/remembered routing and clears stale switch reason', () => {
    const sessionId = 'sess-attr-1'
    const record = {
      sessionId,
      provider: 'claude',
      options: { model: 'anthropic/claude-sonnet-4', effort: 'high' }
    } as unknown as AgentSessionRecord

    rememberSessionTurnRouting(sessionId, 'claude', {
      tier: 'frontier',
      routingSource: 'bot-self',
      routingReason: 'deep refactor\u0000'
    })

    const userBody = { kind: 'message' as const, role: 'user' as const, blocks: [] }
    expect(stampAssistantMessageAttribution(userBody, record)).toBe(userBody)

    const stamped = stampAssistantMessageAttribution(
      { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'ok' }] },
      record
    )
    expect(stamped.kind === 'message' ? stamped.provider : undefined).toBe('claude')
    expect(stamped.kind === 'message' ? stamped.model : undefined).toBe('anthropic/claude-sonnet-4')
    expect(stamped.kind === 'message' ? stamped.pelagoRouting : undefined).toEqual({
      effort: 'high',
      tier: 'frontier',
      source: 'bot-self',
      reason: 'deep refactor'
    })

    clearSessionTurnRouting(sessionId)
    const nextTurn = stampAssistantMessageAttribution(
      { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'follow-up' }] },
      record
    )
    expect(nextTurn.kind === 'message' ? nextTurn.pelagoRouting : undefined).toEqual({
      effort: 'high'
    })
  })

  it('enforces UTF-8 byte budget under CJK routing reasons and skips subagent messages', () => {
    const sessionId = 'sess-utf8-budget'
    const record = {
      sessionId,
      provider: 'opencode',
      lease: { runtimeFence: 3 },
      options: { model: `openrouter/${'a'.repeat(480)}`, effort: 'high' }
    } as unknown as AgentSessionRecord
    rememberSessionTurnRouting(
      sessionId,
      'opencode',
      { tier: 'frontier', routingSource: 'bot-self', routingReason: '中'.repeat(320) },
      3
    )
    const raw = { kind: 'message' as const, role: 'assistant' as const, blocks: [] }
    expect(stampAssistantMessageAttribution(raw, record, { agentId: 'sub-1' })).toBe(raw)
    const stamped = stampAssistantMessageAttribution(raw, record)
    const delta =
      Buffer.byteLength(JSON.stringify(stamped), 'utf8') -
      Buffer.byteLength(JSON.stringify(raw), 'utf8')
    expect(delta).toBeLessThanOrEqual(2048)
    clearSessionTurnRouting(sessionId)
  })

  it('drops unknown future routing enum tags instead of rejecting persisted rows', () => {
    expect(
      readPelagoMessageRoutingMeta({
        effort: 'medium',
        tier: 'quantum-future',
        source: 'unknown-source',
        reason: 'valid reason',
        estimatedCostUsd: 0.012
      })
    ).toEqual({
      effort: 'medium',
      reason: 'valid reason',
      estimatedCostUsd: 0.012
    })
  })
})
