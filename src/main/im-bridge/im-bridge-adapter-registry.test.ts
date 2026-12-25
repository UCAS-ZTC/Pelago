// Registry & 3rd-channel extensibility tests for IM Bridge Channel Adapter Registry (R1-19).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultImBridgeConfigFile } from '../../shared/im-bridge/im-bridge-schemas'
import {
  createDefaultImChannelAdapterRegistry,
  type ImChannelAdapter
} from './im-bridge-adapter-registry'
import { ImBridgeChannelTransports } from './im-bridge-channel-transports'
import { createImBridgeConfigStore } from './im-bridge-config-store'
import { runImBridgeChannelDiagnostic } from './im-bridge-diagnostics-runner'
import { assertImChannelReadyForPairing } from './im-bridge-owner-dispatch'
import { ImBridgeSqliteStore } from './im-bridge-sqlite-store'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

type MockImConfig = { enabled: boolean; endpoint: string }
type MockImPatch = Partial<{ enabled: boolean; endpoint: string; token: string | null }>

function buildMockImAdapter(events: string[]): ImChannelAdapter<MockImConfig, MockImPatch> {
  return {
    id: 'mock-im',
    defaultConfig: () => ({ enabled: false, endpoint: '' }),
    isEnabled: (cfg) => cfg.enabled,
    isConfigured: (cfg, secret) => Boolean(cfg.endpoint && secret),
    extractSecretPatch: (patch) => patch.token,
    applyConfigPatch: (prev, patch) => ({
      ...prev,
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(patch.endpoint !== undefined ? { endpoint: patch.endpoint.trim() } : {})
    }),
    reconcileTransport: ({ config, secret, force, currentHandle, callbacks }) => {
      const cfg = config as unknown as MockImConfig
      if (!cfg.enabled) {
        currentHandle?.stop()
        callbacks.setStatus('disabled')
        return null
      }
      if (!cfg.endpoint || !secret) {
        currentHandle?.stop()
        callbacks.setStatus('error', 'mock-im endpoint and token required')
        return null
      }
      const fp = `${cfg.endpoint}:${secret}`
      if (!force && currentHandle?.fingerprint === fp) {
        return currentHandle
      }
      currentHandle?.stop()
      events.push(`start:${cfg.endpoint}`)
      callbacks.setStatus('connected', undefined, 'mock-bot')
      return {
        fingerprint: fp,
        stop: () => events.push('stop:mock-im'),
        notifyHostWake: () => events.push('wake:mock-im'),
        sendText: async ({ dmChatId, text }) => {
          events.push(`send:${dmChatId}:${text}`)
          return 'mock-msg-1'
        }
      }
    },
    diagnose: async ({ config, secret, checkedAt }) => {
      const cfg = config as unknown as MockImConfig
      const ok = Boolean(cfg.endpoint && secret)
      return {
        channel: 'feishu',
        checkedAt,
        ok,
        summary: ok ? 'mock-im ok' : 'mock-im missing config',
        checks: [{ id: 'mock', status: ok ? 'pass' : 'fail', label: 'Mock', detail: cfg.endpoint || 'missing' }]
      }
    }
  }
}

describe('ImChannelAdapterRegistry extensibility (R1-19)', () => {
  it('supports registering a 3rd channel (mock-im) for config, transport, diagnostics, pairing & sqlite counts without modifying core services', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'im-reg-'))
    tempDirs.push(dir)
    const events: string[] = []
    const registry = createDefaultImChannelAdapterRegistry().register(buildMockImAdapter(events))
    expect(registry.listIds()).toEqual(['feishu', 'telegram', 'mock-im'])

    const store = createImBridgeConfigStore({ dataDir: dir, registry })
    await expect(assertImChannelReadyForPairing(store, 'mock-im', registry)).rejects.toThrow(/Enable and configure mock-im/)

    const updated = await store.updateChannel('mock-im', {
      enabled: true,
      endpoint: 'https://mock.im.example/hook',
      token: 'mock-secret-xyz'
    })
    expect(updated).toEqual({ enabled: true, endpoint: 'https://mock.im.example/hook' })
    await expect(assertImChannelReadyForPairing(store, 'mock-im', registry)).resolves.toBeUndefined()

    const diag = await runImBridgeChannelDiagnostic(
      { configStore: store, getLocale: () => 'en', registry },
      'mock-im'
    )
    expect(diag.ok).toBe(true)
    expect(diag.summary).toBe('mock-im ok')

    const transports = new ImBridgeChannelTransports({
      onInboundMessage: vi.fn(async () => undefined),
      onCallbackTap: vi.fn(async () => ({ ok: false, toastType: 'info' as const, toastText: '' })),
      onTelegramUsernameLearned: vi.fn(),
      onStatusChanged: vi.fn(),
      registry
    })
    transports.reconcile(
      defaultImBridgeConfigFile(),
      { feishu: null, telegram: null, 'mock-im': 'mock-secret-xyz' },
      undefined,
      { 'mock-im': updated }
    )
    expect(transports.getMetrics('mock-im').state).toBe('connected')
    expect(transports.getMetrics('mock-im').botIdentity).toBe('mock-bot')

    const msgId = await transports.sendTextOrMarkdown({
      channel: 'mock-im' as 'feishu',
      dmChatId: 'chat-9',
      text: 'hello mock'
    })
    expect(msgId).toBe('mock-msg-1')

    transports.notifyHostWake()
    transports.stopAll()
    expect(events).toEqual([
      'start:https://mock.im.example/hook',
      'send:chat-9:hello mock',
      'wake:mock-im',
      'stop:mock-im'
    ])
    expect(transports.getMetrics('mock-im').state).toBe('disconnected')

    const db = ImBridgeSqliteStore.open(':memory:')
    try {
      const now = Date.now()
      db.upsertPendingReply({
        id: 'r1',
        sessionId: 's1',
        messageRef: 'm1',
        channel: 'mock-im' as 'feishu',
        dmChatId: 'chat-9',
        botId: 'b1',
        botName: 'Bot',
        createdAt: now,
        updatedAt: now,
        lastProgressAt: now,
        progressCount: 0,
        status: 'pending'
      })
      const counts = db.countDurableWork(now, registry.listIds())
      const replyCounts = counts.pendingRepliesByChannel as Record<string, number>
      expect(replyCounts.feishu).toBe(0)
      expect(replyCounts.telegram).toBe(0)
      expect(replyCounts['mock-im']).toBe(1)
    } finally {
      db.dispose()
    }
  })

  it('preserves Feishu and Telegram updateFeishu / updateTelegram compatibility', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'im-reg-compat-'))
    tempDirs.push(dir)
    const store = createImBridgeConfigStore({ dataDir: dir })
    const afterFeishu = await store.updateFeishu({
      enabled: true,
      appId: 'cli_123',
      appSecret: 'sec_feishu_abc'
    })
    expect(afterFeishu.feishu.enabled).toBe(true)
    expect(afterFeishu.feishu.appId).toBe('cli_123')
    expect(await store.vault.getSecret('feishu')).toBe('sec_feishu_abc')

    const afterTg = await store.updateTelegram({
      enabled: true,
      botToken: '123456:ABCDEF_token'
    })
    expect(afterTg.telegram.enabled).toBe(true)
    expect(await store.vault.getSecret('telegram')).toBe('123456:ABCDEF_token')
  })
})
