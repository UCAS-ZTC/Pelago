// Compact honest display of workspace file changes detected before/after an irreversible terminal command.
import { useState } from 'react'
import { ChevronDown, ChevronRight, FileWarning } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoExecShellWorkspaceChanges } from '../../../../shared/ztc-bots/pelago-governance-contract'

const COLLAPSED_PREVIEW_LIMIT = 4

export function PelagoAuditShellChangesBox({
  changes
}: {
  changes: PelagoExecShellWorkspaceChanges
}): React.JSX.Element {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(false)

  if (changes.totalChanged === 0) {
    return (
      <div
        data-pelago-shell-changes="none"
        className="flex items-center gap-1.5 text-3xs text-muted-foreground"
      >
        <span>
          {changes.scanTruncated
            ? t(
                'ztc.org.audit.shellChanges.nonePartial',
                'No workspace file changes detected within the bounded directory scan.'
              )
            : t('ztc.org.audit.shellChanges.none', 'No workspace file changes detected.')}
        </span>
      </div>
    )
  }

  const rows: { kind: 'created' | 'modified' | 'deleted'; path: string }[] = [
    ...changes.created.map((path) => ({ kind: 'created' as const, path })),
    ...changes.modified.map((path) => ({ kind: 'modified' as const, path })),
    ...changes.deleted.map((path) => ({ kind: 'deleted' as const, path }))
  ]
  const visibleRows = expanded ? rows : rows.slice(0, COLLAPSED_PREVIEW_LIMIT)
  const hiddenCount = Math.max(0, rows.length - visibleRows.length)

  return (
    <div
      data-pelago-shell-changes="changed"
      className="space-y-1.5 rounded-md border border-border/70 bg-background/70 px-2.5 py-2 text-3xs"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <FileWarning className="size-3 shrink-0 text-status-warning-text" aria-hidden />
        <span className="font-medium text-foreground">
          {changes.listTruncated
            ? t(
                'ztc.org.audit.shellChanges.headerTruncated',
                'Files modified by this command ({{count}}+):',
                { count: changes.totalChanged }
              )
            : t(
                'ztc.org.audit.shellChanges.header',
                'Files modified by this command ({{count}}):',
                { count: changes.totalChanged }
              )}
        </span>
        {changes.created.length > 0 ? (
          <Badge variant="outline">
            +{changes.created.length}
            {changes.listTruncated && changes.created.length >= 40 ? '+' : ''}{' '}
            {t('ztc.org.audit.shellChanges.created', 'added')}
          </Badge>
        ) : null}
        {changes.modified.length > 0 ? (
          <Badge variant="outline">
            ~{changes.modified.length}
            {changes.listTruncated && changes.modified.length >= 40 ? '+' : ''}{' '}
            {t('ztc.org.audit.shellChanges.modified', 'modified')}
          </Badge>
        ) : null}
        {changes.deleted.length > 0 ? (
          <Badge variant="outline">
            -{changes.deleted.length}
            {changes.listTruncated && changes.deleted.length >= 40 ? '+' : ''}{' '}
            {t('ztc.org.audit.shellChanges.deleted', 'deleted')}
          </Badge>
        ) : null}
      </div>

      <ul className="space-y-0.5 font-mono text-3xs text-muted-foreground">
        {visibleRows.map((row) => (
          <li key={`${row.kind}:${row.path}`} className="flex min-w-0 items-center gap-1.5">
            <span
              className={
                row.kind === 'created'
                  ? 'shrink-0 font-semibold text-status-success'
                  : row.kind === 'deleted'
                    ? 'shrink-0 font-semibold text-destructive'
                    : 'shrink-0 font-semibold text-status-warning-text'
              }
            >
              {row.kind === 'created' ? '+' : row.kind === 'deleted' ? '-' : '~'}
            </span>
            <span className="min-w-0 truncate" title={row.path}>
              {row.path}
            </span>
          </li>
        ))}
      </ul>

      {rows.length > COLLAPSED_PREVIEW_LIMIT ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((cur) => !cur)}
          className="inline-flex items-center gap-1 rounded-sm text-3xs font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {expanded ? (
            <ChevronDown className="size-3" aria-hidden />
          ) : (
            <ChevronRight className="size-3" aria-hidden />
          )}
          <span>
            {expanded
              ? t('ztc.org.audit.shellChanges.collapse', 'Show fewer files')
              : t('ztc.org.audit.shellChanges.showMore', 'Show {{count}} more file(s)', {
                  count: hiddenCount
                })}
          </span>
        </button>
      ) : null}

      <p className="text-3xs leading-relaxed text-muted-foreground">
        {changes.listTruncated || changes.scanTruncated
          ? t(
              'ztc.org.audit.shellChanges.manualNoticeTruncated',
              'Only some of the files are listed. Files changed by a command cannot be restored automatically. Please check them yourself, or restore them with your code branch.'
            )
          : t(
              'ztc.org.audit.shellChanges.manualNotice',
              'Files changed by a command cannot be restored automatically. Please check them yourself, or restore them with your code branch.'
            )}
      </p>
    </div>
  )
}
