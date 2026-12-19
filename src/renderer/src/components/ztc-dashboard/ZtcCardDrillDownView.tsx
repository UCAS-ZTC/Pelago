// Hark-style drill-down detail view (rendered in a Sheet drawer on Dashboard or inline in Bot sidebar).
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { cn } from '@/lib/class-names'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { runWithFinally } from '@/lib/run-with-finally'
import { useAppStore } from '@/store/index'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type {
  ZtcCardAction,
  ZtcCardRecord,
  ZtcDrillDown,
  ZtcDrillDownLink
} from '../../../../shared/ztc-cards/ztc-card-types'
import { openBotAutomation } from '../bots/bot-automation-open'
import { openBotSession } from '../bots/bot-session-open'
import { BotItemMarkdown } from '../bots/items/BotItemMarkdown'
import { openBotItem } from '../bots/items/bot-item-open'
import { PelagoEvidenceSection } from '../pelago-evidence/PelagoEvidenceDrawer'
import { ZtcCardBlocks } from './ZtcCardBlocks'
import { executeZtcCardAction, type ZtcCardsRuntimeTarget } from './ztc-cards-client'

export type ActiveDrillDown = {
  card: Pick<ZtcCardRecord, 'cardId' | 'ownerBotId' | 'title' | 'evidence'>
  drillDown: ZtcDrillDown
}

export function ZtcCardActionButtons({
  card,
  actions,
  context,
  target
}: {
  card: Pick<ZtcCardRecord, 'cardId' | 'ownerBotId'>
  actions: readonly ZtcCardAction[]
  context?: Record<string, unknown>
  target?: ZtcCardsRuntimeTarget
}): React.JSX.Element | null {
  const t = useTranslate()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ text: string; isError: boolean } | null>(null)

  if (actions.length === 0) {
    return null
  }

  const runAction = async (action: ZtcCardAction) => {
    if (action.confirm && confirmId !== action.id) {
      setConfirmId(action.id)
      return
    }
    setConfirmId(null)
    setBusyId(action.id)
    setFeedback(null)
    await runWithFinally(
      async () => {
        try {
          const res = await executeZtcCardAction(
            {
              cardId: card.cardId,
              ownerBotId: card.ownerBotId,
              actionId: action.id,
              ...(context ? { context } : {})
            },
            target
          )
          setFeedback({
            text:
              res.kind === 'ask_bot'
                ? t('ztc.cards.sentToBotChat', 'Sent to bot chat.')
                : res.kind === 'run_automation'
                  ? t('ztc.cards.automationStarted', 'Automation started.')
                  : t('ztc.cards.eventDispatched', 'Event "{{type}}" dispatched.', {
                      type: res.eventType ?? 'card.action'
                    }),
            isError: false
          })
        } catch (error) {
          setFeedback({
            text:
              error instanceof Error
                ? error.message
                : t('ztc.cards.actionFailed', 'Action failed.'),
            isError: true
          })
        }
      },
      () => setBusyId(null)
    )
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {actions.map((action) => {
          const confirming = confirmId === action.id
          return (
            <Button
              key={action.id}
              size="xs"
              variant={confirming ? 'destructive' : (action.variant ?? 'secondary')}
              disabled={busyId !== null}
              onClick={() => void runAction(action)}
            >
              {confirming
                ? t('ztc.cards.confirmAction', 'Confirm: {{label}}', { label: action.label })
                : action.label}
            </Button>
          )
        })}
        {confirmId ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={busyId !== null}
            onClick={() => setConfirmId(null)}
          >
            {t('ztc.cards.cancel', 'Cancel')}
          </Button>
        ) : null}
      </div>
      {confirmId ? (
        <div className="text-2xs text-muted-foreground">
          {actions.find((a) => a.id === confirmId)?.confirm}
        </div>
      ) : null}
      {feedback ? (
        <div
          role={feedback.isError ? 'alert' : 'status'}
          className={cn(
            'text-2xs',
            feedback.isError ? 'text-destructive' : 'text-muted-foreground'
          )}
        >
          {feedback.text}
        </div>
      ) : null}
    </div>
  )
}

export function ZtcCardDrillDownView({
  active,
  mode,
  hostId = LOCAL_EXECUTION_HOST_ID,
  target,
  onBack
}: {
  active: ActiveDrillDown
  mode: 'sheet' | 'inline'
  hostId?: ExecutionHostId
  target?: ZtcCardsRuntimeTarget
  onBack?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const openAutomationsPage = useAppStore((s) => s.openAutomationsPage)
  const bots = useBots(true)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (mode !== 'inline' || !onBack) {
      return
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || isImeOwnedKeyboardEvent(event)) {
        return
      }
      const root = rootRef.current
      if (!root || hasVisibleOverlay({ ignoreContaining: root })) {
        return
      }
      const activeEl = document.activeElement
      if (activeEl && activeEl !== document.body && !root.contains(activeEl)) {
        return
      }
      event.preventDefault()
      onBack()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [mode, onBack])

  const openLink = (link: ZtcDrillDownLink) => {
    if (link.kind === 'url') {
      if (/^https?:\/\//i.test(link.target)) {
        openAppHttpLink(link.target)
      }
      return
    }
    if (link.kind === 'automation') {
      const [automationId, runId] = link.target.split(':')
      if (automationId) {
        openBotAutomation(hostId, automationId, runId ?? null)
      } else {
        openAutomationsPage()
      }
      return
    }
    if (link.kind === 'bot_item') {
      const sepIdx = link.target.indexOf(':')
      const botId = sepIdx !== -1 ? link.target.slice(0, sepIdx) : active.card.ownerBotId
      const uid = sepIdx !== -1 ? link.target.slice(sepIdx + 1) : link.target
      const bot =
        bots.find((entry) => entry.id === botId && entry.hostId === hostId) ??
        bots.find((entry) => entry.id === botId)
      if (!bot || !uid) {
        toast.error(t('ztc.cards.locateItemFailed', 'Could not locate target bot item.'))
        return
      }
      openBotItem(bot, uid)
      return
    }
    if (link.kind === 'chat') {
      const sepIdx = link.target.indexOf(':')
      const botId = sepIdx !== -1 ? link.target.slice(0, sepIdx) : active.card.ownerBotId
      const sessionId = sepIdx !== -1 ? link.target.slice(sepIdx + 1) : link.target
      const bot =
        bots.find((entry) => entry.id === botId && entry.hostId === hostId) ??
        bots.find((entry) => entry.id === botId)
      if (!bot || !sessionId) {
        toast.error(t('ztc.cards.locateChatFailed', 'Could not locate target bot chat.'))
        return
      }
      openBotSession(bot, sessionId)
    }
  }

  const { drillDown, card } = active
  const activeEvidence = drillDown.evidence ?? card.evidence ?? null

  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        className={cn(
          'flex shrink-0 items-start gap-2 border-b border-border px-4 py-3',
          mode === 'sheet' && 'pr-10'
        )}
      >
        {mode === 'inline' && onBack ? (
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={onBack}
            aria-label={t('ztc.cards.backToCards', 'Back to cards')}
          >
            <ArrowLeft className="size-3.5" />
          </Button>
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-foreground">{drillDown.title}</div>
          <div className="truncate text-xs text-muted-foreground">
            {drillDown.subtitle ?? card.title}
          </div>
        </div>
      </div>

      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-3">
        {drillDown.markdown ? <BotItemMarkdown text={drillDown.markdown} /> : null}
        {drillDown.blocks && drillDown.blocks.length > 0 ? (
          <ZtcCardBlocks blocks={drillDown.blocks} compact={mode === 'inline'} target={target} />
        ) : null}
        {activeEvidence ? (
          <PelagoEvidenceSection
            key={activeEvidence.artifactId}
            evidence={activeEvidence}
            hostId={hostId}
            target={target}
            onJumpedToEditor={mode === 'sheet' ? onBack : undefined}
          />
        ) : null}
        {drillDown.links && drillDown.links.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {drillDown.links.map((link) => (
              <Button
                key={`${link.kind}:${link.target}:${link.label}`}
                size="xs"
                variant="outline"
                onClick={() => openLink(link)}
              >
                <span>{link.label}</span>
                <ExternalLink className="size-3" />
              </Button>
            ))}
          </div>
        ) : null}
        {drillDown.actions && drillDown.actions.length > 0 ? (
          <div className="border-t border-border/70 pt-3">
            <ZtcCardActionButtons
              card={card}
              actions={drillDown.actions}
              context={{ drillDownTitle: drillDown.title }}
              target={target}
            />
          </div>
        ) : null}
      </div>
    </div>
  )
}
