// Unit tests for Offline 0-Token Deterministic Diagnostics & Triage Engine across all failure categories.
import { describe, expect, it } from 'vitest'
import { screenSupportModelInbound } from './pelago-support-dlp'
import {
  collectSupportHealthSnapshot,
  runOfflineDeterministicTriage,
  type SupportHealthCollectors
} from './pelago-support-triage'

const FORBIDDEN_BRAND_RE = /\b(?:Magpie|Model Fabric|Orca)\b|\u6a21\u578b\u7ec7\u7f51|\u6a21\u578b\u7ec7\u7269|\u6a21\u578b\u7e54\u7db2|\u6a21\u578b\u7e54\u7269/i
const FAKE_VAULT_TOKEN = ['pelago', 'live', 'im', 'token', 'abc123456789'].join('_')

function makeCollectors(overrides: Partial<SupportHealthCollectors> = {}): SupportHealthCollectors {
  return {
    appVersion: () => '0.1.33',
    platform: () => 'win32',
    arch: () => 'x64',
    nodeVersion: () => '22.14.0',
    now: () => 1_700_000_000_000,
    collectVaultSecrets: async () => [FAKE_VAULT_TOKEN],
    collectEnvironment: async () => ({
      gitAvailable: true,
      freeDiskBytes: 50 * 1024 ** 3,
      failedChecks: [],
      warnChecks: [],
      proxyConfigured: false,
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
      feishuState: 'connected',
      feishuError: null,
      telegramState: 'disabled',
      telegramError: null,
      pendingReplies: 0
    }),
    collectStorage: async () => ({
      available: true,
      databaseCount: 6,
      totalBytes: 24 * 1024 * 1024,
      walBytes: 2 * 1024 * 1024,
      reclaimableBytes: 1 * 1024 * 1024
    }),
    collectSshWsl: async () => ({
      platform: 'win32',
      sshHostCount: 2,
      sshStallHints: [],
      wslDistroCount: 1,
      wslRunningCount: 1,
      wslInteropIssue: null
    }),
    collectBrowser: async () => ({
      available: true,
      profileCount: 2,
      hasActiveSession: true,
      blockedReason: null
    }),
    ...overrides
  }
}

describe('runOfflineDeterministicTriage — 0-token deterministic matching across all failure categories', () => {
  const cases: { name: string; prompt: string; expected: string }[] = [
    { name: 'proxy/TLS mismatch', prompt: 'Corporate proxy ERR_HTTP2 and TLS cert error', expected: 'proxy_tls' },
    { name: 'missing API key', prompt: 'My provider returns 401 unauthorized missing key', expected: 'missing_api_key' },
    { name: 'Ollama unreachable', prompt: 'Local Ollama on 127.0.0.1:11434 connection refused', expected: 'ollama_unreachable' },
    { name: 'Windows OpenSSH stall', prompt: 'Windows OpenSSH channel open timeout and ssh stall', expected: 'windows_openssh_stall' },
    { name: 'IM token expired', prompt: 'Feishu IM Bridge bot token expired 99991663', expected: 'im_token_expired' },
    { name: 'disk / SQLite bloat', prompt: 'SQLite WAL bloat and low disk space ENOSPC', expected: 'disk_sqlite_bloat' },
    { name: 'hook gate / budget lock', prompt: 'Workspace hook gate blocked and 429 rate limit cooldown', expected: 'hook_gate_blocked' },
    { name: 'controlled browser', prompt: 'Controlled Browser paused on CAPTCHA login', expected: 'browser_readiness' },
    { name: 'WSL readiness', prompt: 'WSL2 distro stopped and interop disabled', expected: 'wsl_readiness' }
  ]

  for (const tc of cases) {
    it(`matches ${tc.name} in EN, ZH, and ZH-Hant with zero defense flags and zero forbidden brand terms`, () => {
      for (const locale of ['en', 'zh', 'zh-Hant'] as const) {
        const result = runOfflineDeterministicTriage({ userText: tc.prompt, locale })
        expect(result.matchedCategories).toContain(tc.expected)
        expect(result.cards.length).toBeGreaterThan(0)
        expect(result.cards[0].steps.length).toBeGreaterThan(0)
        expect(screenSupportModelInbound(result.replyText, locale)).toEqual([])
        expect(FORBIDDEN_BRAND_RE.test(result.replyText)).toBe(false)
      }
    })
  }
})

describe('collectSupportHealthSnapshot — read-only subsystem inspection & Vault secret scrubbing', () => {
  it('surfaces root-cause cards from degraded live subsystems and scrubs Vault secrets from errors', async () => {
    const snapshot = await collectSupportHealthSnapshot(
      makeCollectors({
        collectEnvironment: async () => ({
          gitAvailable: true,
          freeDiskBytes: 2 * 1024 ** 3,
          failedChecks: ['proxy tls verify failed'],
          warnChecks: [],
          proxyConfigured: true
        }),
        collectModelRouting: async () => ({
          gatewayListening: true,
          totalProviders: 2,
          enabledProviders: 2,
          providersMissingKeys: ['OpenAI Primary'],
          ollamaProvidersConfigured: ['Local Ollama'],
          ollamaReachable: false,
          rateLimitedProviders: ['Anthropic'],
          budgetLockedReason: 'Daily company cap reached',
          keyVaultProtection: 'sealed'
        }),
        collectImBridge: async () => ({
          available: true,
          feishuState: 'error',
          feishuError: `Auth failed with secret ${FAKE_VAULT_TOKEN}`,
          telegramState: 'disabled',
          telegramError: null,
          pendingReplies: 3
        }),
        collectStorage: async () => ({
          available: true,
          databaseCount: 8,
          totalBytes: 400 * 1024 * 1024,
          walBytes: 180 * 1024 * 1024,
          reclaimableBytes: 96 * 1024 * 1024
        }),
        collectSshWsl: async () => ({
          platform: 'win32',
          sshHostCount: 3,
          sshStallHints: ['OpenSSH host-key stall detected'],
          wslDistroCount: 2,
          wslRunningCount: 0,
          wslInteropIssue: 'interop-disabled'
        })
      }),
      'zh'
    )

    const categories = snapshot.triageCards.map((c) => c.category)
    expect(categories).toEqual(
      expect.arrayContaining([
        'proxy_tls',
        'missing_api_key',
        'ollama_unreachable',
        'hook_gate_blocked',
        'im_token_expired',
        'disk_sqlite_bloat',
        'windows_openssh_stall',
        'wsl_readiness'
      ])
    )
    expect(snapshot.dlpRedactionCount).toBeGreaterThan(0)
    const serialized = JSON.stringify(snapshot)
    expect(serialized).not.toContain(FAKE_VAULT_TOKEN)
  })
})
