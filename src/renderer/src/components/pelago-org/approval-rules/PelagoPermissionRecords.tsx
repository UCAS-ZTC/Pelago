// Everything the owner allowed for good, in one table, each line of which can be taken back at once.
import { useEffect, useRef, useState } from 'react'
import { AlertCircle, History, Loader2, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import type { PelagoStandingPermission } from '../../../../../shared/ztc-bots/pelago-standing-permission'
import type { PelagoOrgRpcTarget } from '../pelago-org-client'
import { standingPermissionsForBot } from '../pelago-standing-client'
import { usePelagoStandingPermissions } from '../use-pelago-standing-permissions'
import { PelagoPermissionRecordRow, RECORD_COLUMNS } from './PelagoPermissionRecordRow'

export function PelagoPermissionRecords({
  target,
  bots,
  offline = false,
  isWithoutEffect = false,
  onlyBotId = null,
  revealNonce = 0,
  refreshSignal = 0,
  onShowAll,
  onChanged
}: {
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
  offline?: boolean
  /** The owner approves every request, so nothing here counts at the moment. */
  isWithoutEffect?: boolean
  /** Shows only what applies to this employee. */
  onlyBotId?: string | null
  /** Changes when somebody asks to see the record. */
  revealNonce?: number
  refreshSignal?: number
  onShowAll: () => void
  onChanged?: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const rootRef = useRef<HTMLElement | null>(null)
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  const [revokeError, setRevokeError] = useState<string | null>(null)
  const { permissions, loaded, error, readAt, revokingIds, reload, revoke } =
    usePelagoStandingPermissions({ target, enabled: !offline })
  const shown = onlyBotId === null ? permissions : standingPermissionsForBot(permissions, onlyBotId)
  const onlyName =
    onlyBotId === null
      ? null
      : (bots.find((bot) => bot.id === onlyBotId)?.name ??
        permissions.find((item) => item.bot?.id === onlyBotId)?.bot?.name ??
        t('pelago.standing.thisEmployee', 'this employee'))
  const title = t('pelago.standing.title', 'Permissions granted')

  useEffect(() => {
    if (refreshSignal > 0) {
      void reload(false)
    }
  }, [refreshSignal, reload])

  useEffect(() => {
    if (revealNonce <= 0) {
      return undefined
    }
    const raf = requestAnimationFrame(() => {
      rootRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
      headingRef.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(raf)
  }, [revealNonce])

  const handleRevoke = async (item: PelagoStandingPermission): Promise<void> => {
    setRevokeError(null)
    const outcome = await revoke(item.id)
    if (outcome.ok) {
      // Its button is gone with the line.
      headingRef.current?.focus({ preventScroll: true })
      toast.success(
        t('pelago.standing.revokedToast', 'Taken back. Pelago will ask you about this again.')
      )
      await Promise.resolve(onChanged?.()).catch(() => undefined)
      return
    }
    console.warn('[standing] take back failed', outcome.error)
    setRevokeError(
      t('pelago.standing.revokeFailed', 'Could not take this back. Please try again.')
    )
  }

  return (
    <section
      ref={rootRef}
      data-pelago-standing-permissions=""
      aria-label={title}
      className="@container/records min-w-0 rounded-xl border border-border bg-card pelago-surface-card"
    >
      <div className="p-5 @[46rem]/records:p-8">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <History className="size-5 shrink-0 text-primary" aria-hidden />
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-base font-semibold text-foreground outline-none"
          >
            {title}
          </h2>
          {loaded ? (
            <Badge variant="secondary">
              <span className="tabular-nums">{shown.length}</span>
            </Badge>
          ) : null}
          {isWithoutEffect ? (
            <span className="text-xs text-muted-foreground">
              {t('pelago.standing.withoutEffect', 'Without effect while every matter is asked about')}
            </span>
          ) : null}
        </div>

        {onlyName !== null ? (
          <div
            data-pelago-standing-filter=""
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-1.5 text-xs text-foreground"
          >
            <span className="min-w-0 break-words">
              {t('pelago.standing.onlyEmployee', 'Only what applies to {{name}}', { name: onlyName })}
            </span>
            <Button type="button" size="xs" variant="link" onClick={onShowAll}>
              {t('pelago.standing.showAll', 'Show all')}
            </Button>
          </div>
        ) : null}

        {revokeError ? (
          <p
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{revokeError}</span>
          </p>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            <span className="min-w-0 break-words">
              {t('pelago.standing.loadFailed', 'Could not load the permissions granted.')}
            </span>
            <Button type="button" size="xs" variant="outline" onClick={() => void reload(false)}>
              <RefreshCw className="size-3" aria-hidden />
              <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
            </Button>
          </div>
        ) : null}

        {shown.length > 0 ? (
          <div role="table" aria-label={title} className="mt-3 min-w-0">
            <div
              role="row"
              className={cn(
                'hidden gap-x-4 border-b border-border pb-2.5 text-xs text-muted-foreground @[46rem]/records:grid',
                RECORD_COLUMNS
              )}
            >
              <span role="columnheader">{t('pelago.standing.column.content', 'Permission')}</span>
              <span role="columnheader">{t('pelago.standing.column.who', 'Employee')}</span>
              <span role="columnheader">{t('pelago.standing.column.scope', 'Scope')}</span>
              <span role="columnheader">{t('pelago.standing.column.date', 'Date')}</span>
              <span role="columnheader" className="sr-only">
                {t('pelago.standing.column.actions', 'Actions')}
              </span>
            </div>
            {shown.map((item) => (
              <PelagoPermissionRecordRow
                key={item.id}
                item={item}
                bot={item.bot ? (bots.find((bot) => bot.id === item.bot?.id) ?? null) : null}
                readAt={readAt}
                busy={revokingIds.has(item.id)}
                onRevoke={() => void handleRevoke(item)}
              />
            ))}
          </div>
        ) : loaded && !error ? (
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            {onlyName !== null
              ? t('pelago.standing.emptyEmployee', 'Nothing was granted to {{name}}.', {
                  name: onlyName
                })
              : t(
                  'pelago.standing.empty',
                  "Nothing was granted yet. What you allow with “Don't ask about this again” on an approval, or set to “No approval needed” in the table of tools, is listed here."
                )}
          </p>
        ) : offline ? (
          <p className="mt-3 text-sm text-muted-foreground">
            {t(
              'pelago.standing.offline',
              'The computer these employees work on is not connected, so the permissions granted cannot be read.'
            )}
          </p>
        ) : error ? null : (
          <div className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
            <span>{t('pelago.standing.loading', 'Loading permissions granted…')}</span>
          </div>
        )}
      </div>
    </section>
  )
}
