// Single interactive row in the Pelago model catalog classification table.
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { RotateCcw, Tags, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { tuiAgentDisplayName } from '../../../../../../shared/agent-launch/catalog/tui-agent-display-names'
import { PELAGO_ROUTE_GROUP_PROVIDER_ID } from '../../../../../../shared/model-fabric/model-fabric-routing-schemas'
import {
  PELAGO_MAX_MODEL_NOTE_LENGTH,
  PELAGO_MODEL_SPECIALTIES,
  PELAGO_MODEL_TIERS,
  type PelagoBillingKind,
  type PelagoModelCatalogEntry,
  type PelagoModelPricing,
  type PelagoModelSpecialty,
  type PelagoModelTier
} from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'
import {
  pelagoHealthDotClass,
  pelagoHealthLabel,
  pelagoSpecialtyLabel,
  pelagoTierActiveClass,
  pelagoTierLabel
} from './pelago-model-registry-labels'
import { PelagoModelBillingPopover } from './PelagoModelBillingPopover'

export type ModelRowPatch = {
  tier?: PelagoModelTier
  specialties?: PelagoModelSpecialty[]
  billingKind?: PelagoBillingKind
  quotaWeight?: number
  pricingOverride?: PelagoModelPricing | null
  note?: string | null
}

function PelagoModelCatalogRowBase({
  entry,
  busy,
  offline,
  onPatch,
  onReset
}: {
  entry: PelagoModelCatalogEntry
  busy: boolean
  offline?: boolean
  onPatch: (entry: PelagoModelCatalogEntry, patch: ModelRowPatch) => void
  onReset: (pattern: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const radioRefs = useRef<(HTMLButtonElement | null)[]>([])
  const [noteDraft, setNoteDraft] = useState(entry.note ?? '')
  const [specOpen, setSpecOpen] = useState(false)

  const readOnly = busy || Boolean(offline)
  const agentLabel = tuiAgentDisplayName(entry.agent) ?? entry.agent
  const healthText = pelagoHealthLabel(t, entry.health)

  useEffect(() => {
    setNoteDraft(entry.note ?? '')
  }, [entry.note])

  const handleBillingSave = useCallback(
    (patch: ModelRowPatch) => {
      onPatch(entry, patch)
    },
    [entry, onPatch]
  )

  const commitNote = (): void => {
    if (readOnly) {
      return
    }
    const trimmed = noteDraft.trim()
    const current = (entry.note ?? '').trim()
    if (trimmed === current) {
      return
    }
    onPatch(entry, { note: trimmed ? trimmed : null })
  }

  const toggleSpecialty = (spec: PelagoModelSpecialty): void => {
    if (readOnly) {
      return
    }
    const has = entry.specialties.includes(spec)
    const next = has
      ? entry.specialties.filter((item) => item !== spec)
      : [...entry.specialties, spec]
    onPatch(entry, { specialties: next })
  }

  const handleTierKeyDown = (event: React.KeyboardEvent, idx: number): void => {
    let nextIdx: number | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIdx = (idx + 1) % PELAGO_MODEL_TIERS.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIdx = (idx - 1 + PELAGO_MODEL_TIERS.length) % PELAGO_MODEL_TIERS.length
    } else if (event.key === 'Home') {
      nextIdx = 0
    } else if (event.key === 'End') {
      nextIdx = PELAGO_MODEL_TIERS.length - 1
    }
    if (nextIdx === null) {
      return
    }
    event.preventDefault()
    // Move DOM focus to the target radio button immediately and keep focus alive via `aria-disabled`.
    radioRefs.current[nextIdx]?.focus()
    if (!readOnly && PELAGO_MODEL_TIERS[nextIdx] !== entry.tier) {
      onPatch(entry, { tier: PELAGO_MODEL_TIERS[nextIdx] })
    }
  }

  return (
    <tr className="align-top hover:bg-muted/25">
      <td className="border-b border-border/60 py-2 pr-2 pl-2.5">
        <div className="flex min-w-0 items-start gap-2">
          <span
            role="img"
            aria-label={healthText}
            title={healthText}
            className={cn(
              'mt-1.5 size-2 shrink-0 rounded-full',
              pelagoHealthDotClass(entry.health)
            )}
          />
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1">
              <span
                className="max-w-[16rem] truncate text-xs font-medium text-foreground xl:max-w-[24rem]"
                title={entry.key}
              >
                {entry.displayName}
              </span>
              {entry.providerId ? (
                <Badge variant="outline">
                  <span className="max-w-[10rem] truncate font-mono text-3xs">
                    {entry.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID
                      ? t('pelago.modelFabric.groupBadge', 'Model group')
                      : entry.providerId}
                  </span>
                </Badge>
              ) : null}
              {entry.source === 'user' ? (
                <Badge variant="secondary">
                  <span className="text-3xs">{t('ztc.modelRegistry.badge.custom', 'Custom')}</span>
                </Badge>
              ) : entry.source === 'pattern' ? (
                <Badge variant="outline">
                  <span className="text-3xs" title={entry.matchedPattern}>
                    {t('ztc.modelRegistry.badge.glob', 'Glob')}
                  </span>
                </Badge>
              ) : null}
              {entry.isNewDiscovery ? (
                <Badge variant="outline">
                  <span className="text-3xs text-[var(--status-warning-text)]">
                    {t('ztc.modelRegistry.badge.new', 'New')}
                  </span>
                </Badge>
              ) : null}
              {entry.botToolsOff ? (
                <Badge variant="outline">
                  <span className="text-3xs text-muted-foreground">
                    {entry.agent === 'pelago-direct'
                      ? t('ztc.modelRegistry.badge.chatOnly', 'Chat only')
                      : t('ztc.modelRegistry.badge.noMcp', 'No MCP')}
                  </span>
                </Badge>
              ) : null}
            </div>
            <div
              className="max-w-[16rem] truncate font-mono text-3xs text-muted-foreground xl:max-w-[24rem]"
              title={`${agentLabel} · ${entry.modelId}`}
            >
              {agentLabel} · {entry.modelId}
            </div>
          </div>
        </div>
      </td>

      <td className="border-b border-border/60 px-2 py-2">
        <div
          role="radiogroup"
          aria-label={t('ztc.modelRegistry.tierAria', 'Tier for {{model}}', {
            model: entry.displayName
          })}
          className="inline-flex rounded-md border border-border bg-background p-0.5"
        >
          {PELAGO_MODEL_TIERS.map((tier, idx) => {
            const active = entry.tier === tier
            return (
              <button
                key={tier}
                ref={(node) => {
                  radioRefs.current[idx] = node
                }}
                type="button"
                role="radio"
                aria-checked={active}
                aria-disabled={readOnly || undefined}
                tabIndex={active ? 0 : -1}
                onKeyDown={(event) => handleTierKeyDown(event, idx)}
                onClick={() => {
                  if (!readOnly && !active) {
                    onPatch(entry, { tier })
                  }
                }}
                className={cn(
                  'rounded-sm border border-transparent px-1.5 py-0.5 text-3xs whitespace-nowrap transition-colors',
                  active
                    ? pelagoTierActiveClass(tier)
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                  readOnly ? 'cursor-not-allowed opacity-65' : ''
                )}
              >
                {pelagoTierLabel(t, tier)}
              </button>
            )
          })}
        </div>
      </td>

      <td className="border-b border-border/60 px-2 py-2">
        <Popover open={specOpen} onOpenChange={setSpecOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={Boolean(offline)}
              aria-label={t('ztc.modelRegistry.specialty.aria', 'Specialties for {{model}}', {
                model: entry.displayName
              })}
              className="max-w-[16rem] justify-start text-left xl:max-w-[24rem]"
            >
              <Tags className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              {entry.specialties.length === 0 ? (
                <span className="text-3xs text-muted-foreground">
                  {t('ztc.modelRegistry.specialty.none', 'None')}
                </span>
              ) : (
                <span className="truncate text-3xs">
                  {entry.specialties.map((s) => pelagoSpecialtyLabel(t, s)).join(' · ')}
                </span>
              )}
            </Button>
          </PopoverTrigger>
          {specOpen ? (
            <PopoverContent
              align="start"
              collisionPadding={8}
              className="w-56 max-w-[calc(100vw-1rem)]"
            >
              <div className="space-y-2 p-3">
                <p className="text-2xs font-medium text-foreground">
                  {t('ztc.modelRegistry.specialty.pickTitle', 'Specialty tags')}
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {PELAGO_MODEL_SPECIALTIES.map((spec) => {
                    const checked = entry.specialties.includes(spec)
                    return (
                      <label
                        key={spec}
                        className="flex cursor-pointer items-center gap-1.5 text-2xs text-foreground"
                      >
                        <Checkbox
                          checked={checked}
                          aria-disabled={readOnly || undefined}
                          onCheckedChange={() => toggleSpecialty(spec)}
                        />
                        <span className="truncate">{pelagoSpecialtyLabel(t, spec)}</span>
                      </label>
                    )
                  })}
                </div>
              </div>
            </PopoverContent>
          ) : null}
        </Popover>
      </td>

      <td className="border-b border-border/60 px-2 py-2">
        <PelagoModelBillingPopover
          entry={entry}
          readOnly={readOnly}
          offline={offline}
          onSave={handleBillingSave}
        />
      </td>

      <td className="border-b border-border/60 px-2 py-2">
        <Input
          value={noteDraft}
          maxLength={PELAGO_MAX_MODEL_NOTE_LENGTH}
          disabled={readOnly}
          placeholder={t('ztc.modelRegistry.notePlaceholder', 'Hint shown to bots…')}
          aria-label={t('ztc.modelRegistry.noteAria', 'Routing note for {{model}}', {
            model: entry.displayName
          })}
          className="h-7 min-w-36"
          onChange={(event) => setNoteDraft(event.target.value)}
          onBlur={commitNote}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.currentTarget.blur()
            }
          }}
        />
      </td>

      <td className="border-b border-border/60 py-2 pr-2.5 pl-1 text-right">
        {entry.source === 'user' || entry.isCustomOnly ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={readOnly}
            title={
              entry.isCustomOnly
                ? t('ztc.modelRegistry.deleteCustom', 'Delete custom model')
                : t('ztc.modelRegistry.resetRow', 'Reset to default')
            }
            aria-label={
              entry.isCustomOnly
                ? `${t('ztc.modelRegistry.deleteCustom', 'Delete custom model')}: ${entry.displayName}`
                : `${t('ztc.modelRegistry.resetRow', 'Reset to default')}: ${entry.displayName}`
            }
            onClick={() => onReset(entry.key)}
          >
            {entry.isCustomOnly ? (
              <Trash2 className="size-3 text-destructive" aria-hidden="true" />
            ) : (
              <RotateCcw className="size-3 text-muted-foreground" aria-hidden="true" />
            )}
          </Button>
        ) : null}
      </td>
    </tr>
  )
}

export const PelagoModelCatalogRow = React.memo(PelagoModelCatalogRowBase)
