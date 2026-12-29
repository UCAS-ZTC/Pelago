// Route condition and action editor card used inside ZtcEventRuleEditorDialog.
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { Automation } from '../../../../shared/automations/automation-definition'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { pickTriageBot } from '../../../../shared/ztc-bots/pelago-triage-bot'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import type {
  ZtcEventRoute,
  ZtcEventRouteAction
} from '../../../../shared/ztc-events/ztc-event-types'
import { ZtcEventRouteActionFields } from './ZtcEventRouteActionFields'
import { ZtcEventRouteConditionRow } from './ZtcEventRouteConditionRow'
import type { ZtcEventsRpcTarget } from './ztc-events-client'

const ROUTE_ACTION_LABEL_SPECS: Readonly<
  Record<ZtcEventRouteAction['kind'], readonly [string, string]>
> = {
  wake_bot: ['ztc.events.editor.route.actionWakeBot', 'Ask an employee to handle it'],
  patch_card: ['ztc.events.editor.route.actionPatchCard', 'Add a point to a chart card'],
  upsert_card: ['ztc.events.editor.route.actionUpsertCard', 'Create or update a card on Home'],
  run_automation: ['ztc.events.editor.route.actionRunAutomation', 'Run a scheduled task'],
  run_command: ['ztc.events.editor.route.actionRunCommand', 'Run a command on this computer'],
  emit_event: ['ztc.events.editor.route.actionEmitEvent', 'Start other rules'],
  notify_im: ['ztc.events.editor.route.actionNotifyIm', 'Message you on Feishu or Telegram'],
  run_pipeline: ['ztc.events.editor.route.actionRunPipeline', 'Run SOP Pipeline']
}

function resolveRouteNameOnActionSwitch(
  currentName: string,
  nextKind: ZtcEventRouteAction['kind'],
  t: Translate
): string {
  const trimmed = currentName.trim()
  const [nextKey, nextFallback] = ROUTE_ACTION_LABEL_SPECS[nextKind]
  const nextLabel = t(nextKey, nextFallback)
  if (!trimmed) {
    return nextLabel
  }
  const emptyDefault = t(
    'ztc.events.editor.route.emptyRouteName',
    'Ask an employee when the conditions match'
  )
  if (trimmed === 'Wake Bot on Match' || trimmed === emptyDefault) {
    return nextLabel
  }
  for (const [key, fallback] of Object.values(ROUTE_ACTION_LABEL_SPECS)) {
    if (trimmed === fallback || trimmed === t(key, fallback)) {
      return nextLabel
    }
  }
  return currentName
}

function isRouteActionKind(value: string): value is ZtcEventRouteAction['kind'] {
  return (
    value === 'wake_bot' ||
    value === 'patch_card' ||
    value === 'upsert_card' ||
    value === 'run_automation' ||
    value === 'run_command' ||
    value === 'emit_event' ||
    value === 'notify_im' ||
    value === 'run_pipeline'
  )
}

function defaultActionForKind(
  kind: ZtcEventRouteAction['kind'],
  botId: string,
  cards: readonly ZtcCardRecord[],
  t: Translate
): ZtcEventRouteAction {
  switch (kind) {
    case 'wake_bot':
      return {
        kind: 'wake_bot',
        botId,
        promptTemplate: t(
          'ztc.events.editor.route.defaultWakePrompt',
          'Something happened that needs a look. Read what is below and handle it.'
        )
      }
    case 'patch_card': {
      const firstChartCard = cards.find((c) => c.blocks.some((b) => b.type === 'chart'))
      const firstChartBlock = firstChartCard?.blocks.find((b) => b.type === 'chart')
      const firstSeriesId =
        firstChartBlock?.type === 'chart' ? firstChartBlock.series[0]?.id : undefined
      return {
        kind: 'patch_card',
        cardId: firstChartCard?.cardId ?? '',
        shared: true,
        seriesId: firstSeriesId ?? 'score',
        xTemplate: '{{payload.runId}}',
        yPath: 'result.score'
      }
    }
    case 'upsert_card':
      return {
        kind: 'upsert_card',
        cardId: 'event-status-card',
        shared: true,
        titleTemplate: t('ztc.events.editor.route.defaultUpsertTitle', 'Latest result'),
        markdownTemplate: t(
          'ztc.events.editor.route.defaultUpsertMd',
          '{{result.outputPreview}}{{result.error}}'
        )
      }
    case 'run_automation':
      return { kind: 'run_automation', automationId: '' }
    case 'run_command':
      return {
        kind: 'run_command',
        command: 'node -e "console.log(JSON.stringify({ ok: true }))"',
        emitResultEventType: 'bot.custom'
      }
    case 'emit_event':
      return { kind: 'emit_event', eventType: 'bot.custom' }
    case 'notify_im':
      return {
        kind: 'notify_im',
        target: 'owner_dm',
        titleTemplate: t('ztc.events.editor.route.defaultNotifyImTitle', 'Something happened in Pelago'),
        messageTemplate: t(
          'ztc.events.editor.route.defaultNotifyImMessage',
          '{{payload.automationName}}{{payload.pipelineName}}{{payload.title}}\n{{result.outputPreview}}{{result.error}}'
        ),
        severity: 'info'
      }
    case 'run_pipeline':
      return {
        kind: 'run_pipeline',
        pipelineId: ''
      }
  }
}

export function ZtcEventRouteEditor({
  route,
  bots,
  cards,
  automations,
  eventTypes,
  pipelines,
  pipelinesLoaded,
  target,
  canRemove,
  onChange,
  onMigrateBareTopics,
  onRemove
}: {
  route: ZtcEventRoute
  bots: readonly Bot[]
  cards: readonly ZtcCardRecord[]
  automations: readonly Automation[]
  eventTypes?: readonly string[]
  pipelines?: readonly PelagoPipelineDefinition[]
  pipelinesLoaded?: boolean
  target?: ZtcEventsRpcTarget
  canRemove: boolean
  onChange: (next: ZtcEventRoute) => void
  onMigrateBareTopics?: () => void
  onRemove: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const firstBotId = pickTriageBot(bots)?.id ?? ''

  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-muted/20 p-3">
      {canRemove ? (
        <div className="flex items-center gap-2">
          <Input
            density="compact"
            value={route.name}
            onChange={(e) => onChange({ ...route, name: e.target.value })}
            placeholder={t(
              'ztc.events.editor.route.namePlaceholder',
              'Name this action, for example: ask an employee to look'
            )}
          />
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={onRemove}
            aria-label={t('ztc.events.editor.route.removeAria', 'Remove route')}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Select
            value={route.action.kind}
            onValueChange={(value) => {
              if (!isRouteActionKind(value)) {
                return
              }
              onChange({
                ...route,
                name: resolveRouteNameOnActionSwitch(route.name, value, t),
                action: defaultActionForKind(value, firstBotId, cards, t)
              })
            }}
          >
            <SelectTrigger
              size="sm"
              density="compact"
              className="w-60"
              aria-label={t('ztc.events.editor.doTitle', '2. What should happen?')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="wake_bot">
                {t('ztc.events.editor.route.actionWakeBot', 'Ask an employee to handle it')}
              </SelectItem>
              <SelectItem value="notify_im">
                {t('ztc.events.editor.route.actionNotifyIm', 'Message you on Feishu or Telegram')}
              </SelectItem>
              <SelectItem value="upsert_card">
                {t('ztc.events.editor.route.actionUpsertCard', 'Create or update a card on Home')}
              </SelectItem>
              <SelectItem value="run_automation">
                {t('ztc.events.editor.route.actionRunAutomation', 'Run a scheduled task')}
              </SelectItem>
              <SelectItem value="run_pipeline">
                {t('ztc.events.editor.route.actionRunPipeline', 'Run SOP Pipeline')}
              </SelectItem>
              <SelectItem value="patch_card">
                {t('ztc.events.editor.route.actionPatchCard', 'Add a point to a chart card')}
              </SelectItem>
              <SelectItem value="run_command">
                {t('ztc.events.editor.route.actionRunCommand', 'Run a command on this computer')}
              </SelectItem>
              <SelectItem value="emit_event">
                {t('ztc.events.editor.route.actionEmitEvent', 'Start other rules')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <ZtcEventRouteActionFields
          action={route.action}
          bots={bots}
          cards={cards}
          automations={automations}
          eventTypes={eventTypes}
          pipelines={pipelines}
          pipelinesLoaded={pipelinesLoaded}
          target={target}
          onChange={(nextAction) => onChange({ ...route, action: nextAction })}
          onMigrateBareTopics={onMigrateBareTopics}
        />
      </div>

      <ZtcEventRouteConditionRow
        when={route.when}
        onChange={(nextWhen) => onChange({ ...route, when: nextWhen })}
      />
    </div>
  )
}
