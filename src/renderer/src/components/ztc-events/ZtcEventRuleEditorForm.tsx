// Inner form body for ZtcEventRuleEditorDialog with dirty-tracking & preset overwrite guard.
import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Loader2, Plus, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { usePelagoUnsavedConfirm } from '@/components/settings/bots/ztc-shared/use-pelago-unsaved-confirm'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Automation } from '../../../../shared/automations/automation-definition'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import {
  normalizeBareTopicToTrustedLocalWebhook,
  type ZtcEventRoute,
  type ZtcEventRule
} from '../../../../shared/ztc-events/ztc-event-types'
import { validateEventRuleWakeTargets } from '../../../../shared/ztc-events/ztc-event-rule-targets'
import { listPelagoPipelines } from '../pelago-pipelines/pelago-pipelines-client'
import { ZtcEventGovernanceSection } from './ZtcEventGovernanceSection'
import { ZtcEventRouteEditor } from './ZtcEventRouteEditor'
import {
  buildZtcEventPresets,
  createEmptyRoute,
  createInitialRuleDraft,
  type ZtcRuleDraft
} from './ZtcEventRulePresets'
import { pickTriageBot } from '../../../../shared/ztc-bots/pelago-triage-bot'
import {
  applyTrustedOptInToToolRoutes,
  summarizeEventFormPipelineTrust,
  ZtcEventRuleTrustAlertBar
} from './ZtcEventRuleTrustAlertBar'
import { ZtcEventTypesField } from './ZtcEventTypesField'
import { suggestRuleName } from './suggest-rule-name'
import { upsertZtcEventRule, type ZtcEventsRpcTarget } from './ztc-events-client'

export function ZtcEventRuleEditorForm({
  editing,
  initialDraft,
  bots,
  cards,
  automations,
  pipelines: providedPipelines,
  pipelinesLoaded: providedPipelinesLoaded,
  depsError,
  onRetryDeps,
  target,
  saving,
  onSavingChange,
  onDirtyChange,
  onRequestClose,
  onForceClose,
  onSaved
}: {
  editing: ZtcEventRule | null
  initialDraft?: ZtcRuleDraft | null
  bots: readonly Bot[]
  cards: readonly ZtcCardRecord[]
  automations: readonly Automation[]
  pipelines?: readonly PelagoPipelineDefinition[]
  pipelinesLoaded?: boolean
  depsError: string | null
  onRetryDeps: () => void
  target?: ZtcEventsRpcTarget
  saving: boolean
  onSavingChange: (next: boolean) => void
  onDirtyChange: (dirty: boolean) => void
  onRequestClose: () => void
  onForceClose: () => void
  onSaved: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const confirmDiscard = usePelagoUnsavedConfirm()
  // Someone at work who can look into things; the first on the list may be paused.
  const firstBotId = pickTriageBot(bots)?.id ?? ''
  const [draft, setDraft] = useState<ZtcRuleDraft>(() =>
    editing
      ? createInitialRuleDraft(editing, firstBotId, t)
      : initialDraft
        ? structuredClone(initialDraft)
        : createInitialRuleDraft(null, firstBotId, t)
  )
  const [customTopic, setCustomTopic] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [fetchedPipelines, setFetchedPipelines] = useState<PelagoPipelineDefinition[]>([])
  const [fetchedLoaded, setFetchedLoaded] = useState(false)
  const targetEnvId = target && target.kind === 'environment' ? target.environmentId : null
  const effectiveTarget = useMemo<ZtcEventsRpcTarget>(
    () =>
      targetEnvId ? { kind: 'environment', environmentId: targetEnvId } : ownBotHost().target,
    [targetEnvId]
  )
  const pipelines = providedPipelines ?? fetchedPipelines
  const pipelinesLoaded = providedPipelinesLoaded ?? fetchedLoaded

  useEffect(() => {
    if (providedPipelines !== undefined || providedPipelinesLoaded !== undefined) {
      return
    }
    let live = true
    void listPelagoPipelines(effectiveTarget)
      .then((res) => {
        if (live) {
          setFetchedPipelines(res.pipelines)
          setFetchedLoaded(true)
        }
      })
      .catch(() => {
        if (live) {
          setFetchedPipelines([])
          setFetchedLoaded(false)
        }
      })
    return () => {
      live = false
    }
  }, [effectiveTarget, providedPipelines, providedPipelinesLoaded])

  const migrateBareTopics = () => {
    setDraft((prev) => {
      const migrated = prev.eventTypes.map(normalizeBareTopicToTrustedLocalWebhook)
      return { ...prev, eventTypes: [...new Set(migrated)] }
    })
  }

  const formTrustSummary = useMemo(
    () => summarizeEventFormPipelineTrust(draft.eventTypes, draft.routes, pipelines),
    [draft.eventTypes, draft.routes, pipelines]
  )

  const enableAllMissingTrustedRoutes = () => {
    setDraft((prev) => ({ ...prev, routes: applyTrustedOptInToToolRoutes(prev.routes, pipelines) }))
  }

  const migrateAndEnableAllTrustedRoutes = () => {
    setDraft((prev) => ({
      ...prev,
      eventTypes: [...new Set(prev.eventTypes.map(normalizeBareTopicToTrustedLocalWebhook))],
      routes: applyTrustedOptInToToolRoutes(prev.routes, pipelines)
    }))
  }

  const currentSnapshot = JSON.stringify({ draft, customTopic: customTopic.trim() })
  const [baselineSnapshot, setBaselineSnapshot] = useState(currentSnapshot)
  const isDirty = currentSnapshot !== baselineSnapshot

  useEffect(() => {
    onDirtyChange(isDirty)
  }, [isDirty, onDirtyChange])

  const presets = buildZtcEventPresets(firstBotId, t)

  const handleApplyPreset = async (presetDraft: ZtcRuleDraft) => {
    if (isDirty) {
      const ok = await confirmDiscard({
        title: t('ztc.events.editor.applyPresetTitle', 'Use this template?'),
        description: t(
          'ztc.events.editor.applyPresetDesc',
          'It replaces what you entered.'
        ),
        confirmLabel: t('ztc.events.editor.applyPresetConfirm', 'Use template')
      })
      if (!ok) {
        return
      }
    }
    setDraft(presetDraft)
    setCustomTopic('')
    setBaselineSnapshot(JSON.stringify({ draft: presetDraft, customTopic: '' }))
  }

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

  const ruleName = draft.name.trim() || suggestRuleName(draft, bots, { t, intlLocale })

  const handleSave = async () => {
    if (!ruleName) {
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
          'Enter what the message says.'
        )
      )
      return
    }
    const emptySearch = draft.routes.some(
      ({ when }) => when && 'op' in when && when.op === 'contains' && when.value === ''
    )
    if (emptySearch) {
      setError(t('ztc.events.editor.containsRequired', 'Enter the text to look for in the result.'))
      return
    }
    const targetCheck = validateEventRuleWakeTargets(draft.routes, bots, [], t)
    if (!targetCheck.ok) {
      setError(targetCheck.error)
      return
    }
    onSavingChange(true)
    setError(null)
    await runWithFinally(
      async () => {
        try {
          const saved = await upsertZtcEventRule(
            {
              ...(draft.id ? { id: draft.id } : {}),
              name: ruleName,
              ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
              eventTypes: draft.eventTypes,
              matchMode: draft.matchMode,
              maxDepth: draft.maxDepth,
              cooldownMs: draft.cooldownMs,
              routes: draft.routes
            },
            target
          )
          const notices = saved?.warnings?.length ? saved.warnings : targetCheck.warnings
          if (notices.length > 0) {
            toast.warning(notices.join(' '))
          }
          onDirtyChange(false)
          onSaved()
          onForceClose()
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
      {depsError ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-3 py-2 text-2xs text-foreground"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{depsError}</span>
          </span>
          <Button type="button" size="xs" variant="outline" onClick={onRetryDeps}>
            <RefreshCw className="size-3" aria-hidden />
            <span>{t('pelago.common.retry', 'Retry')}</span>
          </Button>
        </div>
      ) : null}

      {!editing ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-2xs font-medium text-muted-foreground">
            {t('ztc.events.editor.presetsLabel', 'Start from:')}
          </span>
          {presets.map((preset) => (
            <Button
              key={preset.label}
              size="xs"
              variant="outline"
              disabled={saving}
              onClick={() => void handleApplyPreset(preset.draft)}
            >
              {preset.label}
            </Button>
          ))}
        </div>
      ) : null}

      <div className="flex flex-col gap-1">
        <label className="text-xs font-medium text-foreground">
          {t('ztc.events.editor.ruleName', 'Name (optional)')}
        </label>
        <Input
          density="compact"
          disabled={saving}
          aria-label={t('ztc.events.editor.ruleName', 'Name (optional)')}
          value={draft.name}
          onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
          placeholder={ruleName}
        />
      </div>

      <ZtcEventTypesField
        eventTypes={draft.eventTypes}
        customTopic={customTopic}
        disabled={saving}
        onToggleType={toggleEventType}
        onCustomTopicChange={setCustomTopic}
        onAddCustomTopic={addCustomTopic}
      />

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <label className="text-xs font-medium text-foreground">
            {t('ztc.events.editor.doTitle', '2. What should happen?')}
          </label>
          <Button
            size="xs"
            variant="outline"
            disabled={saving}
            onClick={() =>
              setDraft((p) => ({ ...p, routes: [...p.routes, createEmptyRoute(firstBotId, t)] }))
            }
          >
            <Plus className="size-3.5" />
            <span>{t('ztc.events.editor.addRoute', 'Add another')}</span>
          </Button>
        </div>

        {draft.routes.map((route) => (
          <ZtcEventRouteEditor
            key={route.id}
            route={route}
            bots={bots}
            cards={cards}
            automations={automations}
            eventTypes={draft.eventTypes}
            pipelines={pipelines}
            pipelinesLoaded={pipelinesLoaded}
            target={effectiveTarget}
            canRemove={draft.routes.length > 1}
            onChange={(next) => updateRoute(route.id, next)}
            onMigrateBareTopics={migrateBareTopics}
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
        matchMode={draft.matchMode}
        maxDepth={draft.maxDepth}
        cooldownMs={draft.cooldownMs}
        onChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
      >
        <Input
          density="compact"
          disabled={saving}
          value={draft.description}
          onChange={(e) => setDraft((p) => ({ ...p, description: e.target.value }))}
          aria-label={t('ztc.events.editor.description', 'Description (optional)')}
          placeholder={t('ztc.events.editor.description', 'Description (optional)')}
        />
      </ZtcEventGovernanceSection>

      <ZtcEventRuleTrustAlertBar
        summary={formTrustSummary}
        onEnableAllTrusted={enableAllMissingTrustedRoutes}
        onMigrateAndEnableAll={migrateAndEnableAllTrustedRoutes}
      />

      {error ? (
        <div role="alert" className="text-xs text-destructive">
          {error}
        </div>
      ) : null}

      <DialogFooter>
        <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={onRequestClose}>
          {t('ztc.events.editor.cancel', 'Cancel')}
        </Button>
        <Button type="button" size="sm" disabled={saving} onClick={() => void handleSave()}>
          {saving ? (
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : null}
          {saving
            ? t('ztc.events.editor.saving', 'Saving…')
            : t('ztc.events.editor.save', 'Save Rule')}
        </Button>
      </DialogFooter>
    </div>
  )
}
