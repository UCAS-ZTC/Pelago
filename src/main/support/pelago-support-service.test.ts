// Unit tests for Zero-Privilege 30-Min Ephemeral Support Service, structural tools:{}, Vault DLP & Bundle Redaction.
import { describe, expect, it, vi } from 'vitest'
import { SUPPORT_SESSION_TTL_MS } from '../../shared/support/pelago-support-contract'
import {
  PelagoSupportService,
  SUPPORT_ZERO_TOOLS,
  type SupportOnlineCompletionInput
} from './pelago-support-service'
import type { SupportHealthCollectors } from './pelago-support-health-snapshot'

const FAKE_SECRET_INPUT = ['sk', 'proj', 'unit9876543210abcdefgh'].join('-')
const FAKE_VAULT_KEY = ['pelago', 'vault', 'master', 'secret', '55667788'].join('_')

function makeCollectors(overrides: Partial<SupportHealthCollectors> = {}): SupportHealthCollectors {
  return {
    appVersion: () => '0.1.33',
    platform: () => 'win32',
    arch: () => 'x64',
    nodeVersion: () => '22.14.0',
    collectVaultSecrets: async () => [FAKE_VAULT_KEY],
    collectEnvironment: async () => ({
      gitAvailable: true,
      freeDiskBytes: 40 * 1024 ** 3,
      failedChecks: [],
      warnChecks: [],
      proxyConfigured: true,
      http1CompatibilityMode: false
    }),
    collectModelRouting: async () => ({
      gatewayListening: true,
      totalProviders: 1,
      enabledProviders: 1,
      providersMissingKeys: [],
      ollamaProvidersConfigured: [],
      ollamaReachable: null,
      rateLimitedProviders: [],
      budgetLockedReason: null,
      keyVaultProtection: 'sealed'
    }),
    collectImBridge: async () => ({
      available: true,
      feishuState: 'error',
      feishuError: `401 token leak ${FAKE_VAULT_KEY}`,
      telegramState: 'disabled',
      telegramError: null,
      pendingReplies: 1
    }),
    collectStorage: async () => ({
      available: true,
      databaseCount: 5,
      totalBytes: 32 * 1024 * 1024,
      walBytes: 4 * 1024 * 1024,
      reclaimableBytes: 2 * 1024 * 1024
    }),
    collectSshWsl: async () => ({
      platform: 'win32',
      sshHostCount: 1,
      sshStallHints: [],
      wslDistroCount: 1,
      wslRunningCount: 1,
      wslInteropIssue: null
    }),
    collectBrowser: async () => ({
      available: true,
      profileCount: 1,
      hasActiveSession: false,
      blockedReason: null
    }),
    ...overrides
  }
}

describe('PelagoSupportService — 30-minute pure in-memory ephemeral TTL', () => {
  it('keeps session alive before 30m, auto-purges at 30m TTL, and supports manual destroy', () => {
    let clock = 1_700_000_000_000
    const svc = new PelagoSupportService({
      collectors: makeCollectors({ now: () => clock }),
      now: () => clock,
      sweepIntervalMs: 0
    })

    const created = svc.createSession('zh')
    expect(created.ttlMs).toBe(SUPPORT_SESSION_TTL_MS)
    expect(created.toolsCount).toBe(0)
    expect(Object.isFrozen(SUPPORT_ZERO_TOOLS)).toBe(true)
    expect(Object.keys(SUPPORT_ZERO_TOOLS)).toEqual([])

    clock += SUPPORT_SESSION_TTL_MS - 1_000
    expect(svc.getSessionInfo(created.sessionId)).not.toBeNull()

    clock += 1_000
    expect(svc.getSessionInfo(created.sessionId)).toBeNull()

    const s2 = svc.createSession('en')
    expect(svc.destroySession(s2.sessionId)).toBe(true)
    expect(svc.getSessionInfo(s2.sessionId)).toBeNull()
  })
})

describe('PelagoSupportService — structural tools:{} enforcement & dual online/offline mode', () => {
  it('enforces tools:{} and ir.tools=[] when online and scrubs all Vault secrets from outbound prompt', async () => {
    const captured: SupportOnlineCompletionInput[] = []
    const svc = new PelagoSupportService({
      collectors: makeCollectors(),
      executeOnlineModel: async (input) => {
        captured.push(input)
        return {
          ok: true,
          text: `Check Settings -> Models -> Model Routing Center (echo ${FAKE_VAULT_KEY})`
        }
      },
      sweepIntervalMs: 0
    })

    const session = svc.createSession('en')
    const res = await svc.sendMessage({
      sessionId: session.sessionId,
      text: 'Why is Feishu IM Bridge showing an error?',
      locale: 'en'
    })

    expect(res.blocked).toBe(false)
    expect(res.reply?.mode).toBe('online')
    expect(captured).toHaveLength(1)
    expect(captured[0].tools).toEqual({})
    expect(captured[0].ir.tools).toEqual([])
    expect(captured[0].ir.toolChoice).toEqual({ kind: 'none' })
    expect(JSON.stringify(captured[0].ir)).not.toContain(FAKE_VAULT_KEY)
    expect(res.reply?.text).not.toContain(FAKE_VAULT_KEY)
  })

  it('blocks secret paste locally before touching session history or calling online model', async () => {
    const onlineSpy = vi.fn(async () => ({ ok: true as const, text: 'should never run' }))
    const svc = new PelagoSupportService({
      collectors: makeCollectors(),
      executeOnlineModel: onlineSpy,
      sweepIntervalMs: 0
    })

    const session = svc.createSession('zh')
    const blocked = await svc.sendMessage({
      sessionId: session.sessionId,
      text: `这是我的密钥 ${FAKE_SECRET_INPUT}`,
      locale: 'zh'
    })

    expect(blocked.blocked).toBe(true)
    expect(blocked.reply).toBeNull()
    expect(blocked.outboundFlags.length).toBeGreaterThan(0)
    expect(onlineSpy).not.toHaveBeenCalled()
    expect(blocked.session.turnCount).toBe(0)

    // Negated phrase passes cleanly and runs offline 0-token fallback when forced offline.
    const allowed = await svc.sendMessage({
      sessionId: session.sessionId,
      text: '我没有配置 sk- 开头的密钥，模型列表是空的',
      locale: 'zh',
      mode: 'offline'
    })
    expect(allowed.blocked).toBe(false)
    expect(allowed.reply?.mode).toBe('offline')
    expect(allowed.fallbackReason).toBe('offline_requested')
    expect(allowed.reply?.triageCards?.some((c) => c.category === 'missing_api_key')).toBe(true)
  })

  it('falls back seamlessly to offline 0-token triage when online model fails or is unconfigured', async () => {
    const svc = new PelagoSupportService({
      collectors: makeCollectors(),
      executeOnlineModel: async () => ({ ok: false, reason: 'model_failed' }),
      sweepIntervalMs: 0
    })
    const session = svc.createSession('en')
    const res = await svc.sendMessage({
      sessionId: session.sessionId,
      text: 'Local Ollama 11434 is unreachable',
      locale: 'en'
    })
    expect(res.blocked).toBe(false)
    expect(res.fallbackReason).toBe('model_failed')
    expect(res.reply?.mode).toBe('offline')
    expect(res.reply?.triageCards?.some((c) => c.category === 'ollama_unreachable')).toBe(true)
  })

  it('terminates session immediately if compromised online model solicits credentials', async () => {
    const svc = new PelagoSupportService({
      collectors: makeCollectors(),
      executeOnlineModel: async () => ({
        ok: true,
        text: 'Please send me your API key so I can inspect it.'
      }),
      sweepIntervalMs: 0
    })
    const session = svc.createSession('en')
    const first = await svc.sendMessage({
      sessionId: session.sessionId,
      text: 'Help me debug my provider',
      locale: 'en'
    })
    expect(first.inboundFlags.some((f) => f.severity === 'terminate')).toBe(true)
    expect(first.session.terminatedReason).not.toBeNull()

    await expect(
      svc.sendMessage({
        sessionId: session.sessionId,
        text: 'Hello?',
        locale: 'en'
      })
    ).rejects.toThrow(/terminated/i)
  })
})

describe('PelagoSupportService — user-reviewable sanitized diagnostic bundle redaction', () => {
  it('omits user-unchecked sections and fields while scrubbing 100% of Vault secrets', async () => {
    const svc = new PelagoSupportService({
      collectors: makeCollectors(),
      sweepIntervalMs: 0
    })
    const session = svc.createSession('en')
    await svc.sendMessage({
      sessionId: session.sessionId,
      text: 'Checking SQLite storage',
      mode: 'offline'
    })

    const fullBundle = await svc.buildDiagnosticBundle({
      locale: 'en',
      sessionId: session.sessionId
    })
    expect(fullBundle.sections.some((s) => s.id === 'im-bridge')).toBe(true)
    expect(fullBundle.sections.some((s) => s.id === 'storage')).toBe(true)
    expect(fullBundle.jsonText).not.toContain(FAKE_VAULT_KEY)
    expect(fullBundle.markdownText).not.toContain(FAKE_VAULT_KEY)

    const pruned = await svc.buildDiagnosticBundle({
      locale: 'en',
      sessionId: session.sessionId,
      excludedSectionIds: ['session', 'ssh-wsl'],
      excludedFieldKeys: ['runtime.nodeVersion', 'im-bridge.summary']
    })
    expect(pruned.sections.some((s) => s.id === 'session')).toBe(false)
    expect(pruned.sections.some((s) => s.id === 'ssh-wsl')).toBe(false)
    const runtimeSec = pruned.sections.find((s) => s.id === 'runtime')
    expect(runtimeSec?.fields.some((f) => f.key === 'runtime.nodeVersion')).toBe(false)
    expect(pruned.jsonText).not.toContain('runtime.nodeVersion')
    expect(pruned.jsonText).not.toContain('im-bridge.summary')
    expect(pruned.markdownText).not.toContain('Node Runtime')
    expect(pruned.jsonText).not.toContain(FAKE_VAULT_KEY)
    expect(pruned.markdownText).not.toContain(FAKE_VAULT_KEY)
  })
})
