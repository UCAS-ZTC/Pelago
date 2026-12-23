// Visual builder dialog for creating and editing result-driven ZTC event rules.
import { useEffect, useRef, useState } from 'react'
import { usePelagoUnsavedConfirm } from '@/components/settings/bots/ztc-shared/use-pelago-unsaved-confirm'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { ownBotHost } from '@/lib/bot-hosts'
import type { Automation } from '../../../../shared/automations/automation-definition'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import type { ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import { listAutomationsForTarget } from '../automations/hosts/automation-host-client'
import { listPelagoPipelines } from '../pelago-pipelines/pelago-pipelines-client'
import { listZtcCards } from '../ztc-dashboard/ztc-cards-client'
import { ZtcEventRuleEditorForm } from './ZtcEventRuleEditorForm'
import type { ZtcRuleDraft } from './ZtcEventRulePresets'
import type { ZtcEventsRpcTarget } from './ztc-events-client'

export function ZtcEventRuleEditorDialog({
  open,
  editing,
  initialDraft,
  target,
  bots: hostBots,
  onClose,
  onSaved
}: {
  open: boolean
  editing: ZtcEventRule | null
  initialDraft?: ZtcRuleDraft | null
  target?: ZtcEventsRpcTarget
  bots?: readonly Bot[]
  onClose: () => void
  onSaved: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const confirmDiscard = usePelagoUnsavedConfirm()
  const fallbackBots = useBots(!hostBots)
  const bots = hostBots ?? fallbackBots
  const [cards, setCards] = useState<ZtcCardRecord[]>([])
  const [automations, setAutomations] = useState<Automation[]>([])
  const [pipelines, setPipelines] = useState<PelagoPipelineDefinition[]>([])
  const [pipelinesLoaded, setPipelinesLoaded] = useState(false)
  const [depsError, setDepsError] = useState<string | null>(null)
  const [depsReloadNonce, setDepsReloadNonce] = useState(0)
  const [saving, setSaving] = useState(false)
  const dirtyRef = useRef(false)
  const confirmingRef = useRef(false)

  useEffect(() => {
    if (!open) {
      return
    }
    let live = true
    setDepsError(null)
    const effectiveTarget = target ?? ownBotHost().target
    void Promise.allSettled([
      listZtcCards({}, effectiveTarget).then((res) => res.cards),
      listAutomationsForTarget(effectiveTarget),
      listPelagoPipelines(effectiveTarget).then((res) => res.pipelines)
    ]).then(([cardsRes, autosRes, pipesRes]) => {
      if (!live) {
        return
      }
      const failures: string[] = []
      if (cardsRes.status === 'fulfilled') {
        setCards(cardsRes.value)
      } else {
        failures.push(t('ztc.events.editor.cardsLoadFailed', 'cards'))
      }
      if (autosRes.status === 'fulfilled') {
        setAutomations(autosRes.value)
      } else {
        failures.push(t('ztc.events.editor.automationsLoadFailed', 'automations'))
      }
      if (pipesRes.status === 'fulfilled') {
        setPipelines(pipesRes.value)
        setPipelinesLoaded(true)
      } else {
        setPipelines([])
        setPipelinesLoaded(false)
        failures.push(t('ztc.events.editor.pipelinesLoadFailed', 'SOP pipelines'))
      }
      if (failures.length > 0) {
        setDepsError(
          t(
            'ztc.events.editor.depsLoadFailed',
            'Failed to load {{items}} for route target selectors.',
            { items: failures.join(' & ') }
          )
        )
      }
    })
    return () => {
      live = false
    }
  }, [depsReloadNonce, open, t, target])

  const requestClose = async () => {
    if (saving || confirmingRef.current) {
      return
    }
    if (!dirtyRef.current) {
      onClose()
      return
    }
    confirmingRef.current = true
    try {
      const ok = await confirmDiscard({
        title: t('ztc.events.editor.discardTitle', 'Discard unsaved event rule?'),
        description: t(
          'ztc.events.editor.discardDesc',
          'Your unsaved triggers and conditional routes will be lost.'
        )
      })
      if (ok) {
        dirtyRef.current = false
        onClose()
      }
    } finally {
      confirmingRef.current = false
    }
  }

  const guardCloseEvent = (event: { preventDefault: () => void }) => {
    if (saving || dirtyRef.current) {
      event.preventDefault()
      void requestClose()
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && void requestClose()}>
      <DialogContent
        size="form"
        showCloseButton
        scrollable
        busy={saving}
        onEscapeKeyDown={guardCloseEvent}
        onPointerDownOutside={guardCloseEvent}
        aria-describedby={undefined}
        className="@container sm:max-w-[min(56rem,92vw)]"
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
            key={
              editing
                ? `${editing.id}:${editing.updatedAt}`
                : initialDraft
                  ? `preset:${initialDraft.name}`
                  : 'new'
            }
            editing={editing}
            initialDraft={initialDraft}
            bots={bots}
            cards={cards}
            automations={automations}
            pipelines={pipelines}
            pipelinesLoaded={pipelinesLoaded}
            depsError={depsError}
            onRetryDeps={() => setDepsReloadNonce((n) => n + 1)}
            target={target}
            saving={saving}
            onSavingChange={setSaving}
            onDirtyChange={(dirty) => {
              dirtyRef.current = dirty
            }}
            onRequestClose={() => void requestClose()}
            onForceClose={() => {
              dirtyRef.current = false
              onClose()
            }}
            onSaved={onSaved}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
