// Compact inline chat badge for `web_fetch` runs that archived an unverified web snapshot artifact.
import { useState } from 'react'
import { Globe, Sparkles } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoArtifactsRuntimeTarget } from './pelago-artifacts-client'
import { PelagoEvidenceDrawer } from './PelagoEvidenceDrawer'

export type ParsedWebSnapshotMeta = {
  artifactId: string
  title: string
  host: string | null
}

const SNAPSHOT_ID_RE = /^Web Snapshot Artifact ID:\s*([^\s(]+)/m
const TITLE_RE = /^Title:\s*(.+)$/m
const URL_RE = /^URL:\s*(https?:\/\/\S+)/m

/** Extracts archived web snapshot metadata from a completed `web_fetch` tool output header (never untrusted body). */
export function parsePelagoWebFetchSnapshotOutput(
  output: string | undefined
): ParsedWebSnapshotMeta | null {
  if (!output) {
    return null
  }
  const sep = output.indexOf('\n\n')
  const header = sep === -1 ? output : output.slice(0, sep)
  const idMatch = SNAPSHOT_ID_RE.exec(header)
  const artifactId = idMatch?.[1]?.trim()
  if (!artifactId) {
    return null
  }
  const title = TITLE_RE.exec(header)?.[1]?.trim() || artifactId
  const rawUrl = URL_RE.exec(header)?.[1]?.trim()
  let host: string | null = null
  if (rawUrl) {
    try {
      host = new URL(rawUrl).hostname
    } catch {
      host = null
    }
  }
  return { artifactId, title, host }
}

export function PelagoWebSnapshotToolBadge({
  snapshot,
  hostId,
  target
}: {
  snapshot: ParsedWebSnapshotMeta
  hostId?: ExecutionHostId
  target?: PelagoArtifactsRuntimeTarget
}): React.JSX.Element {
  const t = useTranslate()
  const [drawerOpen, setDrawerOpen] = useState(false)

  return (
    <div
      data-pelago-web-snapshot-inline={snapshot.artifactId}
      className="my-1 ml-5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/35 px-2.5 py-1.5 text-2xs"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <Globe className="size-3 shrink-0 text-muted-foreground" aria-hidden />
        <Badge variant="secondary" data-pelago-web-snapshot-badge="">
          {t('pelago.evidence.webSnapshotUnverified', 'Web snapshot · Unverified')}
        </Badge>
        {snapshot.host ? (
          <span className="truncate font-mono text-3xs text-muted-foreground">{snapshot.host}</span>
        ) : null}
      </div>
      <Button type="button" size="xs" variant="ghost" onClick={() => setDrawerOpen(true)}>
        <Sparkles className="size-3 text-primary" aria-hidden />
        <span>{t('pelago.evidence.inspectSnapshot', 'Inspect snapshot')}</span>
      </Button>
      <PelagoEvidenceDrawer
        evidence={drawerOpen ? { artifactId: snapshot.artifactId, verdict: 'ungrounded' } : null}
        title={snapshot.title}
        hostId={hostId}
        target={target}
        onClose={() => setDrawerOpen(false)}
      />
    </div>
  )
}
