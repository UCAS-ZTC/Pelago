// Live shared workspace files list for the War Room right-hand Files tab.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Copy,
  ExternalLink,
  FileText,
  FolderOpen,
  Loader2,
  RefreshCw
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useMountedRef } from '@/hooks/useMountedRef'
import { translate } from '@/i18n/i18n'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { callBotRpc, useStableBotRef } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { cn } from '@/lib/class-names'
import {
  formatCompactFileSize,
  openLocalDeliverableOrReveal,
  revealLocalFileInManager
} from '@/lib/safe-deliverable-file-open'
import { botGroupRoomConcerned } from '../../../shared/bots/bot-change-scope'
import type { BotGroup, BotGroupSharedFileEntry } from '../../../shared/bots/bot-group'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'

const TIMESTAMP_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit'
}

const REFRESH_DEBOUNCE_MS = 350

type ListFilesResponse = {
  files: BotGroupSharedFileEntry[]
  truncated: boolean
  folderExists: boolean
}

function parentFolderLabel(relativePath: string): string | null {
  const slash = relativePath.lastIndexOf('/')
  return slash > 0 ? relativePath.slice(0, slash) : null
}

function formatSafeTimestamp(
  updatedAt: number,
  formatter: Intl.DateTimeFormat
): string {
  if (!Number.isFinite(updatedAt)) {
    return '—'
  }
  try {
    return formatter.format(new Date(updatedAt))
  } catch {
    return '—'
  }
}

export function PelagoDepartmentFilesSection({
  group,
  offline
}: {
  group: BotGroup
  offline: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const mountedRef = useMountedRef()
  const seqRef = useRef(0)
  const groupRef = useStableBotRef(group)
  const isLocalHost = groupRef.hostId === LOCAL_EXECUTION_HOST_ID

  const [files, setFiles] = useState<BotGroupSharedFileEntry[]>([])
  const [truncated, setTruncated] = useState(false)
  const [loading, setLoading] = useState(() => !offline)
  const [error, setError] = useState<string | null>(null)

  const loadFiles = useCallback(async () => {
    const seq = ++seqRef.current
    if (offline) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const res = await callBotRpc<ListFilesResponse>(groupRef, 'bots.groups.listFiles', {
        groupId: groupRef.id,
        limit: 50
      })
      if (!mountedRef.current || seqRef.current !== seq) {
        return
      }
      setFiles(Array.isArray(res.files) ? res.files : [])
      setTruncated(Boolean(res.truncated))
    } catch (err) {
      if (!mountedRef.current || seqRef.current !== seq) {
        return
      }
      setError(
        err instanceof Error
          ? err.message
          : translate('pelago.warroom.filesLoadFailed', 'Could not load shared workspace files.')
      )
    } finally {
      if (mountedRef.current && seqRef.current === seq) {
        setLoading(false)
      }
    }
  }, [groupRef, mountedRef, offline])

  useEffect(() => {
    void loadFiles()
  }, [loadFiles])

  useEffect(() => {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    const stop = onBotsChanged(
      (_host, scope) => {
        if (scope?.kinds?.includes('groups') && !botGroupRoomConcerned(scope, groupRef.id)) {
          return
        }
        if (debounceTimer !== null) {
          clearTimeout(debounceTimer)
        }
        debounceTimer = setTimeout(() => {
          debounceTimer = null
          void loadFiles()
        }, REFRESH_DEBOUNCE_MS)
      },
      groupRef.hostId,
      { kinds: ['groups', 'artifacts'] }
    )
    return () => {
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer)
      }
      stop()
    }
  }, [groupRef.hostId, groupRef.id, loadFiles])

  const formatter = useMemo(() => uiDateTimeFormat(TIMESTAMP_FORMAT, intlLocale), [intlLocale])

  const copyPath = async (value: string) => {
    try {
      await window.api.ui.writeClipboardText(value)
      toast.success(t('pelago.org.delegation.copiedDeliverablePath', 'Copied deliverable file path.'))
    } catch {
      toast.error(t('pelago.feedback.copyFailed', 'Could not copy to clipboard.'))
    }
  }

  const handleOpenFile = async (entry: BotGroupSharedFileEntry) => {
    if (isLocalHost && entry.fullPath) {
      const opened = await openLocalDeliverableOrReveal(entry.fullPath)
      if (opened) {
        return
      }
      try {
        await window.api.ui.writeClipboardText(entry.fullPath)
        toast.info(
          t(
            'pelago.org.delegation.openDeliverableFallbackCopied',
            'Could not open file directly; copied its path instead.'
          )
        )
      } catch {
        toast.error(t('pelago.feedback.copyFailed', 'Could not copy to clipboard.'))
      }
      return
    }
    await copyPath(entry.fullPath ?? entry.relativePath)
  }

  const handleRevealFile = async (entry: BotGroupSharedFileEntry) => {
    if (!isLocalHost || !entry.fullPath) {
      return
    }
    const revealed = await revealLocalFileInManager(entry.fullPath)
    if (!revealed) {
      await copyPath(entry.fullPath)
    }
  }

  return (
    <section
      data-pelago-warroom-files=""
      aria-label={t('pelago.warroom.sharedFilesTitle', 'Shared Workspace Files')}
      className="space-y-2"
    >
      <div className="flex items-center justify-between gap-2 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <FileText className="size-3 shrink-0" aria-hidden />
          <span className="truncate">
            {t('pelago.warroom.sharedFilesTitle', 'Shared Workspace Files')}
          </span>
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {!offline && !loading ? <span className="tabular-nums">{files.length}</span> : null}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={loading || offline}
            aria-label={t('auto.components.artifacts.ArtifactsPage.refresh', 'Refresh')}
            onClick={() => void loadFiles()}
          >
            <RefreshCw
              className={cn('size-3', loading && 'animate-spin motion-reduce:animate-none')}
              aria-hidden
            />
          </Button>
        </div>
      </div>

      <div className="space-y-2 rounded-xl border border-border/80 bg-background/60 p-2.5">
        {offline ? (
          <p className="px-1 py-1 text-2xs text-muted-foreground">
            {t(
              'pelago.warroom.filesOffline',
              'Host is offline. Reconnect to view live channel workspace files.'
            )}
          </p>
        ) : (
          <>
            {error ? (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-2 text-3xs text-destructive"
              >
                <span className="flex min-w-0 items-start gap-1.5">
                  <AlertCircle className="mt-0.5 size-3 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1 break-words">{error}</span>
                </span>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={loading}
                  onClick={() => void loadFiles()}
                >
                  <RefreshCw className="size-3" aria-hidden />
                  <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
                </Button>
              </div>
            ) : null}

            {loading && files.length === 0 ? (
              <div className="flex items-center gap-1.5 px-1 py-2 text-2xs text-muted-foreground">
                <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
                <span>{t('pelago.warroom.filesLoading', 'Loading workspace files…')}</span>
              </div>
            ) : files.length === 0 && !error ? (
              <p className="px-1 py-1.5 text-2xs leading-relaxed text-muted-foreground">
                {t(
                  'pelago.warroom.filesEmpty',
                  'No files in this channel workspace yet. Files written by channel members will appear here automatically.'
                )}
              </p>
            ) : files.length > 0 ? (
              <>
                <ul className="space-y-1.5">
                  {files.map((entry) => {
                    const subdir = parentFolderLabel(entry.relativePath)
                    const updatedLabel = formatSafeTimestamp(entry.updatedAt, formatter)
                    const sizeLabel = formatCompactFileSize(entry.sizeBytes)
                    const canOpen = isLocalHost && Boolean(entry.fullPath)
                    return (
                      <li
                        key={entry.relativePath}
                        data-pelago-warroom-file={entry.relativePath}
                        className="flex min-w-0 items-center gap-1 rounded-lg border border-border/70 bg-card/80 p-1.5 transition-colors hover:border-primary/40 hover:bg-accent/40"
                      >
                        <button
                          type="button"
                          onClick={() => void handleOpenFile(entry)}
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
                            <span className="truncate">{entry.name}</span>
                            {canOpen ? (
                              <ExternalLink
                                className="size-2.5 shrink-0 text-muted-foreground/75"
                                aria-hidden
                              />
                            ) : null}
                          </span>
                          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-3xs text-muted-foreground">
                            {subdir ? <span className="truncate font-mono">{subdir}/</span> : null}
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
                            onClick={() => void handleRevealFile(entry)}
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
                          onClick={() => void copyPath(entry.fullPath ?? entry.relativePath)}
                        >
                          <Copy className="size-3 shrink-0" aria-hidden />
                        </Button>
                      </li>
                    )
                  })}
                </ul>
                {truncated ? (
                  <p className="px-1 text-3xs text-muted-foreground">
                    {t('pelago.warroom.filesTruncated', 'Showing the most recently updated files.')}
                  </p>
                ) : null}
              </>
            ) : null}
          </>
        )}
      </div>
    </section>
  )
}
