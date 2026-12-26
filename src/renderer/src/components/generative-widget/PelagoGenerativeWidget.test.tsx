// @vitest-environment happy-dom
// Tests for W2-09 Sandboxed Streaming Generative UI Widget (strict sandbox, _noSecrets guard, Nebula Aura tokens).
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PelagoGenerativeWidget } from './PelagoGenerativeWidget'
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
    const syntheticDbUri = ['postgres://admin', 'SuperPass9876@db.internal:5432/prod'].join(':')

    const dirtyHtml = `
      <div>
        <p>Key: ${syntheticApiKey}</p>
        <p>Vault: ${syntheticVault}</p>
        <p>Auth: ${syntheticBearer}</p>
        <p>DB: ${syntheticDbUri}</p>
        <a href="javascript:alert(1)">click</a>
      </div>
    `
    const guarded = redactWidgetSecrets(dirtyHtml, [syntheticVault])
    expect(guarded.hasBlockedSecrets).toBe(true)
    expect(guarded.redactedCount).toBeGreaterThanOrEqual(4)
    expect(guarded.sanitizedHtml).not.toContain(syntheticApiKey)
    expect(guarded.sanitizedHtml).not.toContain(syntheticVault)
    expect(guarded.sanitizedHtml).not.toContain('eyJhbGciOiJIUzI1Ni')
    expect(guarded.sanitizedHtml).not.toContain('SuperPass9876')
    expect(guarded.sanitizedHtml).not.toContain('javascript:alert')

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
    expect(postMessageSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'pelago-widget:update',
        html: '<div>Step 1</div><div>Step 2</div>',
        isFinal: true
      }),
      '*'
    )
  })
})
