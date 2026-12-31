import { afterEach, describe, expect, it, vi } from 'vitest'
import { ORCA_BROWSER_PARTITION } from '../../shared/browser/browser-session-partition'
import { PELAGO_BOT_BROWSER_PARTITION } from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import {
  registerInternalLoopbackControlPort,
  unregisterInternalLoopbackControlPort
} from './internal-loopback-ports'
import {
  assertControlledBrowserUrlAllowed,
  assertControlledBrowserUrlAllowedWithIps,
  assertControlledBrowserUrlSyntactic,
  detectControlledBrowserChallenge,
  isCaptchaLikeElementDescriptor,
  normalizeBrowserElementRef,
  sanitizeControlledBrowserSingleLine
} from './pelago-direct-browser-guard'
import { encodeIrToGeminiRequest } from '../model-fabric/model-fabric-gemini-request-encoder'
import { encodeIrToOpenAiChatRequest } from '../model-fabric/model-fabric-openai-request-encoder'
import { capRecentToolResultImages, stripAllToolResultImages } from './pelago-direct-turn-images'
import {
  classifyBrowserActionGovernanceGate,
  classifyBrowserDirectToolPolicy,
  extractBrowserActionProposalFields
} from './pelago-direct-browser-governance'
import {
  closeControlledBrowserSession,
  setHostControlledBrowserBridge,
  type ControlledBrowserHostBridge
} from './pelago-direct-browser-port'
import { estimateIrMessageBytes } from './pelago-direct-context-compaction'
import { executeDirectSandboxedTool } from './pelago-direct-tool-runner'
import { toolsForDirectMode } from './pelago-direct-tool-policy'
import { PELAGO_CONTROLLED_BROWSER_METHODS } from '../runtime/rpc/methods/pelago-controlled-browser-methods'
import type { RpcContext } from '../runtime/rpc/core'

function makeMockBridge(overrides: Partial<ControlledBrowserHostBridge> = {}): ControlledBrowserHostBridge {
  return {
    executeAction: vi.fn(async () => ({
      ok: true as const,
      currentUrl: 'https://oa.example.com/orders',
      pageTitle: 'Orders Dashboard',
      text: 'URL: https://oa.example.com/orders\n[e1] button "Submit"'
    })),
    peekTarget: vi.fn(() => ({
      hasOpenPage: true,
      currentUrl: 'https://oa.example.com/orders',
      pageTitle: 'Orders Dashboard',
      challengeDetected: false,
      element: {
        ref: 'e1',
        tag: 'button',
        role: 'button',
        label: 'Submit Order'
      }
    })),
    closeSession: vi.fn(async () => undefined),
    destroyAll: vi.fn(async () => undefined),
    getStatus: vi.fn(async () => ({
      available: true,
      partitionName: 'pelago-bot-browser',
      signedInDomainCount: 1,
      signedInDomains: ['oa.example.com'],
      activeBotPages: 1,
      loginWindowOpen: false
    })),
    openOwnerLoginWindow: vi.fn(async () => ({
      ok: true,
      openedUrl: 'https://oa.example.com/login',
      alreadyOpen: false
    })),
    clearSession: vi.fn(async () => ({
      ok: true,
      clearedDomains: 1,
      closedBotPages: 1
    })),
    ...overrides
  }
}

afterEach(() => {
  setHostControlledBrowserBridge(null)
  unregisterInternalLoopbackControlPort(41234)
})

describe('Controlled Built-in Browser isolation, SSRF & anti-CAPTCHA guards (R2-2)', () => {
  it('uses a dedicated persistent partition strictly separate from the user embedded browser', () => {
    expect(PELAGO_BOT_BROWSER_PARTITION).toBe('persist:pelago-bot-browser')
    expect(PELAGO_BOT_BROWSER_PARTITION).not.toBe(ORCA_BROWSER_PARTITION)
  })

  it('blocks non-http(s), loopback, private/IMDS IPs, intranet suffixes, non-web ports, secrets & domain violations', () => {
    const blockedUrls = [
      'file:///etc/passwd',
      'chrome://settings',
      'javascript:alert(1)',
      'data:text/html,<h1>hi</h1>',
      'http://127.0.0.1:8080/admin',
      'http://localhost:3000',
      'http://[::1]:8080',
      'http://169.254.169.254/latest/meta-data',
      'http://10.0.0.1/internal',
      'http://192.168.1.50',
      'http://printer.local',
      'http://intranet-host',
      'https://example.com:9222/json',
      'https://example.com/?token=sk-secretvalue123456789'
    ]
    for (const url of blockedUrls) {
      expect(() =>
        assertControlledBrowserUrlSyntactic(url, {
          vaultSecrets: ['sk-secretvalue123456789']
        })
      ).toThrow()
    }

    const policy = { allowedDomains: ['example.com'], blockedDomains: ['evil.example.com'] }
    expect(
      assertControlledBrowserUrlSyntactic('https://oa.example.com/app', { domainPolicy: policy }).hostname
    ).toBe('oa.example.com')
    expect(() =>
      assertControlledBrowserUrlSyntactic('https://evil.example.com/app', { domainPolicy: policy })
    ).toThrow()
    expect(() =>
      assertControlledBrowserUrlSyntactic('https://other.org/app', { domainPolicy: policy })
    ).toThrow()
  })

  it('blocks DNS rebinding to private/loopback/IMDS IPs while allowing public IPs', async () => {
    await expect(
      assertControlledBrowserUrlAllowed('https://rebind.example.com/page', {
        resolveDns: async () => ['127.0.0.1']
      })
    ).rejects.toThrow()

    await expect(
      assertControlledBrowserUrlAllowed('https://imds.example.com/page', {
        resolveDns: async () => ['169.254.169.254']
      })
    ).rejects.toThrow()

    const ok = await assertControlledBrowserUrlAllowedWithIps('https://public.example.com/page', {
      resolveDns: async () => ['93.184.216.34']
    })
    expect(ok.url.hostname).toBe('public.example.com')
    expect(ok.dialableAddresses).toEqual(['93.184.216.34'])

    // Paired FakeIP + IPv6 ULA (`fc00::1`) MUST be rejected when no upstream system proxy is active (Track 1 C1).
    await expect(
      assertControlledBrowserUrlAllowed('https://dual-fakeip.example.com/page', {
        resolveDns: async () => ['198.18.0.1', 'fc00::1']
      })
    ).rejects.toThrow()

    // Non-strict mode for OAuth/SSO redirects permits generic `?token=`/`?key=AIza...` while STILL blocking real vault secrets (Track 1 M1).
    expect(
      assertControlledBrowserUrlSyntactic('https://accounts.example.com/callback?token=oauth_xyz&key=AIzaSyExampleKey12345678901234567890', {
        strictSecretPatterns: false,
        vaultSecrets: ['pelago_vault_real_secret_42']
      }).hostname
    ).toBe('accounts.example.com')
    expect(() =>
      assertControlledBrowserUrlSyntactic('https://accounts.example.com/callback?x=pelago_vault_real_secret_42', {
        strictSecretPatterns: false,
        vaultSecrets: ['pelago_vault_real_secret_42']
      })
    ).toThrow()

    // Unicode BiDi/Tag format chars (`\p{Cf}`) and multiline titles are stripped cleanly (Track 1 M6).
    expect(sanitizeControlledBrowserSingleLine('Order\u202eHidden\nLine2')).toBe('Order Hidden Line2')
  })

  it('only allows pinned E2E loopback when ORCA_E2E_USER_DATA_DIR is set and port is non-internal', () => {
    const e2eEnv: NodeJS.ProcessEnv = {
      ORCA_E2E_USER_DATA_DIR: '/tmp/e2e-profile',
      PELAGO_E2E_ALLOW_BROWSER_LOOPBACK_PORT: '41234'
    }
    expect(
      assertControlledBrowserUrlSyntactic('http://127.0.0.1:41234/app', { env: e2eEnv }).port
    ).toBe('41234')
    // Different loopback port remains blocked.
    expect(() =>
      assertControlledBrowserUrlSyntactic('http://127.0.0.1:41235/app', { env: e2eEnv })
    ).toThrow()
    // Without E2E userDataDir, even pinned port is strictly blocked.
    expect(() =>
      assertControlledBrowserUrlSyntactic('http://127.0.0.1:41234/app', {
        env: { PELAGO_E2E_ALLOW_BROWSER_LOOPBACK_PORT: '41234' }
      })
    ).toThrow()
    // Registered internal control-plane ports are always blocked even in E2E.
    registerInternalLoopbackControlPort(41234)
    expect(() =>
      assertControlledBrowserUrlSyntactic('http://127.0.0.1:41234/app', { env: e2eEnv })
    ).toThrow()
  })

  it('normalizes semantic element refs and detects CAPTCHA / anti-bot challenges', () => {
    expect(normalizeBrowserElementRef('@e12')).toBe('e12')
    expect(normalizeBrowserElementRef('ref=E3')).toBe('e3')
    expect(normalizeBrowserElementRef('div > button')).toBeNull()

    expect(
      detectControlledBrowserChallenge({
        url: 'https://app.example.com/login',
        title: 'Security Check',
        visibleText: 'Please complete the security check: Verify you are human'
      }).detected
    ).toBe(true)
    expect(
      detectControlledBrowserChallenge({
        url: 'https://app.example.com/login',
        title: '登录',
        visibleText: '请完成人机验证以继续操作'
      }).detected
    ).toBe(true)
    expect(
      detectControlledBrowserChallenge({
        url: 'https://app.example.com/login',
        title: 'Dashboard',
        visibleText: 'Welcome back',
        iframeSrcs: ['https://challenges.cloudflare.com/turnstile/v0/api']
      }).detected
    ).toBe(true)
    expect(isCaptchaLikeElementDescriptor('reCAPTCHA checkbox')).toBe(true)
  })
})

describe('Controlled Browser Mode A/B/C Governance, Tool Exposure & Multimodal Wiring (R2-2)', () => {
  it('exposes all 6 tools in normal mode, strips mutating click/type in plan mode, and hides when disabled', () => {
    const full = toolsForDirectMode(null, 'default', [], [], true, false, true).map((t) => t.name)
    expect(full).toContain('browser_open')
    expect(full).toContain('browser_click')
    expect(full).toContain('browser_screenshot')

    const plan = toolsForDirectMode(null, 'plan', [], [], true, false, true).map((t) => t.name)
    expect(plan).toContain('browser_open')
    expect(plan).toContain('browser_snapshot')
    expect(plan).toContain('browser_screenshot')
    expect(plan).not.toContain('browser_click')
    expect(plan).not.toContain('browser_type')

    const disabled = toolsForDirectMode(null, 'default', [], [], false, false, true).map((t) => t.name)
    expect(disabled).not.toContain('browser_open')
  })

  it('passes read-only browser tools smoothly while gating mutating click/type under Mode C with URL & element preview', () => {
    const bridge = makeMockBridge()
    setHostControlledBrowserBridge(bridge)
    const policy = { enabled: true, allowedDomains: ['example.com'], blockedDomains: [] }

    // Gate 0 denies untrusted external triggers.
    expect(
      classifyBrowserActionGovernanceGate({
        toolName: 'browser_open',
        args: { url: 'https://oa.example.com/orders' },
        sessionId: 's1',
        governancePolicy: 'autonomous',
        actsForOwner: false,
        webAccessPolicy: policy
      })?.mode
    ).toBe('deny')

    // Read-only browser_open / browser_screenshot pass smoothly even in Mode C.
    expect(
      classifyBrowserActionGovernanceGate({
        toolName: 'browser_open',
        args: { url: 'https://oa.example.com/orders' },
        sessionId: 's1',
        governancePolicy: 'approval',
        actsForOwner: true,
        webAccessPolicy: policy
      })
    ).toEqual({ mode: 'pass' })

    // Mode C intercepts browser_click with URL + resolved element preview.
    const clickDecision = classifyBrowserActionGovernanceGate({
      toolName: 'browser_click',
      args: { ref: 'e1' },
      sessionId: 's1',
      governancePolicy: 'approval',
      actsForOwner: true,
      webAccessPolicy: policy
    })
    expect(clickDecision?.mode).toBe('governance_proposal')
    if (clickDecision?.mode === 'governance_proposal') {
      expect(clickDecision.action).toBe('exec.browser_action')
      expect(clickDecision.irreversible).toBe(true)
      expect(clickDecision.preview).toContain('Submit Order')
      expect(clickDecision.preview).toContain('https://oa.example.com/orders')
    }

    // Mode A (balanced) requires Founder governance approval for mutating actions (R1-10); an order is asked about in Mode B (autonomous) too.
    expect(
      classifyBrowserActionGovernanceGate({
        toolName: 'browser_click',
        args: { ref: 'e1' },
        sessionId: 's1',
        governancePolicy: 'balanced',
        actsForOwner: true,
        webAccessPolicy: policy
      })?.mode
    ).toBe('governance_proposal')
    expect(
      classifyBrowserActionGovernanceGate({
        toolName: 'browser_click',
        args: { ref: 'e1' },
        sessionId: 's1',
        governancePolicy: 'autonomous',
        actsForOwner: true,
        webAccessPolicy: policy
      })?.mode
    ).toBe('governance_proposal')

    // Secret material inside browser_type is denied immediately before any proposal.
    expect(
      classifyBrowserActionGovernanceGate({
        toolName: 'browser_type',
        args: { ref: 'e1', value: 'my-super-vault-secret-999' },
        sessionId: 's1',
        governancePolicy: 'approval',
        actsForOwner: true,
        webAccessPolicy: policy,
        vaultSecrets: ['my-super-vault-secret-999']
      })?.mode
    ).toBe('deny')

    // Denies missing open page or password input immediately without spamming proposals (Track 2 C3, H1).
    setHostControlledBrowserBridge(
      makeMockBridge({
        peekTarget: vi.fn(() => ({
          hasOpenPage: true,
          currentUrl: 'https://oa.example.com/login',
          pageTitle: 'Login',
          challengeDetected: false,
          element: { ref: 'e2', tag: 'input', role: 'password', label: 'Password', inputType: 'password', isPassword: true }
        }))
      })
    )
    expect(
      classifyBrowserActionGovernanceGate({
        toolName: 'browser_type',
        args: { ref: 'e2', value: 'hunter2' },
        sessionId: 's1',
        governancePolicy: 'approval',
        actsForOwner: true,
        webAccessPolicy: policy
      })?.mode
    ).toBe('deny')

    setHostControlledBrowserBridge(
      makeMockBridge({
        peekTarget: vi.fn(() => ({
          hasOpenPage: false,
          currentUrl: '',
          pageTitle: '',
          challengeDetected: false,
          element: null
        }))
      })
    )
    expect(
      classifyBrowserActionGovernanceGate({
        toolName: 'browser_click',
        args: { ref: 'e1' },
        sessionId: 's1',
        governancePolicy: 'approval',
        actsForOwner: true,
        webAccessPolicy: policy
      })?.mode
    ).toBe('deny')

    // Restore default mock bridge and verify proposal anchor captures URL + ref + element label.
    setHostControlledBrowserBridge(bridge)
    const fields = extractBrowserActionProposalFields('browser_click', { ref: 'e1' }, 's1')
    expect(fields.url).toBe('https://oa.example.com/orders')
    expect(fields.domain).toBe('oa.example.com')
    expect(fields.priorAnchor).toContain('Submit Order')
    expect(fields.pinnedTarget?.expectedTag).toBe('button')
  })

  it('refuses mutating click/type when page has active CAPTCHA challenge', () => {
    setHostControlledBrowserBridge(
      makeMockBridge({
        peekTarget: vi.fn(() => ({
          hasOpenPage: true,
          currentUrl: 'https://oa.example.com/challenge',
          pageTitle: 'Verify',
          challengeDetected: true,
          element: { ref: 'e1', tag: 'button', role: 'button', label: 'Verify' }
        }))
      })
    )
    const decision = classifyBrowserActionGovernanceGate({
      toolName: 'browser_click',
      args: { ref: 'e1' },
      sessionId: 's1',
      governancePolicy: 'autonomous',
      actsForOwner: true,
      webAccessPolicy: { enabled: true, allowedDomains: [], blockedDomains: [] }
    })
    expect(decision?.mode).toBe('deny')
  })

  it('attaches viewport PNG image on browser_screenshot, marks untrusted source & accounts image bytes in compaction', async () => {
    const fakePngBase64 = Buffer.alloc(12_000, 0x41).toString('base64')
    setHostControlledBrowserBridge(
      makeMockBridge({
        executeAction: vi.fn(async () => ({
          ok: true as const,
          currentUrl: 'https://oa.example.com/orders',
          pageTitle: 'Orders',
          text: 'Captured viewport screenshot',
          image: { mediaType: 'image/png' as const, data: fakePngBase64, width: 1280, height: 800 }
        }))
      })
    )
    const out = await executeDirectSandboxedTool(
      'browser_screenshot',
      { label: 'orders-table' },
      {
        launchDirectory: process.cwd(),
        sessionId: 'sess-img',
        supportsVision: true,
        webAccessPolicy: { enabled: true, allowedDomains: [], blockedDomains: [] }
      }
    )
    expect(out.isError).toBe(false)
    expect(out.untrustedSourceLabel).toBe('Controlled browser page (oa.example.com)')
    expect(out.images).toHaveLength(1)
    expect(out.images?.[0]?.mediaType).toBe('image/png')

    const bytesWithImg = estimateIrMessageBytes({
      role: 'user',
      parts: [
        {
          kind: 'tool_result',
          callId: 'c1',
          name: 'browser_screenshot',
          callKind: 'function',
          text: out.text,
          isError: false,
          images: out.images
        }
      ]
    })
    expect(bytesWithImg).toBeGreaterThan(10_000)

    // Verify Gemini 2.5 vs Gemini 3+ and OpenAI Chat multimodal encoding + live screenshot cap (Track 2 C2, H3).
    const baseIr = {
      system: [],
      tools: [],
      stream: false,
      messages: [
        { role: 'user' as const, parts: [{ kind: 'text' as const, text: 'check page' }] },
        {
          role: 'assistant' as const,
          parts: [{ kind: 'tool_call' as const, id: 'c1', name: 'browser_screenshot', argsJson: '{}', callKind: 'function' as const }]
        },
        {
          role: 'user' as const,
          parts: [
            {
              kind: 'tool_result' as const,
              callId: 'c1',
              name: 'browser_screenshot',
              callKind: 'function' as const,
              text: 'ok',
              isError: false,
              images: [{ kind: 'image' as const, mediaType: 'image/png', data: 'AAAA' }]
            }
          ]
        }
      ]
    }
    const gem25 = encodeIrToGeminiRequest({ ...baseIr, model: 'gemini-2.5-pro' }) as {
      contents: { parts: Record<string, unknown>[] }[]
    }
    const gem25UserParts = gem25.contents.at(-1)!.parts
    expect((gem25UserParts[0]?.functionResponse as Record<string, unknown>)?.parts).toBeUndefined()
    expect(gem25UserParts.some((p) => 'inlineData' in p)).toBe(true)

    const gem3 = encodeIrToGeminiRequest({ ...baseIr, model: 'gemini-3-flash-preview' }) as {
      contents: { parts: Record<string, unknown>[] }[]
    }
    expect(
      ((gem3.contents.at(-1)!.parts[0]?.functionResponse as Record<string, unknown>)?.parts as unknown[])?.length
    ).toBe(1)

    const oai = encodeIrToOpenAiChatRequest({ ...baseIr, model: 'gpt-4o' }, 'gpt-4o') as {
      messages: { role: string; content: unknown }[]
    }
    const oaiTrailing = oai.messages.at(-1)!.content as { type: string }[]
    expect(oaiTrailing[0]?.type).toBe('text')
    expect(oaiTrailing[1]?.type).toBe('image_url')

    const capMsgs = [1, 2, 3].map((n) => ({
      role: 'user' as const,
      parts: [
        {
          kind: 'tool_result' as const,
          callId: `c${n}`,
          name: 'browser_screenshot',
          callKind: 'function' as const,
          text: `shot-${n}`,
          isError: false,
          images: [{ kind: 'image' as const, mediaType: 'image/png', data: 'AAAA' }]
        }
      ]
    }))
    capRecentToolResultImages(capMsgs)
    expect(capMsgs[0]!.parts[0]!.kind === 'tool_result' && capMsgs[0]!.parts[0]!.images).toBeUndefined()
    expect(capMsgs[2]!.parts[0]!.kind === 'tool_result' && capMsgs[2]!.parts[0]!.images?.length).toBe(1)
    expect(stripAllToolResultImages(capMsgs)).toBe(true)

    await closeControlledBrowserSession('sess-img')
    // IDE personal Ask mode asks with URL + element preview and NEVER auto-allows via stale alwaysAllowed keys (Track 2 C1).
    const askVerdict = classifyBrowserDirectToolPolicy('browser_click', { ref: 'e1' }, {
      permissionMode: 'ask',
      interactionMode: 'default',
      alwaysAllowed: new Set([JSON.stringify(['browser', 'browser_click', 'e1'])]),
      sessionId: 'sess-img',
      isBotSession: false,
      actsForOwner: true
    })
    expect(askVerdict?.decision).toBe('ask')
    if (askVerdict?.decision === 'ask') {
      expect(askVerdict.detail).toContain('https://oa.example.com/orders')
      expect(askVerdict.detail).toContain('Submit Order')
    }
  })

  it('enforces localDesktopOwnerOnly on all pelago.browser.* RPC methods', async () => {
    setHostControlledBrowserBridge(makeMockBridge())
    const remoteCtx = {
      caller: { kind: 'desktop' },
      pairedDeviceId: 'iphone-1'
    } as unknown as RpcContext
    const cliCtx = {
      caller: { kind: 'cli' }
    } as unknown as RpcContext
    const ownerCtx = {
      caller: { kind: 'desktop' }
    } as unknown as RpcContext

    for (const method of PELAGO_CONTROLLED_BROWSER_METHODS) {
      await expect(method.handler({} as never, remoteCtx)).rejects.toThrow()
      await expect(method.handler({} as never, cliCtx)).rejects.toThrow()
      await expect(method.handler({} as never, ownerCtx)).resolves.toBeTruthy()
    }
  })
})
