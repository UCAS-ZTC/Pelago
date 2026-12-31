// Compact Nebula Aura Light/Violet pointer chip for `@[label](pelago://<kind>/<id>)` citations (0 raw hex).
import { useCallback, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { quotedFactsWords } from '@/components/pelago-pipelines/pelago-quoted-facts-words'
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { PelagoResolvedReference } from '../../../../../shared/references/pelago-reference-contracts'
import type { PelagoReferenceKind } from '../../../../../shared/references/pelago-reference-kinds'
import { parsePelagoReferenceUri } from '../../../../../shared/references/pelago-reference-uri'
import { artifactReferenceSubtitle } from './pelago-artifact-reference-words'
import {
  PELAGO_REFERENCE_KIND_ICONS,
  pelagoReferenceKindLabel
} from './pelago-reference-kind-icons'

export type PelagoReferenceChipProps = {
  uri: string
  label: string
  kind?: PelagoReferenceKind
  className?: string
}

export function PelagoReferenceChip({
  uri,
  label,
  kind: explicitKind,
  className
}: PelagoReferenceChipProps): React.JSX.Element {
  const t = useTranslate()
  const parsed = parsePelagoReferenceUri(uri)
  const kind: PelagoReferenceKind = explicitKind ?? parsed?.kind ?? 'file'
  const Icon = PELAGO_REFERENCE_KIND_ICONS[kind]
  const kindLabel = pelagoReferenceKindLabel(kind, t)

  const [preview, setPreview] = useState<PelagoResolvedReference | null>(null)
  const [loading, setLoading] = useState(false)
  const [expanded, setExpanded] = useState(false)

  const handleToggle = useCallback(() => {
    setExpanded((prev) => {
      const next = !prev
      if (next && !preview && !loading) {
        setLoading(true)
        void callRuntimeRpc<{ resolved: PelagoResolvedReference | null }>(
          ownBotHost().target,
          'pelago.references.resolve',
          { uri, full: false }
        )
          .then((res) => {
            setPreview(res?.resolved ?? null)
          })
          .catch(() => {
            setPreview(null)
          })
          .finally(() => {
            setLoading(false)
          })
      }
      return next
    })
  }, [loading, preview, uri])

  const isScratch = kind === 'scratch'
  return (
    <span className="inline-flex max-w-full flex-col align-baseline">
      <button
        type="button"
        onClick={handleToggle}
        data-pelago-reference-chip={kind}
        data-pelago-reference-uri={uri}
        title={`${kindLabel}: ${label} (${uri})`}
        className={cn(
          'inline-flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 align-baseline text-xs font-medium transition-colors',
          isScratch
            ? 'border-border bg-secondary text-secondary-foreground hover:bg-accent'
            : 'border-border bg-accent/60 text-foreground hover:bg-accent',
          className
        )}
      >
        <Icon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
        <span className="truncate">{label}</span>
        <span className="shrink-0 text-2xs text-muted-foreground">{kindLabel}</span>
      </button>
      {expanded ? (
        <span
          role="region"
          aria-label={t('pelago.references.pointerCardAria', 'Reference pointer card')}
          className="mt-1 block max-w-md rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-sm"
        >
          {loading ? (
            <span className="text-muted-foreground">
              {t('pelago.references.loadingPointer', 'Resolving reference\u2026')}
            </span>
          ) : preview ? (
            <>
              <span className="block font-medium text-foreground">{preview.title}</span>
              {preview.subtitle ? (
                <span className="block text-2xs text-muted-foreground">
                  {kind === 'artifact'
                    ? artifactReferenceSubtitle(preview.subtitle, t)
                    : preview.subtitle}
                </span>
              ) : null}
              <span className="mt-0.5 block whitespace-pre-wrap text-muted-foreground">
                {preview.summary ? quotedFactsWords(preview.summary, t) : preview.summary}
              </span>
            </>
          ) : (
            <span className="block font-mono text-2xs text-muted-foreground">{uri}</span>
          )}
        </span>
      ) : null}
    </span>
  )
}
