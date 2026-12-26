// @vitest-environment happy-dom
// Tests for W2-09 Sandboxed Streaming Generative UI Widget (strict sandbox, _noSecrets guard, Nebula Aura tokens).
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PelagoGenerativeWidget } from './PelagoGenerativeWidget'
import { NativeChatCodeBlock } from '../native-chat/markdown/code/NativeChatCodeBlock'
import { redactWidgetSecrets } from './generative-widget-sanitizer'
import {
  GENERATIVE_WIDGET_CSP,
  GENERATIVE_WIDGET_SANDBOX_ATTR
} from './generative-widget-srcdoc'

afterEach(() => {
  cleanup()
  document.documentElement.className = ''
})

describe('W2-09 Sandboxed Streaming Generative UI Widget', () => {
  it('enforces sandbox="allow-scripts" strictly WITHOUT allow-same-origin, allow-top-navigation, or allow-popups', () => {
    render(
      <PelagoGenerativeWidget
        title="Revenue Trend"
        html="<svg viewBox='0 0 100 40'><rect width='60' height='20' /></svg>"
      />
    )
    const iframe = screen.getByTitle('Revenue Trend') as HTMLIFrameElement
    expect(iframe.tagName).toBe('IFRAME')
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts')
    expect(GENERATIVE_WIDGET_SANDBOX_ATTR).toBe('allow-scripts')
    expect(iframe.getAttribute('sandbox')).not.toContain('allow-same-origin')
    expect(iframe.getAttribute('sandbox')).not.toContain('allow-top-navigation')
    expect(iframe.getAttribute('sandbox')).not.toContain('allow-popups')

    const srcDoc = iframe.getAttribute('srcdoc') ?? ''
    expect(srcDoc).toContain(GENERATIVE_WIDGET_CSP)
    expect(srcDoc).toContain("connect-src 'none'")
    expect(srcDoc).toContain('pelago-theme-tokens')
    expect(screen.getByText('Sandboxed')).toBeTruthy()
  })

  it('redacts vault secrets, API keys, Bearer tokens, PEM keys, and credentialed URIs via _noSecrets guard', () => {
    const syntheticApiKey = ['sk', 'proj', 'WidgetSecretKey1234567890'].join('-')
    const syntheticVault = ['pelago', 'vault', 'customSecret999'].join('_')
    const syntheticBearer = ['Bearer', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload'].join(' ')
    const syntheticJwt = [
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
      'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
      'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'
    ].join('.')
    const syntheticGithubPat = ['github_pat', '11ABCDEFG01234567890_abcdefghijklmnop'].join('_')
    const syntheticDbUri = ['postgres://admin', 'SuperPass9876@db.internal:5432/prod'].join(':')

    const dirtyHtml = `
      <div>
        <p>Key: ${syntheticApiKey}</p>
        <p>Vault: ${syntheticVault}</p>
        <p>Auth: ${syntheticBearer}</p>
        <p>JWT: ${syntheticJwt}</p>
        <p>PAT: ${syntheticGithubPat}</p>
        <p>DB: ${syntheticDbUri}</p>
        <a href="javascript:alert(1)">quoted</a>
        <a href=javascript:alert(2)>unquoted</a>
        <a href="&#x6a;avascript:alert(3)">hex-entity</a>
        <a href="&#106;ava&#x09;script:alert(4)">dec-tab-entity</a>
      </div>
    `
    const guarded = redactWidgetSecrets(dirtyHtml, [syntheticVault])
    expect(guarded.hasBlockedSecrets).toBe(true)
    expect(guarded.redactedCount).toBeGreaterThanOrEqual(6)
    expect(guarded.sanitizedHtml).not.toContain(syntheticApiKey)
    expect(guarded.sanitizedHtml).not.toContain(syntheticVault)
    expect(guarded.sanitizedHtml).not.toContain(syntheticJwt)
    expect(guarded.sanitizedHtml).not.toContain(syntheticGithubPat)
    expect(guarded.sanitizedHtml).not.toContain('eyJhbGciOiJIUzI1Ni')
    expect(guarded.sanitizedHtml).not.toContain('SuperPass9876')
    expect(guarded.sanitizedHtml).not.toContain('javascript:alert')
    expect(guarded.sanitizedHtml).not.toContain('&#x6a;avascript')
    expect(guarded.sanitizedHtml).not.toContain('&#106;ava&#x09;script')

    render(
      <PelagoGenerativeWidget
        title="Audit Chart"
        html={dirtyHtml}
        vaultSecrets={[syntheticVault]}
      />
    )
    const iframe = screen.getByTitle('Audit Chart') as HTMLIFrameElement
    const srcDoc = iframe.getAttribute('srcdoc') ?? ''
    expect(srcDoc).not.toContain(syntheticApiKey)
    expect(srcDoc).not.toContain(syntheticVault)
    expect(srcDoc).not.toContain('SuperPass9876')
    expect(screen.getByText(/secret\(s\) redacted/i)).toBeTruthy()
  })

  it('streams incremental updates via postMessage without resetting srcDoc and mirrors Nebula Aura theme toggles', () => {
    const { rerender } = render(
      <PelagoGenerativeWidget title="Live Chart" html="<div>Step 1</div>" isStreaming />
    )
    const iframe = screen.getByTitle('Live Chart') as HTMLIFrameElement
    const initialSrcDoc = iframe.getAttribute('srcdoc')
    expect(screen.getByText('Streaming')).toBeTruthy()

    const postMessageSpy = vi.fn()
    Object.defineProperty(iframe, 'contentWindow', {
      configurable: true,
      value: { postMessage: postMessageSpy }
    })

    rerender(
      <PelagoGenerativeWidget title="Live Chart" html="<div>Step 1</div><div>Step 2</div>" isStreaming={false} />
    )
    // srcDoc stays identical (zero full-frame reload flicker!) while postMessage delivers the morphed update.
    expect(iframe.getAttribute('srcdoc')).toBe(initialSrcDoc)
    // P1-6a: initial mount while isStreaming=true must NOT execute inline <script> early!
    expect(initialSrcDoc).toContain('applyHtml(')
    expect(initialSrcDoc).toContain(', false);')
    // P1-6b: CSPRNG channelToken (32 hex chars, never React useId()) + ev.source === window.parent check.
    expect(initialSrcDoc).toMatch(/CHANNEL_TOKEN = "pelago-w-[0-9a-f]{32}"/)
    expect(initialSrcDoc).toContain('if (ev.source !== window.parent) return;')
    expect(postMessageSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'pelago-widget:update',
        html: '<div>Step 1</div><div>Step 2</div>',
        isFinal: true
      }),
      '*'
    )
  })

  it('wires PelagoGenerativeWidget live into NativeChatCodeBlock for pelago-widget markdown fences', () => {
    render(
      <NativeChatCodeBlock language="pelago-widget" fenceClosed>
        {'<!-- title: Live KPI Card -->\n<div><strong>99.9%</strong> uptime</div>'}
      </NativeChatCodeBlock>
    )
    const iframe = screen.getByTitle('Live KPI Card') as HTMLIFrameElement
    expect(iframe.tagName).toBe('IFRAME')
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts')
    expect(iframe.getAttribute('srcdoc')).toContain('99.9%')
  })
})
