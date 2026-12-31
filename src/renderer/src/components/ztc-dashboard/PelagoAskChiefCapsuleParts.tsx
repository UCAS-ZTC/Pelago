// Subparts for PelagoAskChiefCapsule: draggable avatar button, circular send button, and paused/no-chief bars.
import { ArrowUp, Crown, Loader2, Play, Plus } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'

export function CapsuleAvatarButton({
  chiefBot,
  ariaLabel,
  onKeyDown,
  onClick
}: {
  chiefBot: Bot | null
  ariaLabel: string
  onKeyDown?: React.KeyboardEventHandler<HTMLElement>
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      data-pelago-chief-capsule-avatar=""
      aria-label={ariaLabel}
      title={ariaLabel}
      onKeyDown={onKeyDown}
      onClick={onClick}
    >
      {chiefBot ? (
        <BotAvatar bot={chiefBot} className="size-full rounded-full" />
      ) : (
        <span className="flex size-full items-center justify-center rounded-full bg-primary/12 text-primary">
          <Crown className="size-4" aria-hidden />
        </span>
      )}
    </button>
  )
}

export function CapsuleSendButton({
  submitting,
  disabled,
  disabledReason
}: {
  submitting: boolean
  disabled: boolean
  disabledReason?: string
}): React.JSX.Element {
  const t = useTranslate()
  const sendAria = t('pelago.home.askChief.sendBtnAria', 'Send')
  const button = (
    <button
      type="submit"
      data-pelago-chief-capsule-send=""
      data-capsule-no-drag=""
      disabled={disabled}
      aria-label={sendAria}
      title={!submitting ? (disabledReason ?? sendAria) : undefined}
      onMouseDown={(event) => event.preventDefault()}
    >
      {submitting ? (
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
      ) : (
        <ArrowUp className="size-4" aria-hidden />
      )}
    </button>
  )
  if (!submitting && disabledReason) {
    return (
      <TooltipProvider delayDuration={150}>
        <Tooltip>
          <TooltipTrigger asChild>
            <span data-capsule-no-drag="" className="inline-flex shrink-0" title={disabledReason}>
              {button}
            </span>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={6}>
            {disabledReason}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    )
  }
  return button
}

export function CapsulePausedBar({
  capsuleAria,
  chiefName,
  dragging,
  offline,
  resuming,
  offlineResumeReason,
  avatarControl,
  onPointerDown,
  onDoubleClick,
  onResume
}: {
  capsuleAria: string
  chiefName: string
  dragging: boolean
  offline: boolean
  resuming: boolean
  offlineResumeReason: string
  avatarControl: React.ReactNode
  onPointerDown: React.PointerEventHandler<HTMLElement>
  onDoubleClick: React.MouseEventHandler<HTMLElement>
  onResume: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const resumeButton = (
    <Button
      type="button"
      size="pill"
      disabled={resuming || offline}
      data-capsule-no-drag=""
      onClick={onResume}
    >
      {resuming ? (
        <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
      ) : (
        <Play className="size-3" aria-hidden />
      )}
      <span>{t('pelago.home.askChief.resumeBtn', 'Resume')}</span>
    </Button>
  )
  return (
    <div
      role="group"
      aria-label={capsuleAria}
      data-pelago-chief-capsule=""
      data-mode="paused"
      data-dragging={dragging ? 'true' : 'false'}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
    >
      {avatarControl}
      <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
        {t('pelago.home.askChief.pausedCapsule', '{{name}} is paused', { name: chiefName })}
      </span>
      {offline ? (
        <TooltipProvider delayDuration={150}>
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                data-capsule-no-drag=""
                className="inline-flex shrink-0"
                title={offlineResumeReason}
              >
                {resumeButton}
              </span>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={6}>
              {offlineResumeReason}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ) : (
        resumeButton
      )}
    </div>
  )
}

export function CapsuleNoChiefBar({
  capsuleAria,
  chiefLabel,
  dragging,
  avatarControl,
  onPointerDown,
  onDoubleClick,
  onAddChief
}: {
  capsuleAria: string
  chiefLabel: string
  dragging: boolean
  avatarControl: React.ReactNode
  onPointerDown: React.PointerEventHandler<HTMLElement>
  onDoubleClick: React.MouseEventHandler<HTMLElement>
  onAddChief: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      role="group"
      aria-label={capsuleAria}
      data-pelago-chief-capsule=""
      data-mode="no-chief"
      data-dragging={dragging ? 'true' : 'false'}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
    >
      {avatarControl}
      <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
        {t('pelago.home.askChief.noChiefCapsule', 'No {{label}} yet', { label: chiefLabel })}
      </span>
      <Button type="button" size="pill" data-capsule-no-drag="" onClick={onAddChief}>
        <Plus className="size-3" aria-hidden />
        <span>{t('pelago.home.askChief.addChiefBtn', 'Add')}</span>
      </Button>
    </div>
  )
}
