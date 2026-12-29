// Compact action badge pill for a single result-driven event route inside ZtcEventRuleFlowCard.
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Clock,
  FilePlus2,
  Send,
  Terminal,
  Users,
  Workflow,
  Zap
} from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import type { Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { ellipsizeCodeUnits } from '../../../../shared/text/surrogate-safe-text-slice'
import type { ZtcEventRoute } from '../../../../shared/ztc-events/ztc-event-types'

function isDynamicBotSelector(botId: string): boolean {
  return botId.startsWith('$') || botId.startsWith('dept:')
}

function dynamicBotWords(selector: string, t: Translate): string {
  if (selector === '$manager') {
    return t('pelago.events.flow.theirManager', 'their manager')
  }
  return selector === '$chief'
    ? t('pelago.events.flow.chief', 'the Chief of Staff')
    : t('pelago.events.flow.departmentLead', 'the head of a department')
}

/** A card's title without the parts filled in later: "Task alert · {{event.type}}" is "Task alert". */
function fixedTitle(template: string): string {
  return template
    .replace(/\{\{[^}]*\}\}/g, '')
    .replace(/^[\s\u00b7:\uff1a-]+|[\s\u00b7:\uff1a-]+$/g, '')
}

export function ZtcEventRouteActionPill({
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
    const label = missing
      ? t('pelago.events.flow.wakeGone', 'That employee is no longer here')
      : t('pelago.events.flow.wakeBot', 'Ask {{name}}', {
          name: bot?.name ?? dynamicBotWords(action.botId, t)
        })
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
    const label = t('pelago.events.flow.addToChart', 'Add a figure to a chart')
    return (
      <span className={baseClass} title={action.cardId}>
        <BarChart3 className="size-3 shrink-0 text-primary" aria-hidden />
        <span className="truncate">{label}</span>
      </span>
    )
  }
  if (action.kind === 'upsert_card') {
    const name = fixedTitle(action.titleTemplate)
    const label = name
      ? t('pelago.events.flow.updateNamedCard', 'Update the card "{{name}}"', { name })
      : t('pelago.events.flow.updateCard', 'Update a card')
    return (
      <span className={baseClass} title={action.cardId}>
        <FilePlus2 className="size-3 shrink-0 text-primary" aria-hidden />
        <span className="truncate">{label}</span>
      </span>
    )
  }
  if (action.kind === 'run_automation') {
    const label = t('pelago.events.flow.startScheduledTask', 'Run a scheduled task')
    return (
      <span className={baseClass} title={action.automationId}>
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
    const label = t('pelago.events.flow.emitEvent', 'Send event · {{type}}', {
      type: action.eventType
    })
    return (
      <span className={baseClass} title={label}>
        <Send className="size-3 shrink-0 text-primary" aria-hidden />
        <span className="truncate">{label}</span>
      </span>
    )
  }
  if (action.kind === 'run_pipeline') {
    const label = t('pelago.events.flow.startPipeline', 'Run an SOP pipeline')
    return (
      <span className={baseClass} title={action.pipelineId}>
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
        : t('pelago.events.flow.notifyImAll', 'your direct chat')
    const label = t('pelago.events.flow.notifyIm', 'Message you · {{target}}', {
      target: targetText
    })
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
