// Inline-editable L0 Founder pill for the Org Chart pyramid (custom -> account username -> preset default).
import { useEffect, useRef, useState } from 'react'
import { Check, Crown, Loader2, Pencil, RotateCcw, X } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { ImeInput } from '@/lib/text-input/ime/ime-text-field'
import { sanitizeFounderLabel } from '../../../../shared/ztc-bots/pelago-founder-label'
import {
  PELAGO_OWNER_LABEL_MAX_LENGTH,
  type PelagoOrgTerminology
} from '../../../../shared/ztc-bots/pelago-org-terminology'
import { savePelagoGovernanceSettings, type PelagoOrgRpcTarget } from './pelago-org-client'
import { publishPelagoOrgTerminology } from './pelago-org-display'
import { usePelagoFounderLabel } from './use-pelago-founder-label'

export function PelagoOrgFounderPill({
  hostId,
  target,
  rawTerminology,
  onChanged
}: {
  hostId: string
  target: PelagoOrgRpcTarget
  rawTerminology?: PelagoOrgTerminology | null
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const founder = usePelagoFounderLabel(hostId, rawTerminology)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [prevHostId, setPrevHostId] = useState(hostId)
  if (prevHostId !== hostId) {
    setPrevHostId(hostId)
    setEditing(false)
    setDraft('')
  }
  const savingRef = useRef(false)
  const mountedRef = useRef(true)
  const hostIdRef = useRef(hostId)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    hostIdRef.current = hostId
  }, [hostId])

  const startEdit = () => {
    setDraft(founder.isCustom ? founder.label : (founder.accountName ?? ''))
    setEditing(true)
    requestAnimationFrame(() => inputRef.current?.select())
  }

  const persistOwnerLabel = async (nextOwnerLabel: string | null) => {
    if (savingRef.current) {
      return
    }
    const callHostId = hostId
    savingRef.current = true
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          // Send only ownerLabel so server mergeZtcSharedDefaultsPatch preserves concurrent edits to other labels.
          const res = await savePelagoGovernanceSettings(
            { orgTerminology: { ownerLabel: nextOwnerLabel } },
            target
          )
          if (!mountedRef.current || hostIdRef.current !== callHostId) {
            return
          }
          if (res && typeof res === 'object' && 'pendingApproval' in res && res.pendingApproval) {
            toast.info(
              t('pelago.founder.pendingApproval', 'Name change submitted for governance approval.')
            )
            setEditing(false)
            await onChanged()
            return
          }
          if (founder.rawTerminology) {
            publishPelagoOrgTerminology(callHostId, {
              ...founder.rawTerminology,
              ownerLabel: nextOwnerLabel ?? undefined
            })
          }
          setEditing(false)
          toast.success(
            nextOwnerLabel === null
              ? t('pelago.founder.resetDone', 'Reset to automatic founder name.')
              : t('pelago.founder.savedDone', 'Updated founder name across org and bot prompts.')
          )
          await onChanged()
        } catch (err: unknown) {
          if (mountedRef.current && hostIdRef.current === callHostId) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('pelago.founder.saveFailed', 'Failed to update founder name.')
            )
          }
        }
      },
      () => {
        savingRef.current = false
        if (mountedRef.current) {
          setSaving(false)
        }
      }
    )
  }

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    void persistOwnerLabel(sanitizeFounderLabel(draft))
  }

  const handleFormKeyDown = (event: React.KeyboardEvent) => {
    if (isImeOwnedKeyboardEvent(event)) {
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (!savingRef.current) {
        setEditing(false)
      }
    }
  }

  if (editing) {
    const autoFallback = founder.accountName ?? founder.defaultLabel
    return (
      <form
        data-pelago-founder-editor=""
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={handleFormKeyDown}
        onSubmit={handleSubmit}
        className="pelago-hero-card flex items-center gap-1.5 rounded-full border border-primary/55 bg-card px-3.5 py-2 shadow-sm ring-4 ring-primary/10"
      >
        <span
          className="flex size-6 shrink-0 items-center justify-center rounded-full bg-ztc-chart-3/15 text-ztc-chart-3"
          aria-hidden
        >
          <Crown className="size-3.5" />
        </span>
        <ImeInput
          ref={inputRef}
          type="text"
          maxLength={PELAGO_OWNER_LABEL_MAX_LENGTH}
          value={draft}
          disabled={saving}
          autoFocus
          aria-label={t('pelago.founder.inputAria', 'Founder display name')}
          placeholder={autoFallback}
          onChange={(event) => setDraft(event.target.value)}
          className="w-36 bg-transparent text-xs font-medium text-foreground outline-none placeholder:text-muted-foreground"
        />
        <Button
          type="submit"
          size="icon-xs"
          variant="ghost"
          disabled={saving}
          aria-label={t('pelago.founder.saveAria', 'Save founder name')}
        >
          {saving ? (
            <Loader2 className="size-3 animate-spin" aria-hidden />
          ) : (
            <Check className="size-3" aria-hidden />
          )}
        </Button>
        {founder.isCustom ? (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={saving}
            title={t('pelago.founder.resetAutoTitle', 'Reset to auto ({{name}})', {
              name: autoFallback
            })}
            aria-label={t('pelago.founder.resetAutoAria', 'Reset founder name to automatic')}
            onClick={() => void persistOwnerLabel(null)}
          >
            <RotateCcw className="size-3" aria-hidden />
          </Button>
        ) : null}
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={saving}
          aria-label={t('pelago.common.cancel', 'Cancel')}
          onClick={() => setEditing(false)}
        >
          <X className="size-3" aria-hidden />
        </Button>
      </form>
    )
  }

  const tooltip =
    founder.source === 'custom'
      ? t('pelago.founder.tipCustom', 'Custom name · Click to edit or reset to automatic')
      : founder.source === 'account'
        ? t('pelago.founder.tipAccount', 'From signed-in account · Click to customize')
        : t('pelago.founder.tipDefault', 'Default title · Click to customize')

  return (
    <button
      type="button"
      data-pelago-founder-pill=""
      title={tooltip}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={startEdit}
      className="pelago-hero-card group flex cursor-pointer items-center gap-2.5 rounded-full border border-primary/35 bg-card px-5 py-2.5 shadow-sm ring-4 ring-primary/10 transition-all hover:border-primary/60 hover:bg-accent/35 hover:ring-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
    >
      <span
        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-ztc-chart-3/15 text-ztc-chart-3"
        aria-hidden
      >
        <Crown className="size-3.5" />
      </span>
      <span className="max-w-52 truncate text-sm font-semibold tracking-tight text-foreground">
        {founder.label}
      </span>
      <Badge variant="outline">{t('ztc.org.founderIsYou', 'You')}</Badge>
      <Pencil
        className="size-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
        aria-hidden
      />
    </button>
  )
}
