// Visual Trigger -> Condition -> Action flow card for a single result-driven event rule.
import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Bell,
  Clock,
  Edit2,
  FilePlus2,
  Filter,
  Send,
  Terminal,
  Trash2,
  Users,
  Workflow,
  Zap
} from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import type { Bot } from '../../../../shared/bot-types'
import { ellipsizeCodeUnits } from '../../../../shared/text/surrogate-safe-text-slice'
import type { ZtcEventRoute, ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import { summarizeZtcEventCondition } from './ztc-event-condition-summary'
import { translateEventTriggerLabel } from './ZtcEventRulePresets'

function isDynamicBotSelector(botId: string): boolean {
  return botId.startsWith('$') || botId.startsWith('dept:')
}

function RouteActionPill({
  route,
  botById,
  t
}: {
  route: ZtcEventRoute
  botById: ReadonlyMap<string, Bot>
  t: Translate
}): React.JSX.Element {
  const { action } = route
  const baseClass =
    'inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-primary/30 bg-primary/8 px-2.5 py-1 text-3xs font-medium text-foreground'

  if (action.kind === 'wake_bot') {
    const bot = botById.get(action.botId)
    const dynamic = !bot && isDynamicBotSelector(action.botId)
    const missing = !bot && !dynamic
    const name = bot?.name ?? action.botId
    const label = missing
      ? t('pelago.events.flow.wakeMissing', 'Missing employee · {{id}}', { id: action.botId })
      : t('pelago.events.flow.wakeBot', 'Wake {{name}}', { name })
    return (
      <span
        title={label}
        className={cn(
          baseClass,
          missing &&
            'border-[var(--status-warning-border)] bg-[var(--status-warning-background)] text-[var(--status-warning-text)]'
        )}
      >
        {bot ? (
          <BotAvatar bot={bot} className="size-4 shrink-0 rounded text-3xs" />
        ) : dynamic ? (
          <Users className="size-3 shrink-0 text-primary" aria-hidden />
        ) : (
          <AlertTriangle className="size-3 shrink-0" aria-hidden />
        )}
        <span className="truncate">{label}</span>
      </span>
    )
  }
  if (action.kind === 'patch_card') {
    const label = t('pelago.events.flow.patchCard', 'Update card · {{id}}', { id: action.cardId })
    return (
      <span className={baseClass} title={label}>
        <BarChart3 className="size-3 shrink-0 text-primary" aria-hidden />
        <span className="truncate">{label}</span>
      </span>
    )
  }
  if (action.kind === 'upsert_card') {
    const label = t('pelago.events.flow.upsertCard', 'Upsert card · {{id}}', { id: action.cardId })
    return (
      <span className={baseClass} title={label}>
        <FilePlus2 className="size-3 shrink-0 text-primary" aria-hidden />
        <span className="truncate">{label}</span>
      </span>
    )
  }
  if (action.kind === 'run_automation') {
    const label = t('pelago.events.flow.runRoutine', 'Run routine · {{id}}', {
      id: action.automationId
    })
    return (
      <span className={baseClass} title={label}>
        <Clock className="size-3 shrink-0 text-primary" aria-hidden />
        <span className="truncate">{label}</span>
      </span>
    )
  }
  if (action.kind === 'run_command') {
    const label = t('pelago.events.flow.runCommand', 'Run · {{cmd}}', { cmd: action.command })
    return (
      <span className={baseClass} title={label}>
        <Terminal className="size-3 shrink-0 text-primary" aria-hidden />
        <span className="truncate font-mono">{ellipsizeCodeUnits(label, 48)}</span>
      </span>
    )
  }
  if (action.kind === 'emit_event') {
    const label = t('pelago.events.flow.emitEvent', 'Emit · {{type}}', { type: action.eventType })
    return (
      <span className={baseClass} title={label}>
        <Send className="size-3 shrink-0 text-primary" aria-hidden />
        <span className="truncate">{label}</span>
      </span>
    )
  }
  if (action.kind === 'run_pipeline') {
    const label = t('pelago.events.flow.runPipeline', 'Run SOP · {{id}}', {
      id: action.pipelineId
    })
    return (
      <span className={baseClass} title={label}>
        <Workflow className="size-3 shrink-0 text-primary" aria-hidden />
        <span className="truncate">{label}</span>
      </span>
    )
  }
  if (action.kind === 'notify_im') {
    const targetText =
      action.channels && action.channels.length === 1
        ? action.channels[0] === 'feishu'
          ? t('pelago.events.flow.notifyImFeishu', 'Feishu')
          : t('pelago.events.flow.notifyImTelegram', 'Telegram')
        : t('pelago.events.flow.notifyImAll', 'IM Owner DM')
    const label = t('pelago.events.flow.notifyIm', 'Notify · {{target}}', { target: targetText })
    return (
      <span className={baseClass} title={label}>
        <Bell className="size-3 shrink-0 text-primary" aria-hidden />
        <span className="truncate">{label}</span>
      </span>
    )
  }
  const unknownAction: unknown = action
  const fallbackKind =
    typeof unknownAction === 'object' && unknownAction !== null && 'kind' in unknownAction
      ? String(unknownAction.kind ?? 'action')
      : 'action'
  return (
    <span className={baseClass} title={fallbackKind}>
      <Zap className="size-3 shrink-0 text-primary" aria-hidden />
      <span className="truncate">{fallbackKind}</span>
    </span>
  )
}

export function ZtcEventRuleFlowCard({
  rule,
  botById,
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
  confirmDelete: boolean
  busy: boolean
  onToggle: (enabled: boolean) => void
  onEdit: () => void
  onRequestDelete: () => void
  onConfirmDelete: () => void
  onCancelDelete: () => void
}): React.JSX.Element {
  const t = useTranslate()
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
                {t('ztc.events.circuitBrokenCount', 'Circuit Broken ({{count}} failures)', {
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
                {t('ztc.events.trustedLocalBadge', 'Trusted Local Tools')}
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
          const cond = route ? summarizeZtcEventCondition(route.when, t) : null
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
                    title={cond.full}
                    className={cn(
                      'inline-flex min-w-0 max-w-[min(16rem,100%)] items-center gap-1 rounded-full border px-2.5 py-1 text-3xs',
                      cond.kind === 'never'
                        ? 'border-destructive/40 bg-destructive/8 text-destructive'
                        : 'border-border/80 bg-background text-muted-foreground'
                    )}
                  >
                    <Filter className="size-2.5 shrink-0 opacity-75" aria-hidden />
                    <span
                      className={cn(
                        'truncate',
                        cond.kind === 'expr' && 'font-mono text-foreground'
                      )}
                    >
                      {cond.display}
                    </span>
                  </span>
                  <ArrowRight className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                  <RouteActionPill route={route} botById={botById} t={t} />
                </>
              ) : (
                <span className="text-3xs text-muted-foreground">
                  {t('pelago.events.flow.noRoutes', 'No action routes configured')}
                </span>
              )}
            </div>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-3xs text-muted-foreground tabular-nums">
        <div className="flex items-center gap-2">
          <span>
            {t('ztc.events.routesCount', '{{count}} routes', { count: rule.routes.length })}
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
        <span>{t('ztc.events.depthLimit', 'depth ≤ {{depth}}', { depth: rule.maxDepth })}</span>
      </div>
    </article>
  )
}
