// Sandboxed Streaming Generative UI Widget (`sandbox="allow-scripts"`, strictly NO `allow-same-origin`).
// Applies `_noSecrets` redaction guard, mirrors Nebula Aura Light/Violet semantic CSS tokens, and streams smoothly.
import { useEffect, useMemo, useRef, useState } from 'react'
import { ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import { redactWidgetSecrets } from './generative-widget-sanitizer'
import {
  buildGenerativeWidgetSrcDoc,
  GENERATIVE_WIDGET_SANDBOX_ATTR
} from './generative-widget-srcdoc'
import {
  buildWidgetThemeCss,
  captureNebulaAuraThemeSnapshot
} from './generative-widget-theme'

export type PelagoGenerativeWidgetProps = {
  /** Raw HTML/SVG/chart artifact content (automatically scrubbed via `_noSecrets` guard). */
  html: string
  /** Optional display title for the widget frame header. */
  title?: string
  /** True while content is still streaming incrementally into the widget. */
  isStreaming?: boolean
  /** Optional active vault secrets that MUST be redacted before entering the sandboxed iframe. */
  vaultSecrets?: readonly string[]
  /** Optional minimum iframe height in pixels (default 140). */
  minHeightPx?: number
  /** Optional maximum iframe height in pixels (default 560). */
  maxHeightPx?: number
}

const EMPTY_VAULT_SECRETS: readonly string[] = []

function createCsprngChannelToken(): string {
  if (typeof globalThis.crypto !== 'undefined') {
    if (typeof globalThis.crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16)
      globalThis.crypto.getRandomValues(bytes)
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
      return `pelago-w-${hex}`
    }
    if (typeof globalThis.crypto.randomUUID === 'function') {
      return `pelago-w-${globalThis.crypto.randomUUID().replaceAll('-', '')}`
    }
  }
  return `pelago-w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

export function PelagoGenerativeWidget({
  html,
  title,
  isStreaming = false,
  vaultSecrets = EMPTY_VAULT_SECRETS,
  minHeightPx = 140,
  maxHeightPx = 560
}: PelagoGenerativeWidgetProps): React.JSX.Element {
  const t = useTranslate()
  const [channelToken] = useState<string>(createCsprngChannelToken)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const [frameHeight, setFrameHeight] = useState<number>(Math.max(120, minHeightPx))

  const guarded = useMemo(() => redactWidgetSecrets(html, vaultSecrets), [html, vaultSecrets])
  const safeTitle = useMemo(
    () => (title ? redactWidgetSecrets(title, vaultSecrets).sanitizedHtml : ''),
    [title, vaultSecrets]
  )

  // Keep initial srcDoc immutable after mount so streaming updates patch smoothly via postMessage without reload flicker.
  const [initialSrcDoc] = useState<string>(() =>
    buildGenerativeWidgetSrcDoc({
      initialHtml: guarded.sanitizedHtml,
      theme: captureNebulaAuraThemeSnapshot(),
      channelToken,
      isStreaming
    })
  )

  useEffect(() => {
    const win = iframeRef.current?.contentWindow
    if (!win) {
      return
    }
    win.postMessage(
      {
        type: 'pelago-widget:update',
        token: channelToken,
        html: guarded.sanitizedHtml,
        isFinal: !isStreaming
      },
      '*'
    )
  }, [channelToken, guarded.sanitizedHtml, isStreaming])

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const iframeWindow = iframeRef.current?.contentWindow
      if (!iframeWindow || event.source !== iframeWindow) {
        return
      }
      const data = event.data as { type?: unknown; token?: unknown; height?: unknown } | null
      if (
        !data ||
        data.type !== 'pelago-widget:resize' ||
        data.token !== channelToken ||
        typeof data.height !== 'number' ||
        !Number.isFinite(data.height)
      ) {
        return
      }
      const bounded = Math.max(minHeightPx, Math.min(maxHeightPx, Math.ceil(data.height)))
      setFrameHeight(bounded)
    }
    window.addEventListener('message', handleMessage)
    return () => window.removeEventListener('message', handleMessage)
  }, [channelToken, minHeightPx, maxHeightPx])

  useEffect(() => {
    if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') {
      return
    }
    const pushTheme = () => {
      const win = iframeRef.current?.contentWindow
      if (!win) {
        return
      }
      const css = buildWidgetThemeCss(captureNebulaAuraThemeSnapshot())
      win.postMessage({ type: 'pelago-widget:theme', token: channelToken, css }, '*')
    }
    const observer = new MutationObserver(pushTheme)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-pelago-theme', 'style']
    })
    return () => observer.disconnect()
  }, [channelToken])

  const resolvedTitle =
    safeTitle || t('generativeWidget.defaultTitle', 'Interactive Visual Artifact')

  return (
    <section className="overflow-hidden rounded-lg border border-border bg-card text-card-foreground">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-muted/40 px-3 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
          <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="truncate">{resolvedTitle}</span>
        </div>
        <div className="flex items-center gap-1.5">
          {isStreaming ? (
            <Badge variant="secondary">
              {t('generativeWidget.streamingBadge', 'Streaming')}
            </Badge>
          ) : null}
          {guarded.hasBlockedSecrets ? (
            <Badge variant="warning">
              <ShieldAlert className="mr-1 size-3 shrink-0" aria-hidden />
              {t('generativeWidget.secretsRedactedBadge', '{{count}} secret(s) redacted', {
                count: guarded.redactedCount
              })}
            </Badge>
          ) : (
            <Badge variant="secondary">
              <ShieldCheck className="mr-1 size-3 shrink-0" aria-hidden />
              {t('generativeWidget.sandboxedBadge', 'Sandboxed')}
            </Badge>
          )}
        </div>
      </header>
      <iframe
        ref={iframeRef}
        title={resolvedTitle}
        sandbox={GENERATIVE_WIDGET_SANDBOX_ATTR}
        srcDoc={initialSrcDoc}
        style={{ height: `${frameHeight}px` }}
        className="block w-full border-0 bg-card"
      />
    </section>
  )
}
