// Structured chat tool card for Pelago Direct's `extract_grounded` built-in tool.
import { useMemo, useState } from 'react'
import { FileSearch2, Globe, Sparkles } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  PelagoAlignmentStatus,
  PelagoNumberDifference,
  PelagoVerificationSummary
} from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PelagoEvidenceDrawer, PelagoVerificationBadge } from './PelagoEvidenceDrawer'
import { PelagoNumberDifferenceNote } from './PelagoNumberDifferenceNote'
import { PelagoVisionOcrBadge } from './PelagoVisionOcrBadge'
import {
  resolveArtifactsTargetHostId,
  type PelagoArtifactsRuntimeTarget
} from './pelago-artifacts-client'

export type GroundedExtractToolPayload = {
  pelagoGroundedExtract: true
  artifactId: string
  title: string
  sourceKind?: string
  sourceLabel: string
  sourceUrl?: string
  extractionMethod?: string
  ocrModel?: string
  ocrPages?: number[]
  verification: PelagoVerificationSummary
  spans: {
    spanId: string
    extractionClass: string
    extractionText: string
    alignmentStatus: PelagoAlignmentStatus
    numberDifference?: PelagoNumberDifference
    lineStart: number | null
    pageNumber?: number | null
    rowNumber?: number | null
    columnName?: string | null
  }[]
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parsePelagoGroundedExtractOutput(
  rawOutput: string | undefined
): GroundedExtractToolPayload | null {
  if (!rawOutput || !rawOutput.includes('"pelagoGroundedExtract"')) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(rawOutput)
    if (
      !isPlainRecord(parsed) ||
      parsed.pelagoGroundedExtract !== true ||
      typeof parsed.artifactId !== 'string' ||
      typeof parsed.title !== 'string' ||
      !Array.isArray(parsed.spans) ||
      !isPlainRecord(parsed.verification) ||
      typeof parsed.verification.verdict !== 'string'
    ) {
      return null
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: top-level shape validated above from execDirectExtractGrounded JSON payload.
    return parsed as GroundedExtractToolPayload
  } catch {
    return null
  }
}

export function PelagoGroundedExtractToolCard({
  payload,
  hostId,
  target
}: {
  payload: GroundedExtractToolPayload
  hostId?: ExecutionHostId
  target?: PelagoArtifactsRuntimeTarget
}): React.JSX.Element {
  const t = useTranslate()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const previewSpans = useMemo(() => payload.spans.slice(0, 5), [payload.spans])
  const v = payload.verification
  const resolvedHostId = hostId ?? resolveArtifactsTargetHostId(target)
  const webHost = useMemo(() => {
    if (!payload.sourceUrl) {
      return null
    }
    try {
      const parsed = new URL(payload.sourceUrl)
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.hostname : null
    } catch {
      return null
    }
  }, [payload.sourceUrl])
  const isWebSource = payload.sourceKind === 'web_page' || Boolean(webHost)

  return (
    <div
      data-pelago-grounded-tool-card={payload.artifactId}
      className="my-1.5 rounded-lg border border-border bg-card/85 p-3 shadow-2xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {isWebSource ? (
            <Globe className="size-3.5 shrink-0 text-primary" aria-hidden />
          ) : (
            <FileSearch2 className="size-3.5 shrink-0 text-primary" aria-hidden />
          )}
          <span className="truncate text-xs font-semibold text-foreground">{payload.title}</span>
          {webHost ? (
            <span className="truncate font-mono text-3xs text-muted-foreground">{webHost}</span>
          ) : null}
          {isWebSource && v.totalClaims > 0 && v.verdict === 'verified' ? (
            <Badge variant="outline" data-pelago-web-verified-badge="">
              {t('pelago.evidence.webVerifiedBadge', 'Verified web evidence')}
            </Badge>
          ) : null}
          <PelagoVerificationBadge
            verdict={v.verdict}
            groundedCount={v.groundedCount}
            totalClaims={v.totalClaims}
          />
          {v.totalClaims > 0 ? (
            <span className="font-mono text-3xs tabular-nums text-muted-foreground">
              {`${Math.round(v.groundingRate * 100)}%`}
            </span>
          ) : null}
          <PelagoVisionOcrBadge method={payload.extractionMethod} />
        </div>
        <Button type="button" size="xs" variant="outline" onClick={() => setDrawerOpen(true)}>
          <Sparkles className="size-3 text-primary" aria-hidden />
          <span>{t('pelago.evidence.inspectSource', 'Inspect highlights')}</span>
        </Button>
      </div>

      {previewSpans.length > 0 ? (
        <ul className="mt-2 space-y-1">
          {previewSpans.map((span) => (
            <li
              key={span.spanId}
              className="rounded-md border border-border/60 bg-background/70 px-2 py-1 text-2xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <Badge variant="outline" className="shrink-0">
                    {span.extractionClass}
                  </Badge>
                  <span className="truncate text-foreground">{span.extractionText}</span>
                </div>
                <span className="shrink-0 font-mono text-3xs tabular-nums text-muted-foreground">
                  {span.pageNumber != null && span.lineStart !== null
                    ? `P.${span.pageNumber} · L${span.lineStart}`
                    : span.rowNumber != null && span.columnName
                      ? `R${span.rowNumber} · ${span.columnName}`
                      : span.lineStart !== null
                        ? `L${span.lineStart}`
                        : t('pelago.evidence.notInSource', 'Not found in source')}
                </span>
              </div>
              <PelagoNumberDifferenceNote difference={span.numberDifference} />
            </li>
          ))}
        </ul>
      ) : null}

      <PelagoEvidenceDrawer
        evidence={drawerOpen ? { artifactId: payload.artifactId } : null}
        title={payload.title}
        hostId={resolvedHostId}
        target={target}
        onClose={() => setDrawerOpen(false)}
      />
    </div>
  )
}
