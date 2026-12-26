// User-Reviewable & Prunable Sanitized Diagnostic Bundle Preview + Export panel (Nebula Aura semantic tokens).
import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, Download, FileCode2, FileText, Loader2, RefreshCw, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  SupportDiagnosticBundle,
  SupportLocale
} from '../../../../shared/support/pelago-support-contract'

type BundleFormat = 'markdown' | 'json'

function triggerTextDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

export function PelagoSupportBundleReviewPanel({
  locale,
  sessionId
}: {
  locale: SupportLocale
  sessionId: string | null
}): React.JSX.Element {
  const t = useTranslate()
  const mountedRef = useMountedRef()
  const [baselineBundle, setBaselineBundle] = useState<SupportDiagnosticBundle | null>(null)
  const [activeBundle, setActiveBundle] = useState<SupportDiagnosticBundle | null>(null)
  const [excludedSections, setExcludedSections] = useState<Set<string>>(() => new Set())
  const [excludedFields, setExcludedFields] = useState<Set<string>>(() => new Set())
  const [format, setFormat] = useState<BundleFormat>('markdown')
  const [loading, setLoading] = useState(true)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchBundle = useCallback(
    async (
      nextExcludedSections: readonly string[],
      nextExcludedFields: readonly string[],
      updateBaseline: boolean
    ) => {
      setLoading(true)
      setError(null)
      try {
        const result = await callRuntimeRpc<SupportDiagnosticBundle>(
          ownBotHost().target,
          'pelago.support.buildBundle',
          {
            locale,
            ...(sessionId ? { sessionId } : {}),
            ...(nextExcludedSections.length > 0 ? { excludedSectionIds: [...nextExcludedSections] } : {}),
            ...(nextExcludedFields.length > 0 ? { excludedFieldKeys: [...nextExcludedFields] } : {})
          }
        )
        if (!mountedRef.current) {
          return
        }
        if (updateBaseline) {
          setBaselineBundle(result)
        }
        setActiveBundle(result)
      } catch (err) {
        if (mountedRef.current) {
          setError(
            err instanceof Error
              ? err.message
              : t('pelago.support.bundle.loadError', 'Could not build diagnostic bundle.')
          )
        }
      } finally {
        if (mountedRef.current) {
          setLoading(false)
        }
      }
    },
    [locale, mountedRef, sessionId, t]
  )

  useEffect(() => {
    void fetchBundle([], [], true)
  }, [fetchBundle])

  const toggleSection = (sectionId: string, included: boolean): void => {
    const next = new Set(excludedSections)
    if (included) {
      next.delete(sectionId)
    } else {
      next.add(sectionId)
    }
    setExcludedSections(next)
    void fetchBundle([...next], [...excludedFields], false)
  }

  const toggleField = (fieldKey: string, included: boolean): void => {
    const next = new Set(excludedFields)
    if (included) {
      next.delete(fieldKey)
    } else {
      next.add(fieldKey)
    }
    setExcludedFields(next)
    void fetchBundle([...excludedSections], [...next], false)
  }

  const previewText =
    activeBundle === null
      ? ''
      : format === 'json'
        ? activeBundle.jsonText
        : activeBundle.markdownText

  const handleCopy = async (): Promise<void> => {
    if (!previewText) {
      return
    }
    try {
      await navigator.clipboard.writeText(previewText)
      setCopied(true)
      toast.success(
        t('pelago.support.bundle.copiedToast', 'Sanitized diagnostic bundle copied to clipboard.')
      )
      setTimeout(() => {
        if (mountedRef.current) {
          setCopied(false)
        }
      }, 2000)
    } catch {
      toast.error(t('pelago.support.bundle.copyFailed', 'Could not write to clipboard.'))
    }
  }

  const handleDownload = (): void => {
    if (!previewText) {
      return
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const ext = format === 'json' ? 'json' : 'md'
    const mime = format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8'
    triggerTextDownload(`pelago-diagnostics-${stamp}.${ext}`, previewText, mime)
    toast.success(t('pelago.support.bundle.downloadedToast', 'Sanitized diagnostic bundle saved.'))
  }

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-success-border bg-status-success-background px-3 py-2">
        <div className="flex items-center gap-2 text-status-success">
          <ShieldCheck className="size-4 shrink-0" aria-hidden />
          <span>
            {t(
              'pelago.support.bundle.dlpBanner',
              'Pre-scrubbed by bidirectional local DLP & Credential Vault blocker. Uncheck any section or field you prefer not to share.'
            )}
          </span>
        </div>
        {activeBundle ? (
          <Badge variant="success">
            {t('pelago.support.bundle.redactedCount', '{{count}} redacted', {
              count: activeBundle.dlpRedactionCount
            })}
          </Badge>
        ) : null}
      </div>

      {error ? (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-destructive">
          {error}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="max-h-72 space-y-2 overflow-y-auto scrollbar-sleek rounded-lg border border-border/70 bg-card p-3">
          <div className="flex items-center justify-between">
            <span className="font-medium text-foreground">
              {t('pelago.support.bundle.reviewSectionsTitle', 'Review & Redact Fields')}
            </span>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={loading}
              onClick={() => void fetchBundle([...excludedSections], [...excludedFields], true)}
            >
              <RefreshCw className="size-3" aria-hidden />
              <span>{t('pelago.support.health.refreshBtn', 'Refresh')}</span>
            </Button>
          </div>

          {(baselineBundle?.sections ?? []).map((section) => {
            const sectionIncluded = !excludedSections.has(section.id)
            return (
              <div
                key={section.id}
                className="space-y-1.5 rounded-md border border-border/60 bg-muted/20 p-2"
              >
                <label className="flex cursor-pointer items-center gap-2 font-medium text-foreground">
                  <Checkbox
                    checked={sectionIncluded}
                    onCheckedChange={(checked) => toggleSection(section.id, checked === true)}
                  />
                  <span>{section.title}</span>
                </label>
                {sectionIncluded ? (
                  <div className="space-y-1 pl-6">
                    {section.fields.map((field) => {
                      const fieldIncluded = !excludedFields.has(field.key)
                      return (
                        <label
                          key={field.key}
                          className="flex cursor-pointer items-start gap-2 text-[11px] text-muted-foreground"
                        >
                          <Checkbox
                            checked={fieldIncluded}
                            onCheckedChange={(checked) => toggleField(field.key, checked === true)}
                          />
                          <span className="min-w-0 break-all">
                            <span className="font-medium text-foreground/90">{field.label}:</span>{' '}
                            {field.value}
                          </span>
                        </label>
                      )
                    })}
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>

        <div className="flex flex-col space-y-2 rounded-lg border border-border/70 bg-card p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant={format === 'markdown' ? 'default' : 'outline'}
                onClick={() => setFormat('markdown')}
              >
                <FileText className="size-3" aria-hidden />
                <span>Markdown</span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant={format === 'json' ? 'default' : 'outline'}
                onClick={() => setFormat('json')}
              >
                <FileCode2 className="size-3" aria-hidden />
                <span>JSON</span>
              </Button>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={loading || !previewText}
                onClick={() => void handleCopy()}
              >
                {copied ? <Check className="size-3" aria-hidden /> : <Copy className="size-3" aria-hidden />}
                <span>{t('pelago.support.bundle.copyBtn', 'Copy')}</span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="default"
                disabled={loading || !previewText}
                onClick={handleDownload}
              >
                <Download className="size-3" aria-hidden />
                <span>{t('pelago.support.bundle.exportBtn', 'Export')}</span>
              </Button>
            </div>
          </div>

          {loading && !previewText ? (
            <div className="flex h-56 items-center justify-center text-muted-foreground">
              <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
            </div>
          ) : (
            <pre className="h-56 overflow-auto scrollbar-sleek rounded-md border border-border/50 bg-muted/30 p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-foreground">
              {previewText}
            </pre>
          )}
        </div>
      </div>
    </div>
  )
}
