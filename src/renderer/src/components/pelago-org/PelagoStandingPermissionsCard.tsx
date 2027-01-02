// Collapsible list of everything the owner allowed without asking, with immediate take-back and status feedback.
import { useEffect, useId, useRef, useState } from 'react'
import { AlertCircle, ChevronDown, ChevronRight, Loader2, RefreshCw, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { formatUiRelativeTime } from '@/i18n/relative-time-format'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { PelagoStandingPermission } from '../../../../shared/ztc-bots/pelago-standing-permission'
import { formatGovernanceDateTime } from './pelago-governance-format'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import { describeStandingPermission } from './pelago-standing-offer'
import { usePelagoStandingPermissions } from './use-pelago-standing-permissions'

type FeedbackNotice = { kind: 'success' | 'error'; message: string }

export function PelagoStandingPermissionsCard({
  target,
  defaultOpen = false,
  expandNonce = 0,
  onChanged
}: {
  target: PelagoOrgRpcTarget
  defaultOpen?: boolean
  /** Incremented when navigating here from Tools or an employee profile so the list expands and scrolls into view. */
  expandNonce?: number
  onChanged?: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const contentId = useId()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(defaultOpen || expandNonce > 0)
  const [feedback, setFeedback] = useState<FeedbackNotice | null>(null)
  const { permissions, loading, error, readAt, revokingIds, reload, revoke } =
    usePelagoStandingPermissions({ target, enabled: true })

  useEffect(() => {
    if (expandNonce <= 0) {
      return
    }
    setOpen(true)
    const raf = requestAnimationFrame(() => {
      rootRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
    })
    return () => cancelAnimationFrame(raf)
  }, [expandNonce])

  const handleRevoke = async (item: PelagoStandingPermission): Promise<void> => {
    setFeedback(null)
    const outcome = await revoke(item.id)
    if (outcome.ok) {
      const msg = t('pelago.standing.revokedToast', 'Taken back. Pelago will ask you about this again.')
      setFeedback({ kind: 'success', message: msg })
      toast.success(msg)
      await Promise.resolve(onChanged?.()).catch(() => undefined)
      return
    }
    const msg = t('pelago.standing.revokeFailed', 'Could not take this back. Please try again.')
    console.warn('[standing] take back failed', outcome.error)
    setFeedback({ kind: 'error', message: msg })
    toast.error(msg)
  }

  const formatUsage = (item: PelagoStandingPermission): string | null => {
    // Calls of a saved service and work on a server are not counted, so nothing is said about them.
    if (item.what.kind === 'service' || item.what.kind === 'server') {
      return null
    }
    if (item.lastUsedAt !== null) {
      return t('pelago.standing.usedLast', 'Last used {{when}} · {{count}} times', {
        when: formatUiRelativeTime(item.lastUsedAt - readAt, locale),
        count: item.uses
      })
    }
    if (item.uses > 0) {
      return t('pelago.standing.usedCountOnly', 'Used {{count}} times', { count: item.uses })
    }
    return t('pelago.standing.unused', 'Not used yet')
  }

  const formatCreated = (item: PelagoStandingPermission): string =>
    item.createdAt !== null
      ? t('pelago.standing.allowedAt', 'Allowed {{when}}', {
          when: formatGovernanceDateTime(item.createdAt, locale)
        })
      : t('pelago.standing.allowedEarlier', 'Allowed earlier')

  return (
    <div ref={rootRef} data-pelago-standing-permissions="" className="@container/standing min-w-0">
      <Card size="sm" className="min-w-0 overflow-hidden">
        <Collapsible open={open} onOpenChange={setOpen}>
          <div className="px-1.5 py-0.5">
            <CollapsibleTrigger variant="summary" aria-controls={contentId}>
              <span className="flex min-w-0 items-center gap-2">
                <ShieldCheck className="size-4 shrink-0 text-primary" aria-hidden />
                <span className="min-w-0 break-words text-sm font-semibold text-foreground">
                  {t('pelago.standing.title', 'Permissions granted')}
                </span>
                <Badge
                  variant={permissions.length > 0 ? 'secondary' : 'outline'}
                  className="shrink-0"
                >
                  <span className="tabular-nums">{permissions.length}</span>
                </Badge>
              </span>
              {open ? (
                <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              ) : (
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              )}
            </CollapsibleTrigger>
          </div>

          <CollapsibleContent id={contentId}>
            <CardContent>
              <div className="border-t border-border/60 pt-3">
              {feedback ? (
                <p
                  role={feedback.kind === 'error' ? 'alert' : 'status'}
                  aria-live={feedback.kind === 'error' ? 'assertive' : 'polite'}
                  className={
                    feedback.kind === 'error'
                      ? 'mb-2.5 flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-2.5 py-2 text-xs text-destructive'
                      : 'mb-2.5 rounded-md border border-border bg-muted/30 px-2.5 py-2 text-xs text-foreground'
                  }
                >
                  {feedback.kind === 'error' ? (
                    <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  ) : null}
                  <span className="min-w-0 break-words">{feedback.message}</span>
                </p>
              ) : null}

              {loading && permissions.length === 0 ? (
                <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
                  <span>{t('pelago.standing.loading', 'Loading permissions granted…')}</span>
                </div>
              ) : error && permissions.length === 0 ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
                >
                  <span className="min-w-0 break-words">
                    {t('pelago.standing.loadFailed', 'Could not load the permissions granted.')}
                  </span>
                  <Button type="button" size="xs" variant="outline" onClick={() => void reload(false)}>
                    <RefreshCw className="size-3" aria-hidden />
                    <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
                  </Button>
                </div>
              ) : permissions.length === 0 ? (
                <p className="py-2 text-xs leading-relaxed text-muted-foreground">
                  {t(
                    'pelago.standing.empty',
                    "When you choose “Don't ask about this again” on an approval or turn off asking for a tool, it appears here so you can take it back anytime."
                  )}
                </p>
              ) : (
                <ul
                  aria-label={t('pelago.standing.title', 'Permissions granted')}
                  className="flex min-w-0 flex-col gap-2"
                >
                  {permissions.map((item) => {
                    const { who, what } = describeStandingPermission(item, t)
                    const busy = revokingIds.has(item.id)
                    const usage = formatUsage(item)
                    return (
                      <li
                        key={item.id}
                        data-pelago-standing-row={item.id}
                        className="flex min-w-0 flex-col gap-2 rounded-lg border border-border/70 bg-muted/15 px-3 py-2.5 @[38rem]/standing:flex-row @[38rem]/standing:items-center @[38rem]/standing:justify-between"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <Badge variant="outline" className="shrink-0">
                              {who}
                            </Badge>
                            <span className="min-w-0 break-words text-xs font-medium text-foreground">
                              {what}
                            </span>
                          </div>
                          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-2xs text-muted-foreground tabular-nums">
                            <span>{formatCreated(item)}</span>
                            {usage ? (
                              <>
                                <span aria-hidden>·</span>
                                <span>{usage}</span>
                              </>
                            ) : null}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center self-start @[38rem]/standing:self-center">
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={busy}
                            aria-label={t('pelago.standing.revokeAria', 'Take back: {{who}} — {{what}}', {
                              who,
                              what
                            })}
                            onClick={() => void handleRevoke(item)}
                          >
                            {busy ? (
                              <Loader2
                                className="size-3 animate-spin motion-reduce:animate-none"
                                aria-hidden
                              />
                            ) : null}
                            <span>{t('pelago.standing.revoke', 'Take back')}</span>
                          </Button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
              </div>
            </CardContent>
          </CollapsibleContent>
        </Collapsible>
      </Card>
    </div>
  )
}
