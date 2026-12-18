// Visual builder dialog for creating and editing result-driven ZTC event rules.
import { useEffect, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { ownBotHost } from '@/lib/bot-hosts'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Automation } from '../../../../shared/automations/automation-definition'
import type { Bot } from '../../../../shared/bot-types'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import {
  ZTC_BUILT_IN_EVENT_TYPES,
  type ZtcEventRoute,
  type ZtcEventRule
} from '../../../../shared/ztc-events/ztc-event-types'
import { listAutomationsForTarget } from '../automations/hosts/automation-host-client'
import { listZtcCards } from '../ztc-dashboard/ztc-cards-client'
import { ZtcEventGovernanceSection } from './ZtcEventGovernanceSection'
import { ZtcEventRouteEditor } from './ZtcEventRouteEditor'
import {
  buildZtcEventPresets,
  createEmptyRoute,
  createInitialRuleDraft,
  translateEventTriggerLabel,
  type ZtcRuleDraft
} from './ZtcEventRulePresets'
import { upsertZtcEventRule, type ZtcEventsRpcTarget } from './ztc-events-client'

const BUILT_IN_EVENT_TYPE_SET = new Set<string>(ZTC_BUILT_IN_EVENT_TYPES)

function ZtcEventRuleEditorForm({
  editing,
  bots,
  cards,
  automations,
  target,
  saving,
  onSavingChange,
  onClose,
  onSaved
}: {
  editing: ZtcEventRule | null
  bots: readonly Bot[]
  cards: readonly ZtcCardRecord[]
  automations: readonly Automation[]
  target?: ZtcEventsRpcTarget
  saving: boolean
  onSavingChange: (next: boolean) => void
  onClose: () => void
  onSaved: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const firstBotId = bots[0]?.id ?? ''
  const [draft, setDraft] = useState<ZtcRuleDraft>(() =>
    createInitialRuleDraft(editing, firstBotId, t)
  )
  const [showAdvanced, setShowAdvanced] = useState(
    () =>
      editing !== null &&
      (editing.matchMode !== 'all' || editing.maxDepth !== 6 || editing.cooldownMs > 0)
  )
  const [customTopic, setCustomTopic] = useState('')
  const [error, setError] = useState<string | null>(null)

  const presets = buildZtcEventPresets(firstBotId, t)
  const customTopics = draft.eventTypes.filter((type) => !BUILT_IN_EVENT_TYPE_SET.has(type))

  const toggleEventType = (eventType: string) => {
    setDraft((prev) => {
      const exists = prev.eventTypes.includes(eventType)
      const next = exists
        ? prev.eventTypes.filter((item) => item !== eventType)
        : [...prev.eventTypes, eventType]
      return { ...prev, eventTypes: next.length > 0 ? next : [eventType] }
    })
  }

  const addCustomTopic = () => {
    const trimmed = customTopic.trim()
    if (!trimmed) {
      return
    }
    setDraft((prev) => ({
      ...prev,
      eventTypes: prev.eventTypes.includes(trimmed)
        ? prev.eventTypes
        : [...prev.eventTypes, trimmed]
    }))
    setCustomTopic('')
  }

  const updateRoute = (routeId: string, nextRoute: ZtcEventRoute) => {
    setDraft((prev) => ({
      ...prev,
      routes: prev.routes.map((r) => (r.id === routeId ? nextRoute : r))
    }))
  }

  const handleSave = async () => {
    if (!draft.name.trim()) {
      setError(t('ztc.events.editor.nameRequired', 'Rule name is required.'))
      return
    }
    const emptyImRoute = draft.routes.find(
      (route) => route.action.kind === 'notify_im' && !route.action.messageTemplate.trim()
    )
    if (emptyImRoute) {
      setError(
        t(
          'ztc.events.editor.notifyImMessageRequired',
          'IM notification message template cannot be empty.'
        )
      )
      return
    }
    onSavingChange(true)
    setError(null)
    await runWithFinally(
      async () => {
        try {
          await upsertZtcEventRule(
            {
              ...(draft.id ? { id: draft.id } : {}),
              name: draft.name.trim(),
              ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
              eventTypes: draft.eventTypes,
              matchMode: draft.matchMode,
              maxDepth: draft.maxDepth,
              cooldownMs: draft.cooldownMs,
              routes: draft.routes
            },
            target
          )
          onSaved()
          onClose()
        } catch (err) {
          setError(
            err instanceof Error
              ? err.message
              : t('ztc.events.editor.saveFailed', 'Failed to save event rule.')
          )
        }
      },
      () => onSavingChange(false)
    )
  }

  return (
    <div className="flex flex-col gap-4 py-1">
      {!editing ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-2xs font-medium text-muted-foreground">
            {t('ztc.events.editor.presetsLabel', 'Presets:')}
          </span>
          {presets.map((preset) => (
            <Button
              key={preset.label}
              size="xs"
              variant="outline"
              onClick={() => setDraft(preset.draft)}
            >
              {preset.label}
            </Button>
          ))}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-foreground">
            {t('ztc.events.editor.ruleName', 'Rule Name')}
          </label>
          <Input
            density="compact"
            value={draft.name}
            onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
            placeholder={t(
              'ztc.events.editor.ruleNamePlaceholder',
              'e.g. Route Eval Result to Bot'
            )}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-foreground">
            {t('ztc.events.editor.description', 'Description (optional)')}
          </label>
          <Input
            density="compact"
            value={draft.description}
            onChange={(e) => setDraft((p) => ({ ...p, description: e.target.value }))}
            placeholder={t(
              'ztc.events.editor.descriptionPlaceholder',
              'What this rule coordinates'
            )}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-foreground">
          {t('ztc.events.editor.whenTrigger', 'When Event Type Matches')}
        </label>
        <div className="flex flex-wrap gap-1">
          {ZTC_BUILT_IN_EVENT_TYPES.map((type) => (
            <Button
              key={type}
              size="xs"
              variant={draft.eventTypes.includes(type) ? 'secondary' : 'outline'}
              title={type}
              onClick={() => toggleEventType(type)}
            >
              {translateEventTriggerLabel(t, type)}
            </Button>
          ))}
          {customTopics.map((topic) => (
            <Button
              key={topic}
              size="xs"
              variant="secondary"
              onClick={() => toggleEventType(topic)}
              aria-label={t('ztc.events.editor.removeTopicAria', 'Remove topic {{topic}}', {
                topic
              })}
            >
              <span>{topic}</span>
              <X className="size-3" />
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-1.5 pt-1">
          <Input
            density="compact"
            value={customTopic}
            onChange={(e) => setCustomTopic(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addCustomTopic()
              }
            }}
            placeholder={t(
              'ztc.events.editor.customTopicPlaceholder',
              'Custom topic or wildcard (e.g. deploy.*)'
            )}
          />
          <Button type="button" size="toolbar" variant="outline" onClick={addCustomTopic}>
            {t('ztc.events.editor.addTopic', 'Add Topic')}
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <label className="text-xs font-medium text-foreground">
            {t('ztc.events.editor.routesTitle', 'Conditional Routes ({{count}})', {
              count: draft.routes.length
            })}
          </label>
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              setDraft((p) => ({ ...p, routes: [...p.routes, createEmptyRoute(firstBotId, t)] }))
            }
          >
            <Plus className="size-3.5" />
            <span>{t('ztc.events.editor.addRoute', 'Add Route')}</span>
          </Button>
        </div>

        {draft.routes.map((route) => (
          <ZtcEventRouteEditor
            key={route.id}
            route={route}
            bots={bots}
            cards={cards}
            automations={automations}
            canRemove={draft.routes.length > 1}
            onChange={(next) => updateRoute(route.id, next)}
            onRemove={() =>
              setDraft((p) => ({
                ...p,
                routes: p.routes.filter((item) => item.id !== route.id)
              }))
            }
          />
        ))}
      </div>

      <ZtcEventGovernanceSection
        expanded={showAdvanced}
        onToggle={() => setShowAdvanced((prev) => !prev)}
        matchMode={draft.matchMode}
        maxDepth={draft.maxDepth}
        cooldownMs={draft.cooldownMs}
        onChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
      />

      {error ? (
        <div role="alert" className="text-xs text-destructive">
          {error}
        </div>
      ) : null}

      <DialogFooter>
        <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={onClose}>
          {t('ztc.events.editor.cancel', 'Cancel')}
        </Button>
        <Button type="button" size="sm" disabled={saving} onClick={() => void handleSave()}>
          {saving
            ? t('ztc.events.editor.saving', 'Saving…')
            : t('ztc.events.editor.save', 'Save Rule')}
        </Button>
      </DialogFooter>
    </div>
  )
}

export function ZtcEventRuleEditorDialog({
  open,
  editing,
  target,
  bots: hostBots,
  onClose,
  onSaved
}: {
  open: boolean
  editing: ZtcEventRule | null
  target?: ZtcEventsRpcTarget
  bots?: readonly Bot[]
  onClose: () => void
  onSaved: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const fallbackBots = useBots(!hostBots)
  const bots = hostBots ?? fallbackBots
  const [cards, setCards] = useState<ZtcCardRecord[]>([])
  const [automations, setAutomations] = useState<Automation[]>([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) {
      return
    }
    let live = true
    const effectiveTarget = target ?? ownBotHost().target
    void Promise.all([
      listZtcCards({}, effectiveTarget)
        .then((res) => res.cards)
        .catch((): ZtcCardRecord[] => []),
      listAutomationsForTarget(effectiveTarget).catch((): Automation[] => [])
    ]).then(([loadedCards, loadedAutos]) => {
      if (live) {
        setCards(loadedCards)
        setAutomations(loadedAutos)
      }
    })
    return () => {
      live = false
    }
  }, [open, target])

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !saving) {
          onClose()
        }
      }}
    >
      <DialogContent
        size="form"
        showCloseButton
        scrollable
        busy={saving}
        aria-describedby={undefined}
        className="sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle>
            {editing
              ? t('ztc.events.editor.editTitle', 'Edit Event Rule')
              : t('ztc.events.editor.newTitle', 'New Result-Driven Event Rule')}
          </DialogTitle>
        </DialogHeader>
        {open ? (
          <ZtcEventRuleEditorForm
            key={editing ? `${editing.id}:${editing.updatedAt}` : 'new'}
            editing={editing}
            bots={bots}
            cards={cards}
            automations={automations}
            target={target}
            saving={saving}
            onSavingChange={setSaving}
            onClose={onClose}
            onSaved={onSaved}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
