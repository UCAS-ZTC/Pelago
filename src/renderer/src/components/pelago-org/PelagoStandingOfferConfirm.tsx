// Quiet secondary button and inline 2-step confirmation for "Don't ask about this again" on approval sheets.
import { useEffect, useId, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'

export function usePelagoStandingOfferConfirm(proposalId: string): {
  open: boolean
  confirmId: string
  triggerRef: React.RefObject<HTMLButtonElement | null>
  toggle: () => void
  cancel: () => void
} {
  const [open, setOpen] = useState(false)
  const confirmId = useId()
  const triggerRef = useRef<HTMLButtonElement | null>(null)

  // Reset confirmation when the row switches to another proposal.
  useEffect(() => {
    setOpen(false)
  }, [proposalId])

  const cancel = () => {
    setOpen(false)
    triggerRef.current?.focus()
  }

  return {
    open,
    confirmId,
    triggerRef,
    toggle: () => setOpen((prev) => !prev),
    cancel
  }
}

export function PelagoStandingOfferButton({
  open,
  busy,
  controlsId,
  buttonRef,
  onToggle
}: {
  open: boolean
  busy: boolean
  controlsId: string
  buttonRef?: React.Ref<HTMLButtonElement>
  onToggle: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Button
      ref={buttonRef}
      type="button"
      size="xs"
      variant={open ? 'secondary' : 'ghost'}
      className="h-auto min-h-6 max-w-full whitespace-normal text-left"
      disabled={busy}
      aria-expanded={open}
      aria-controls={controlsId}
      onClick={onToggle}
    >
      {t('pelago.standing.trigger', "Don't ask about this again")}
    </Button>
  )
}

export function PelagoStandingOfferConfirmBox({
  id,
  message,
  busy,
  onConfirm,
  onCancel
}: {
  id: string
  message: string
  busy: boolean
  onConfirm: () => void
  onCancel: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      id={id}
      role="region"
      aria-label={t('pelago.standing.confirmRegion', 'Confirm allowing this without asking')}
      data-pelago-standing-confirm=""
      data-inline-escape-scope=""
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !busy) {
          event.preventDefault()
          event.stopPropagation()
          onCancel()
        }
      }}
      className="flex w-full min-w-0 flex-col gap-2 rounded-md border border-border bg-card/85 p-2.5 text-xs text-foreground"
    >
      <p className="min-w-0 break-words leading-relaxed text-foreground">{message}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button type="button" size="xs" autoFocus disabled={busy} onClick={onConfirm}>
          {busy ? (
            <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : null}
          <span>{t('pelago.standing.confirmYes', "Yes, don't ask again")}</span>
        </Button>
        <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={onCancel}>
          {t('pelago.standing.confirmNo', 'Keep asking')}
        </Button>
      </div>
    </div>
  )
}
