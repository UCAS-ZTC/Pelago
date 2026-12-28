// Modal for choosing a built-in company terminology preset (Pragmatic/Corporate/Alibaba/Advisory) or custom labels.
import { useRef, useState } from 'react'
import { Building2, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  getPresetOrgTerminology,
  resolvePelagoOrgTerminology,
  type PelagoOrgTerminology,
  type PelagoOrgTerminologyFields,
  type PelagoOrgTerminologyPreset
} from '../../../../shared/ztc-bots/pelago-org-terminology'
import { savePelagoGovernanceSettings, type PelagoOrgRpcTarget } from './pelago-org-client'
import { publishPelagoOrgTerminology } from './pelago-org-display'

type BuiltinPreset = Exclude<PelagoOrgTerminologyPreset, 'custom'>

const PRESET_CARDS: readonly {
  id: BuiltinPreset
  titleKey: string
  titleFallback: string
}[] = [
  { id: 'pragmatic', titleKey: 'ztc.org.terms.presetPragmatic', titleFallback: 'Pragmatic Tech' },
  { id: 'corporate', titleKey: 'ztc.org.terms.presetCorporate', titleFallback: 'Modern Corporate' },
  { id: 'alibaba', titleKey: 'ztc.org.terms.presetAlibaba', titleFallback: 'Alibaba Classic' },
  { id: 'advisory', titleKey: 'ztc.org.terms.presetAdvisory', titleFallback: 'Advisory Council' }
]

export function PelagoOrgTerminologyDialog({
  open,
  hostId,
  target,
  initial,
  onClose,
  onSaved
}: {
  open: boolean
  hostId: string
  target: PelagoOrgRpcTarget
  initial?: PelagoOrgTerminology | null
  onClose: () => void
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent size="form" scrollable busy={saving}>
        {open ? (
          <TerminologyForm
            key={`${hostId}:${JSON.stringify(initial ?? {})}`}
            hostId={hostId}
            target={target}
            initial={initial}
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

function TerminologyForm({
  hostId,
  target,
  initial,
  saving,
  onSavingChange,
  onClose,
  onSaved
}: {
  hostId: string
  target: PelagoOrgRpcTarget
  initial?: PelagoOrgTerminology | null
  saving: boolean
  onSavingChange: (busy: boolean) => void
  onClose: () => void
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const { i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const resolved = resolvePelagoOrgTerminology(initial, locale)
  const radioRefs = useRef<(HTMLButtonElement | null)[]>([])

  const [ownerDirty, setOwnerDirty] = useState(Boolean(initial?.ownerLabel?.trim()))
  const [preset, setPreset] = useState<PelagoOrgTerminologyPreset>(resolved.preset)
  const [fields, setFields] = useState<PelagoOrgTerminologyFields>({
    companyName: resolved.companyName,
    ownerLabel: resolved.ownerLabel,
    chiefLabel: resolved.chiefLabel,
    chiefShortLabel: resolved.chiefShortLabel,
    leadLabel: resolved.leadLabel,
    memberLabel: resolved.memberLabel,
    departmentLabel: resolved.departmentLabel,
    squadLabel: resolved.squadLabel
  })

  const pickPreset = (next: BuiltinPreset) => {
    const table = getPresetOrgTerminology(next, locale)
    setPreset(next)
    setOwnerDirty(false)
    setFields((prev) => ({ ...table, companyName: prev.companyName }))
  }

  const handleRadioKeyDown = (event: React.KeyboardEvent, idx: number) => {
    let nextIdx: number | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIdx = (idx + 1) % PRESET_CARDS.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIdx = (idx - 1 + PRESET_CARDS.length) % PRESET_CARDS.length
    }
    if (nextIdx !== null) {
      event.preventDefault()
      pickPreset(PRESET_CARDS[nextIdx].id)
      radioRefs.current[nextIdx]?.focus()
    }
  }

  const updateField = (key: keyof PelagoOrgTerminologyFields, value: string) => {
    setFields((prev) => ({ ...prev, [key]: value }))
    if (key === 'ownerLabel') {
      setOwnerDirty(true)
    }
    if (key !== 'companyName') {
      setPreset('custom')
    }
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (saving) {
      return
    }
    onSavingChange(true)
    await runWithFinally(
      async () => {
        try {
          const base = preset === 'custom' ? null : getPresetOrgTerminology(preset, locale)
          const diffOrNull = (key: keyof PelagoOrgTerminologyFields): string | null => {
            const val = fields[key].trim()
            if (!val) {
              return null
            }
            return base && val === base[key] ? null : val
          }
          // Preserve auto account-username fallback when user edited other roles without touching ownerLabel.
          const nextOwnerLabel = ownerDirty ? diffOrNull('ownerLabel') : null
          const payload = {
            preset,
            companyName: fields.companyName.trim() || null,
            ownerLabel: nextOwnerLabel,
            chiefLabel: diffOrNull('chiefLabel'),
            chiefShortLabel: diffOrNull('chiefShortLabel'),
            leadLabel: diffOrNull('leadLabel'),
            memberLabel: diffOrNull('memberLabel'),
            departmentLabel: diffOrNull('departmentLabel'),
            squadLabel: diffOrNull('squadLabel')
          }
          await savePelagoGovernanceSettings({ orgTerminology: payload }, target)
          publishPelagoOrgTerminology(hostId, {
            preset,
            ...(payload.companyName ? { companyName: payload.companyName } : {}),
            ...(payload.ownerLabel ? { ownerLabel: payload.ownerLabel } : {}),
            ...(payload.chiefLabel ? { chiefLabel: payload.chiefLabel } : {}),
            ...(payload.chiefShortLabel ? { chiefShortLabel: payload.chiefShortLabel } : {}),
            ...(payload.leadLabel ? { leadLabel: payload.leadLabel } : {}),
            ...(payload.memberLabel ? { memberLabel: payload.memberLabel } : {}),
            ...(payload.departmentLabel ? { departmentLabel: payload.departmentLabel } : {}),
            ...(payload.squadLabel ? { squadLabel: payload.squadLabel } : {})
          })
          await onSaved()
          toast.success(t('ztc.org.terms.saved', 'Organization terminology updated.'))
          onClose()
        } catch (err) {
          toast.error(err instanceof Error ? err.message : t('ztc.org.saveFailed', 'Could not save the settings.'))
        }
      },
      () => onSavingChange(false)
    )
  }

  const fieldSpecs: {
    key: keyof PelagoOrgTerminologyFields
    label: string
    max: number
  }[] = [
    {
      key: 'ownerLabel',
      label: t('ztc.org.terms.ownerLabel', 'Top Decision-Maker (You)'),
      max: 40
    },
    {
      key: 'chiefLabel',
      label: t('ztc.org.terms.chiefLabel', 'Executive Coordinator (Role)'),
      max: 24
    },
    {
      key: 'chiefShortLabel',
      label: t('ztc.org.terms.chiefShortLabel', 'Sidebar Short Label'),
      max: 12
    },
    {
      key: 'leadLabel',
      label: t('ztc.org.terms.leadLabel', 'Department Lead Label'),
      max: 24
    },
    {
      key: 'memberLabel',
      label: t('ztc.org.terms.memberLabel', 'Member / IC Label'),
      max: 24
    },
    {
      key: 'departmentLabel',
      label: t('ztc.org.terms.departmentLabel', 'Department Term'),
      max: 24
    },
    {
      key: 'squadLabel',
      label: t('ztc.org.terms.squadLabel', 'Squad / Channel Term'),
      max: 24
    }
  ]

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3">
      <DialogHeader>
        <DialogTitle>
          <span className="flex items-center gap-1.5">
            <Building2 className="size-4 text-primary" />
            <span>{t('ztc.org.terms.title', 'Company Name & Role Terminology')}</span>
          </span>
        </DialogTitle>
        <DialogDescription>
          {t(
            'ztc.org.terms.desc',
            'Pick an organization style preset or rename any role/unit freely. Updates the UI immediately and syncs into Bot sessions on their next turn or new session.'
          )}
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-1">
        <Label htmlFor="pelago-company-name">
          {t('ztc.org.terms.companyName', 'Company / Studio Name (optional)')}
        </Label>
        <Input
          id="pelago-company-name"
          density="compact"
          maxLength={48}
          value={fields.companyName}
          onChange={(e) => updateField('companyName', e.target.value)}
          placeholder={t('ztc.org.terms.companyPlaceholder', 'e.g. Pelago Studio')}
        />
      </div>

      <div
        className="grid grid-cols-2 gap-1.5"
        role="radiogroup"
        aria-label={t('ztc.org.terms.presetsAria', 'Terminology presets')}
      >
        {PRESET_CARDS.map((card, idx) => {
          const active = preset === card.id
          const tabIdx = active || (preset === 'custom' && idx === 0) ? 0 : -1
          const sample = getPresetOrgTerminology(card.id, locale)
          const previewLine = `${sample.ownerLabel} → ${sample.chiefLabel} → ${sample.leadLabel} → ${sample.memberLabel}`
          return (
            <button
              key={card.id}
              ref={(el) => {
                radioRefs.current[idx] = el
              }}
              type="button"
              role="radio"
              tabIndex={tabIdx}
              aria-checked={active}
              onClick={() => pickPreset(card.id)}
              onKeyDown={(e) => handleRadioKeyDown(e, idx)}
              className={cn(
                'flex flex-col gap-0.5 rounded-md border px-2.5 py-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                active
                  ? 'border-primary bg-primary/8 text-foreground'
                  : 'border-border bg-card text-foreground/85 hover:bg-accent'
              )}
            >
              <span className="text-xs font-semibold">{t(card.titleKey, card.titleFallback)}</span>
              <span className="line-clamp-2 text-3xs text-muted-foreground">{previewLine}</span>
            </button>
          )
        })}
      </div>

      <div className="@container">
        <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2">
          {fieldSpecs.map((spec) => (
            <div key={spec.key} className="flex flex-col gap-1">
              <Label htmlFor={`pelago-term-${spec.key}`}>{spec.label}</Label>
              <Input
                id={`pelago-term-${spec.key}`}
                density="compact"
                maxLength={spec.max}
                value={fields[spec.key]}
                onChange={(e) => updateField(spec.key, e.target.value)}
              />
            </div>
          ))}
        </div>
      </div>

      <DialogFooter>
        <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>
          {t('ztc.cards.cancel', 'Cancel')}
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : null}
          <span>{t('ztc.org.edit.save', 'Save')}</span>
        </Button>
      </DialogFooter>
    </form>
  )
}
