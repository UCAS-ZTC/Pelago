import { describe, expect, it } from 'vitest'
import {
  isDeltaResumeHandleStillActive,
  isPooledHandleInvalidatedByClear,
  normalizePelagoRoutingReason,
  PELAGO_MAX_ROUTING_REASON_LENGTH,
  PELAGO_PROVIDER_HANDLE_POOL_MAX,
  takeMatchingPooledProviderHandle,
  upsertPooledProviderHandle,
  type AgentSessionPooledProviderHandle
} from './pelago-provider-handle-pool'
import {
  encodePersistedAgentSessionProviderHandleChain,
  type AgentSessionProviderHandleLink
} from '../provider-handles/agent-session-provider-handle'
import { applyBotUpdates } from '../../../rpc-contract/bots-params'
import type { Bot } from '../../../bot-types'

const claudeHome = { variable: 'CLAUDE_CONFIG_DIR' as const, path: '/home/a/.claude' }
const codexHome = { variable: 'CODEX_HOME' as const, path: '/home/a/.codex' }
const otherClaudeHome = { variable: 'CLAUDE_CONFIG_DIR' as const, path: '/home/b/.claude' }

function makePooled(
  provider: AgentSessionPooledProviderHandle['provider'],
  sequence: number,
  overrides: Partial<AgentSessionPooledProviderHandle> = {}
): AgentSessionPooledProviderHandle {
  const link: AgentSessionProviderHandleLink = {
    linkId: `${provider}-link-${sequence}`,
    handle: {
      transport:
        provider === 'codex' ? 'codex-app-server' : provider === 'claude' ? 'claude-sdk' : 'acp',
      agent: provider,
      nativeId: `native-${provider}-${sequence}`
    },
    origin: 'created',
    mintedAtFence: 1,
    observedAt: 1000 + sequence
  }
  return {
    provider,
    accountHome: provider === 'codex' ? codexHome : claudeHome,
    handleChain: encodePersistedAgentSessionProviderHandleChain([link]),
    lastSyncedAt: { epoch: 'e1', sequence },
    launchDirectory: '/repo/app',
    savedAt: 2000 + sequence,
    ...overrides
  }
}

describe('pelago-provider-handle-pool', () => {
  it('evicts the least recently saved provider beyond LRU-4 and deduplicates by provider', () => {
    let pool: AgentSessionPooledProviderHandle[] = []
    pool = upsertPooledProviderHandle(pool, makePooled('claude', 1))
    pool = upsertPooledProviderHandle(pool, makePooled('codex', 2))
    pool = upsertPooledProviderHandle(pool, makePooled('antigravity', 3))
    pool = upsertPooledProviderHandle(pool, makePooled('opencode', 4))
    pool = upsertPooledProviderHandle(pool, makePooled('claude', 5))
    pool = upsertPooledProviderHandle(pool, makePooled('grok', 6))

    expect(pool).toHaveLength(PELAGO_PROVIDER_HANDLE_POOL_MAX)
    expect(pool.map((e) => e.provider)).toEqual(['antigravity', 'opencode', 'claude', 'grok'])
    expect(pool.find((e) => e.provider === 'claude')?.lastSyncedAt.sequence).toBe(5)
  })

  it('requires exact provider, accountHome, launchDirectory, and epoch match for Delta Resume', () => {
    const pool = [makePooled('claude', 12), makePooled('opencode', 20)]

    expect(
      takeMatchingPooledProviderHandle(pool, {
        provider: 'claude',
        accountHome: otherClaudeHome,
        launchDirectory: '/repo/app',
        epoch: 'e1'
      })
    ).toBeNull()

    expect(
      takeMatchingPooledProviderHandle(pool, {
        provider: 'opencode',
        accountHome: claudeHome,
        launchDirectory: '/repo/other',
        epoch: 'e1'
      })
    ).toBeNull()

    expect(
      takeMatchingPooledProviderHandle(pool, {
        provider: 'claude',
        accountHome: claudeHome,
        launchDirectory: '/repo/app',
        epoch: 'e2'
      })
    ).toBeNull()

    const hit = takeMatchingPooledProviderHandle(pool, {
      provider: 'claude',
      accountHome: claudeHome,
      launchDirectory: '/repo/app',
      epoch: 'e1'
    })
    expect(hit).not.toBeNull()
    expect(hit?.matched.lastSyncedAt.sequence).toBe(12)
    expect(hit?.decodedChain[0]?.linkId).toBe('claude-link-12')
    expect(hit?.remaining.map((e) => e.provider)).toEqual(['opencode'])
  })

  it('falls back from delta mode once a resumed chain mints a fresh replacement handle', () => {
    const base: AgentSessionProviderHandleLink = {
      linkId: 'claude-link-12',
      handle: { transport: 'claude-sdk', agent: 'claude', nativeId: 'native-1' },
      origin: 'created',
      mintedAtFence: 1,
      observedAt: 1000
    }
    const resumed: AgentSessionProviderHandleLink = {
      ...base,
      linkId: 'claude-resumed-13',
      origin: 'resumed',
      mintedAtFence: 3
    }
    const replaced: AgentSessionProviderHandleLink = {
      linkId: 'claude-fresh-14',
      handle: { transport: 'claude-sdk', agent: 'claude', nativeId: 'native-new' },
      origin: 'created',
      mintedAtFence: 4,
      observedAt: 2000
    }
    const handoff = {
      mode: 'delta' as const,
      deltaAfterSequence: 12,
      deltaFromHandleLinkId: 'claude-link-12'
    }

    expect(isDeltaResumeHandleStillActive([base], handoff)).toBe(true)
    expect(isDeltaResumeHandleStillActive([base, resumed], handoff)).toBe(true)
    expect(isDeltaResumeHandleStillActive([base, resumed, replaced], handoff)).toBe(false)
    expect(isDeltaResumeHandleStillActive([replaced], handoff)).toBe(false)
    expect(isDeltaResumeHandleStillActive([base], { mode: 'excerpt' })).toBe(false)
  })

  it('preserves and restores per-agent launch options across provider switches', () => {
    const baseBot = {
      id: 'bot-1',
      name: 'Alice',
      hostId: 'local',
      folder: 'alice',
      folderWorkspaceId: 'ws-alice',
      agent: 'antigravity',
      avatar: null,
      paused: false,
      launch: { model: 'gemini-2.5-pro', options: { effort: 'high' } },
      notifications: { done: true, needsYou: true },
      members: [],
      slack: null,
      linear: null,
      github: null,
      chatSessionId: 'sess-1',
      createdAt: 1,
      updatedAt: 1
    } as unknown as Bot

    const onOpenCode = applyBotUpdates(baseBot, {
      agent: 'opencode',
      launch: { model: 'deepseek/deepseek-chat' }
    })
    expect(onOpenCode.agent).toBe('opencode')
    expect(onOpenCode.launch).toEqual({ model: 'deepseek/deepseek-chat' })
    expect(onOpenCode.launchByAgent).toEqual({
      antigravity: { model: 'gemini-2.5-pro', options: { effort: 'high' } },
      opencode: { model: 'deepseek/deepseek-chat' }
    })

    const backToAgy = applyBotUpdates(onOpenCode, { agent: 'antigravity' })
    expect(backToAgy.agent).toBe('antigravity')
    expect(backToAgy.launch).toEqual({ model: 'gemini-2.5-pro', options: { effort: 'high' } })

    const toCodexFresh = applyBotUpdates(backToAgy, { agent: 'codex' })
    expect(toCodexFresh.launch).toBeUndefined()
    expect(toCodexFresh.launchByAgent?.antigravity?.model).toBe('gemini-2.5-pro')

    const patchedActive = applyBotUpdates(backToAgy, {
      launchByAgent: { antigravity: { model: 'gemini-2.5-flash' } }
    })
    expect(patchedActive.launch).toEqual({ model: 'gemini-2.5-flash' })
  })

  it('rejects pooled handles superseded by a non-switch /clear boundary', () => {
    const entry = makePooled('claude', 12, { savedAt: 5000 })
    const switchBoundary = { operationId: 'switch:6000:2:codex', afterFence: 2, clearedAt: 6000 }
    const clearBoundary = { operationId: 'deadbeef-clear', afterFence: 3, clearedAt: 6000 }
    expect(isPooledHandleInvalidatedByClear(entry, switchBoundary)).toBe(false)
    expect(isPooledHandleInvalidatedByClear(entry, clearBoundary)).toBe(true)
    expect(
      takeMatchingPooledProviderHandle([entry], {
        provider: 'claude',
        accountHome: claudeHome,
        launchDirectory: '/repo/app',
        epoch: 'e1',
        activeBoundary: clearBoundary
      })
    ).toBeNull()
  })

  it('strips control characters and clamps routingReason surrogate-safely to 320 code units', () => {
    expect(normalizePelagoRoutingReason('  \u0000\u001b\n  ')).toBeUndefined()
    const longEmoji = `${'a'.repeat(319)}🚀tail`
    const normalized = normalizePelagoRoutingReason(`hi\u0007\n${longEmoji}`)
    expect(normalized).toBeDefined()
    expect(normalized!.length).toBeLessThanOrEqual(PELAGO_MAX_ROUTING_REASON_LENGTH)
    expect(normalized).not.toMatch(/\p{Cc}/u)
    // Ensure no trailing lone high surrogate
    const lastCode = normalized!.charCodeAt(normalized!.length - 1)
    expect(lastCode >= 0xd800 && lastCode <= 0xdbff).toBe(false)
  })
})
