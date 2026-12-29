// Visual Trigger -> Condition -> Action flow card for a single result-driven event rule.
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Edit2, Filter, Trash2, Zap } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import type { Bot } from '../../../../shared/bot-types'
import type { ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import { withCurrentShippedWords } from '../../../../shared/ztc-events/pelago-shipped-rule-words'
import { summarizeZtcEventCondition } from './ztc-event-condition-summary'
import { dispatchErrorWords } from './ztc-event-dispatch-words'
import { ZtcEventRouteActionPill } from './ZtcEventRouteActionPill'
import { translateEventTriggerLabel } from './ZtcEventRulePresets'

export function ZtcEventRuleFlowCard({
  rule: saved,
  botById,
  lastError,
  confirmDelete,
  busy,
  onToggle,
  onEdit,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete
}: {
  rule: ZtcEventRule
  botById: ReadonlyMap<string, Bot>
  /** Why its last action failed; missing when it did not. */
  lastError?: string
  confirmDelete: boolean
  busy: boolean
  onToggle: (enabled: boolean) => void
  onEdit: () => void
  onRequestDelete: () => void
  onConfirmDelete: () => void
  onCancelDelete: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const rule = withCurrentShippedWords(saved) ?? saved
  const [showAllRoutes, setShowAllRoutes] = useState(false)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const deleteTriggerRef = useRef<HTMLButtonElement>(null)
  const prevConfirmRef = useRef(confirmDelete)

  useEffect(() => {
    if (!prevConfirmRef.current && confirmDelete) {
      cancelRef.current?.focus()
    } else if (prevConfirmRef.current && !confirmDelete) {
      deleteTriggerRef.current?.focus()
    }
    prevConfirmRef.current = confirmDelete
  }, [confirmDelete])

  useEffect(() => {
    if (!confirmDelete) {
      return undefined
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !hasVisibleOverlay()
      ) {
        event.preventDefault()
        event.stopPropagation()
        onCancelDelete()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [confirmDelete, onCancelDelete])

  const isActive = rule.enabled && !rule.circuitBroken
  const hasTrustedToolsRoute = rule.routes.some(
    (route) => route.action.kind === 'run_pipeline' && route.action.allowTrustedTools === true
  )
  const visibleTriggers = rule.eventTypes.slice(0, 2)
  const hiddenTriggers = rule.eventTypes.slice(2)
  const visibleRoutes = showAllRoutes ? rule.routes : rule.routes.slice(0, 3)
  const extraRoutes = rule.routes.length - 3

  return (
    <article
      data-pelago-event-flow-card=""
      className={cn(
        'flex flex-col gap-3 rounded-xl border bg-card p-3.5 shadow-xs transition-colors',
        rule.circuitBroken
          ? 'border-destructive/45'
          : isActive
            ? 'border-border'
            : 'border-border/80 bg-card/85'
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3
              className="max-w-full truncate text-xs font-semibold text-foreground"
              title={rule.name}
            >
              {rule.name}
            </h3>
            {rule.circuitBroken ? (
              <Badge variant="destructive" data-pelago-circuit-broken="">
                {t('ztc.events.circuitBrokenCount', 'Stopped automatically ({{count}} failures)', {
                  count: rule.failureCount
                })}
              </Badge>
            ) : rule.failureCount > 0 ? (
              <Badge variant="warning">
                {t('ztc.events.consecutiveFailures', '{{count}} failures', {
                  count: rule.failureCount
                })}
              </Badge>
            ) : null}
            {hasTrustedToolsRoute ? (
              <Badge variant="outline" data-pelago-trusted-local-badge="">
                {t('ztc.events.trustedLocalBadge', 'Can use local tools')}
              </Badge>
            ) : null}
            {!isActive ? (
              <Badge variant="outline">{t('pelago.events.flow.statusPaused', 'Paused')}</Badge>
            ) : (
              <Badge variant="secondary">{t('pelago.events.flow.statusEnabled', 'Enabled')}</Badge>
            )}
          </div>
          {rule.description ? (
            <p className="text-2xs break-words text-muted-foreground">{rule.description}</p>
          ) : null}
          {lastError ? (
            <p className="text-2xs break-words text-destructive">
              {t('ztc.events.lastError', 'Last time it failed: {{reason}}', {
                reason: dispatchErrorWords(lastError, t)
              })}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Switch
            checked={isActive}
            disabled={busy}
            onCheckedChange={onToggle}
            aria-label={t('ztc.events.toggleRuleAria', 'Toggle {{name}}', { name: rule.name })}
          />
          {confirmDelete ? (
            <>
              <Button
                type="button"
                size="xs"
                variant="destructive"
                disabled={busy}
                aria-label={t('ztc.events.deleteRuleAria', 'Delete {{name}}', { name: rule.name })}
                onClick={onConfirmDelete}
              >
                {t('ztc.events.delete', 'Delete')}
              </Button>
              <Button
                ref={cancelRef}
                type="button"
                size="xs"
                variant="ghost"
                disabled={busy}
                aria-label={t('pelago.events.flow.cancelDeleteAria', 'Cancel deleting {{name}}', {
                  name: rule.name
                })}
                onClick={onCancelDelete}
              >
                {t('ztc.events.cancel', 'Cancel')}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={busy}
                onClick={onEdit}
                title={t('ztc.events.editRuleAria', 'Edit {{name}}', { name: rule.name })}
                aria-label={t('ztc.events.editRuleAria', 'Edit {{name}}', { name: rule.name })}
              >
                <Edit2 className="size-3.5" aria-hidden />
              </Button>
              <Button
                ref={deleteTriggerRef}
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={busy}
                onClick={onRequestDelete}
                title={t('ztc.events.deleteRuleAria', 'Delete {{name}}', { name: rule.name })}
                aria-label={t('ztc.events.deleteRuleAria', 'Delete {{name}}', { name: rule.name })}
              >
                <Trash2 className="size-3.5" aria-hidden />
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        {(visibleRoutes.length > 0 ? visibleRoutes : [null]).map((route) => {
          const cond = route ? summarizeZtcEventCondition(route.when, botById, t) : null
          return (
            <div
              key={route ? route.id : 'no-routes'}
              className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border/70 bg-muted/25 px-2.5 py-2"
            >
              {visibleTriggers.map((type, tIdx) => (
                <span
                  key={`${type}-${tIdx}`}
                  title={type}
                  className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-3xs font-medium text-foreground"
                >
                  <Zap className="size-3 shrink-0 text-primary" aria-hidden />
                  <span className="truncate">
                    {translateEventTriggerLabel(t, type)}
                  </span>
                </span>
              ))}
              {hiddenTriggers.length > 0 ? (
                <span
                  title={hiddenTriggers
                    .map((type) => translateEventTriggerLabel(t, type))
                    .join(', ')}
                  className="rounded-full border border-border bg-card px-2 py-1 text-3xs text-muted-foreground tabular-nums"
                >
                  +{hiddenTriggers.length}
                </span>
              ) : null}

              {route && cond ? (
                <>
                  {visibleTriggers.length > 0 ? (
                    <ArrowRight className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                  ) : null}
                  <span
                    title={cond.text}
                    className={cn(
                      'inline-flex min-w-0 max-w-full items-center gap-1 rounded-2xl border px-2.5 py-1 text-3xs',
                      cond.kind === 'never'
                        ? 'border-destructive/40 bg-destructive/8 text-destructive'
                        : 'border-border/80 bg-background text-muted-foreground'
                    )}
                  >
                    <Filter className="size-2.5 shrink-0 opacity-75" aria-hidden />
                    <span
                      className={cn('min-w-0 break-words', cond.kind === 'expr' && 'text-foreground')}
                    >
                      {cond.text}
                    </span>
                  </span>
                  <ArrowRight className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                  <ZtcEventRouteActionPill route={route} botById={botById} t={t} />
                </>
              ) : (
                <span className="text-3xs text-muted-foreground">
                  {t('pelago.events.flow.noRoutes', 'No action set yet')}
                </span>
              )}
            </div>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-3xs text-muted-foreground tabular-nums">
        <div className="flex items-center gap-2">
          <span>
            {t('ztc.events.routesCount', '{{count}} action(s)', { count: rule.routes.length })}
          </span>
          {extraRoutes > 0 ? (
            <button
              type="button"
              aria-expanded={showAllRoutes}
              onClick={() => setShowAllRoutes((prev) => !prev)}
              className="rounded px-1 font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {showAllRoutes
                ? t('pelago.events.flow.showLessRoutes', 'Show fewer')
                : t('pelago.events.flow.moreRoutes', '+{{count}} more', { count: extraRoutes })}
            </button>
          ) : null}
        </div>
        <span>{t('ztc.events.depthLimit', 'up to {{depth}} chained rules', { depth: rule.maxDepth })}</span>
      </div>
    </article>
  )
}
