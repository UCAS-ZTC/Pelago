// Grouped dual-zone (Channel Workspace + Department Deliverables + Full Transcripts) file list for the War Room Files drawer.
import { useMemo } from 'react'
import { Copy, ExternalLink, FileText, FolderOpen } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { formatCompactFileSize } from '@/lib/safe-deliverable-file-open'
import type { BotGroupSharedFileEntry } from '../../../shared/bots/bot-group'

function parentFolderLabel(relativePath: string): string | null {
  const slash = relativePath.lastIndexOf('/')
  return slash > 0 ? relativePath.slice(0, slash) : null
}

function formatSafeTimestamp(updatedAt: number, formatter: Intl.DateTimeFormat): string {
  if (!Number.isFinite(updatedAt)) {
    return '—'
  }
  try {
    return formatter.format(new Date(updatedAt))
  } catch {
    return '—'
  }
}

type FileZoneGroup = {
  key: string
  zone: 'channel' | 'department' | 'transcripts'
  label: string
  entries: BotGroupSharedFileEntry[]
}

export function PelagoWarRoomFileList({
  files,
  isLocalHost,
  formatter,
  onOpenFile,
  onRevealFile,
  onCopyPath
}: {
  files: readonly BotGroupSharedFileEntry[]
  isLocalHost: boolean
  formatter: Intl.DateTimeFormat
  onOpenFile: (entry: BotGroupSharedFileEntry) => void
  onRevealFile: (entry: BotGroupSharedFileEntry) => void
  onCopyPath: (path: string) => void
}): React.JSX.Element {
  const t = useTranslate()

  const groups = useMemo<FileZoneGroup[]>(() => {
    const channelEntries: BotGroupSharedFileEntry[] = []
    const transcriptEntries: BotGroupSharedFileEntry[] = []
    const deptByKey = new Map<string, FileZoneGroup>()
    for (const entry of files) {
      if (entry.zone === 'department') {
        const deptKey = `department:${entry.departmentId ?? entry.zoneLabel ?? 'default'}`
        const existing = deptByKey.get(deptKey)
        if (existing) {
          existing.entries.push(entry)
        } else {
          deptByKey.set(deptKey, {
            key: deptKey,
            zone: 'department',
            label: entry.zoneLabel
              ? t('pelago.warroom.fileZoneDepartmentNamed', 'Department · {{name}}', {
                  name: entry.zoneLabel
                })
              : t('pelago.warroom.fileZoneDepartment', 'Department Deliverables'),
            entries: [entry]
          })
        }
      } else if (entry.relativePath.startsWith('synthesis-notes/')) {
        transcriptEntries.push(entry)
      } else {
        channelEntries.push(entry)
      }
    }
    const result: FileZoneGroup[] = []
    if (channelEntries.length > 0) {
      result.push({
        key: 'channel',
        zone: 'channel',
        label: t('pelago.warroom.fileZoneChannel', 'Channel Workspace'),
        entries: channelEntries
      })
    }
    for (const deptGroup of deptByKey.values()) {
      result.push(deptGroup)
    }
    if (transcriptEntries.length > 0) {
      result.push({
        key: 'transcripts',
        zone: 'transcripts',
        label: t('pelago.warroom.fileZoneTranscripts', 'Full Transcripts'),
        entries: transcriptEntries
      })
    }
    return result
  }, [files, t])

  const showZoneHeaders =
    groups.length > 1 || groups.some((group) => group.zone !== 'channel')

  return (
    <div className="space-y-3">
      {groups.map((zoneGroup) => (
        <div
          key={zoneGroup.key}
          data-pelago-warroom-file-group={zoneGroup.zone}
          className="space-y-1.5"
        >
          {showZoneHeaders ? (
            <div className="flex min-w-0 items-center justify-between gap-2 px-0.5">
              <span
                title={zoneGroup.label}
                className={
                  zoneGroup.zone === 'department'
                    ? 'inline-flex max-w-full min-w-0 items-center rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground'
                    : 'inline-flex max-w-full min-w-0 items-center rounded-full border border-border px-2 py-0.5 text-xs font-medium text-foreground'
                }
              >
                <span className="min-w-0 truncate">{zoneGroup.label}</span>
              </span>
              <span className="shrink-0 text-3xs tabular-nums text-muted-foreground">
                {zoneGroup.entries.length}
              </span>
            </div>
          ) : null}
          <ul className="space-y-1.5">
            {zoneGroup.entries.map((entry) => {
              const subdir = parentFolderLabel(entry.relativePath)
              const updatedLabel = formatSafeTimestamp(entry.updatedAt, formatter)
              const sizeLabel = formatCompactFileSize(entry.sizeBytes)
              const canOpen = isLocalHost && Boolean(entry.fullPath)
              const entryZone = entry.zone ?? 'channel'
              const isSpillTranscript =
                entryZone === 'channel' && entry.relativePath.startsWith('synthesis-notes/')
              const itemKey = `${entryZone}:${entry.departmentId ?? ''}:${entry.relativePath}`
              return (
                <li
                  key={itemKey}
                  data-pelago-warroom-file={entry.relativePath}
                  data-pelago-warroom-file-zone={entryZone}
                  className="flex min-w-0 items-center gap-1 rounded-lg border border-border/70 bg-card/80 p-1.5 transition-colors hover:border-primary/40 hover:bg-accent/40"
                >
                  <button
                    type="button"
                    onClick={() => onOpenFile(entry)}
                    title={
                      canOpen
                        ? t(
                            'pelago.org.delegation.openDeliverableFileTitle',
                            'Open file: {{path}}',
                            { path: entry.fullPath ?? entry.relativePath }
                          )
                        : t(
                            'pelago.org.delegation.copyDeliverablePathTitle',
                            'Copy path: {{path}}',
                            { path: entry.relativePath }
                          )
                    }
                    className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-md px-1 py-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="flex min-w-0 items-center gap-1 text-xs font-medium text-foreground">
                      <FileText className="size-3 shrink-0 text-primary/80" aria-hidden />
                      <span className="min-w-0 truncate">{entry.name}</span>
                      {canOpen ? (
                        <ExternalLink
                          className="size-2.5 shrink-0 text-muted-foreground/75"
                          aria-hidden
                        />
                      ) : null}
                    </span>
                    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-3xs text-muted-foreground">
                      {isSpillTranscript ? (
                        <Badge variant="referenceLabel">
                          {t('pelago.warroom.fileSpillTranscriptTag', 'Full transcript')}
                        </Badge>
                      ) : null}
                      {subdir ? (
                        <span className="max-w-full truncate font-mono">{subdir}/</span>
                      ) : null}
                      <span className="tabular-nums">{sizeLabel}</span>
                      <span aria-hidden>·</span>
                      <span className="tabular-nums">{updatedLabel}</span>
                    </span>
                  </button>
                  {canOpen ? (
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={t('pelago.warroom.revealFileInFolder', 'Show in folder')}
                      title={t('pelago.warroom.revealFileInFolder', 'Show in folder')}
                      onClick={() => onRevealFile(entry)}
                    >
                      <FolderOpen className="size-3 shrink-0" aria-hidden />
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={t(
                      'pelago.org.delegation.copyDeliverablePathTitle',
                      'Copy path: {{path}}',
                      { path: entry.fullPath ?? entry.relativePath }
                    )}
                    title={t(
                      'pelago.org.delegation.copyDeliverablePathTitle',
                      'Copy path: {{path}}',
                      { path: entry.fullPath ?? entry.relativePath }
                    )}
                    onClick={() => onCopyPath(entry.fullPath ?? entry.relativePath)}
                  >
                    <Copy className="size-3 shrink-0" aria-hidden />
                  </Button>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </div>
  )
}
