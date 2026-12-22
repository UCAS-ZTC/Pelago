// Step 3 of Pelago's unified 4-step onboarding wizard: AI Company Blueprint cards + org terminology preset selector.
import { useRef, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Building2,
  Check,
  Code2,
  Crown,
  FlaskConical,
  Megaphone,
  Sparkles,
  Users
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  getPresetOrgTerminology,
  type PelagoOrgTerminologyPreset
} from '../../../../shared/ztc-bots/pelago-org-terminology'
import { departmentAccentBarClass } from '../pelago-org/pelago-org-display'
import { BLUEPRINT_STARTER_PIPELINES } from './pelago-blueprint-starter-pipelines'
import { BLUEPRINT_STARTER_ROLES } from './pelago-blueprint-starter-roles'
import {
  PELAGO_COMPANY_BLUEPRINTS,
  type PelagoCompanyBlueprint,
  type PelagoCompanyBlueprintId
} from './pelago-company-blueprints'
import {
  setPelagoBlueprintStarterPipelines,
  setPelagoBlueprintStarterRoles,
  usePelagoBlueprintStarterPipelines,
  usePelagoBlueprintStarterRoles
} from './pelago-welcome-starter-options'

export type PelagoBuiltinTerminologyPreset = Exclude<PelagoOrgTerminologyPreset, 'custom'>

const PRESET_CHOICES: readonly {
  id: PelagoBuiltinTerminologyPreset
  titleKey: string
  titleFallback: string
}[] = [
  { id: 'pragmatic', titleKey: 'ztc.org.terms.presetPragmatic', titleFallback: 'Pragmatic Tech' },
  { id: 'corporate', titleKey: 'ztc.org.terms.presetCorporate', titleFallback: 'Modern Corporate' },
  { id: 'alibaba', titleKey: 'ztc.org.terms.presetAlibaba', titleFallback: 'Alibaba Classic' },
  { id: 'advisory', titleKey: 'ztc.org.terms.presetAdvisory', titleFallback: 'Advisory Council' }
]

const BLUEPRINT_ORDER: readonly (PelagoCompanyBlueprintId | null)[] = [
  ...PELAGO_COMPANY_BLUEPRINTS.map((bp) => bp.id),
  null
]

function blueprintIcon(id: PelagoCompanyBlueprintId): React.JSX.Element {
  if (id === 'solo-media') {
    return <Megaphone className="size-4 shrink-0 text-ztc-chart-3" aria-hidden />
  }
  if (id === 'indie-studio') {
    return <Code2 className="size-4 shrink-0 text-ztc-chart-1" aria-hidden />
  }
  return <FlaskConical className="size-4 shrink-0 text-ztc-chart-4" aria-hidden />
}

export function findBlueprintById(
  id: PelagoCompanyBlueprintId | null
): PelagoCompanyBlueprint | null {
  return id ? (PELAGO_COMPANY_BLUEPRINTS.find((bp) => bp.id === id) ?? null) : null
}

export function PelagoWelcomeBlueprintStep({
  selectedBlueprintId,
  onSelectBlueprint,
  terminologyPreset,
  onSelectTerminology,
  createStarterRoles: createStarterRolesProp,
  onCreateStarterRolesChange,
  busy
}: {
  selectedBlueprintId: PelagoCompanyBlueprintId | null
  onSelectBlueprint: (id: PelagoCompanyBlueprintId | null) => void
  terminologyPreset: PelagoBuiltinTerminologyPreset
  onSelectTerminology: (preset: PelagoBuiltinTerminologyPreset) => void
  createStarterRoles?: boolean
  onCreateStarterRolesChange?: (next: boolean) => void
  busy: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const { i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const radioRefs = useRef<(HTMLButtonElement | null)[]>([])
  const resolvedTerms = getPresetOrgTerminology(terminologyPreset, locale)
  const storedStarterRoles = usePelagoBlueprintStarterRoles()
  const createStarterRoles = createStarterRolesProp ?? storedStarterRoles
  const createStarterPipelines = usePelagoBlueprintStarterPipelines()
  const handleToggleStarterRoles = (next: boolean) => {
    setPelagoBlueprintStarterRoles(next)
    onCreateStarterRolesChange?.(next)
  }
  const starterRoleCount = selectedBlueprintId
    ? (BLUEPRINT_STARTER_ROLES[selectedBlueprintId]?.length ?? 0)
    : 0
  const starterPipelineCount = selectedBlueprintId
    ? (BLUEPRINT_STARTER_PIPELINES[selectedBlueprintId]?.length ?? 0)
    : 0

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % BLUEPRINT_ORDER.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + BLUEPRINT_ORDER.length) % BLUEPRINT_ORDER.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = BLUEPRINT_ORDER.length - 1
    }
    if (nextIndex === null) {
      return
    }
    event.preventDefault()
    onSelectBlueprint(BLUEPRINT_ORDER[nextIndex] ?? null)
    radioRefs.current[nextIndex]?.focus()
  }

  const blankSelected = selectedBlueprintId === null

  return (
    <div className="flex flex-col gap-3.5">
      <div
        role="radiogroup"
        aria-label={t('ztc.onboarding.blueprint.groupAria', 'AI Company Blueprint')}
        className="flex flex-col gap-2.5"
      >
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {PELAGO_COMPANY_BLUEPRINTS.map((bp, index) => {
            const selected = selectedBlueprintId === bp.id
            const rootDept = bp.departments.find((d) => d.parentDeptId === null)
            const childDepts = bp.departments.filter((d) => d.parentDeptId !== null).slice(0, 3)
            return (
              <button
                key={bp.id}
                ref={(el) => {
                  radioRefs.current[index] = el
                }}
                type="button"
                role="radio"
                tabIndex={selected ? 0 : -1}
                aria-checked={selected}
                disabled={busy}
                onKeyDown={(e) => handleKeyDown(e, index)}
                onClick={() => onSelectBlueprint(bp.id)}
                className={cn(
                  'flex flex-col justify-between gap-2.5 rounded-xl border p-3 text-left transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                  selected
                    ? 'border-primary bg-accent/55 shadow-xs ring-1 ring-primary/35'
                    : 'border-border bg-card hover:border-foreground/25 hover:bg-accent/30'
                )}
              >
                <span className="flex w-full flex-col gap-1.5">
                  <span className="flex items-start justify-between gap-1.5">
                    <span className="flex items-center gap-1.5">
                      {blueprintIcon(bp.id)}
                      <span className="text-xs leading-snug font-semibold text-foreground">
                        {t(bp.titleKey, bp.titleFallback)}
                      </span>
                    </span>
                    {selected ? (
                      <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                        <Check className="size-2.5" aria-hidden />
                      </span>
                    ) : null}
                  </span>
                  <span className="block text-3xs leading-relaxed text-muted-foreground">
                    {t(bp.taglineKey, bp.taglineFallback)}
                  </span>
                </span>

                <span
                  className="flex w-full flex-col items-center gap-1 rounded-lg border border-border/70 bg-muted/25 p-2 text-3xs"
                  aria-hidden
                >
                  <span
                    title={resolvedTerms.chiefShortLabel}
                    className="inline-flex max-w-full items-center gap-1 rounded border border-primary/35 bg-card px-2 py-0.5 font-medium text-foreground"
                  >
                    <Crown className="size-2.5 shrink-0 text-ztc-chart-3" />
                    <span className="max-w-48 truncate">{resolvedTerms.chiefShortLabel}</span>
                  </span>
                  {rootDept ? (
                    <>
                      <span className="h-1.5 w-px bg-border" />
                      <span
                        title={t(rootDept.nameKey, rootDept.nameFallback)}
                        className="max-w-full truncate rounded border border-border bg-card px-1.5 py-0.5 text-foreground"
                      >
                        {t(rootDept.nameKey, rootDept.nameFallback)}
                      </span>
                    </>
                  ) : null}
                  {childDepts.length > 0 ? (
                    <span className="mt-0.5 flex flex-wrap justify-center gap-1">
                      {childDepts.map((child) => {
                        const childName = t(child.nameKey, child.nameFallback)
                        return (
                          <span
                            key={child.deptId}
                            title={childName}
                            className="inline-flex max-w-44 items-center gap-1 rounded border border-border/80 bg-background px-1.5 py-0.5 text-muted-foreground"
                          >
                            <span
                              className={cn(
                                'size-1.5 shrink-0 rounded-full',
                                departmentAccentBarClass(child.accentToken)
                              )}
                            />
                            <span className="truncate">{childName}</span>
                          </span>
                        )
                      })}
                    </span>
                  ) : null}
                </span>

                <Badge variant="secondary" className="w-fit">
                  {t('ztc.onboarding.blueprint.unitCount', '{{count}} {{unit}} units', {
                    count: bp.departments.length,
                    unit: resolvedTerms.departmentLabel
                  })}
                </Badge>
              </button>
            )
          })}
        </div>

        <button
          ref={(el) => {
            radioRefs.current[PELAGO_COMPANY_BLUEPRINTS.length] = el
          }}
          type="button"
          role="radio"
          tabIndex={blankSelected ? 0 : -1}
          aria-checked={blankSelected}
          disabled={busy}
          onKeyDown={(e) => handleKeyDown(e, PELAGO_COMPANY_BLUEPRINTS.length)}
          onClick={() => onSelectBlueprint(null)}
          className={cn(
            'flex items-center justify-between gap-2 rounded-xl border border-dashed px-3.5 py-2.5 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
            blankSelected
              ? 'border-primary bg-accent/50 text-foreground ring-1 ring-primary/30'
              : 'border-border bg-muted/15 text-muted-foreground hover:bg-accent/25 hover:text-foreground'
          )}
        >
          <span className="flex items-center gap-2">
            <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span className="font-medium">
              {t(
                'ztc.onboarding.blueprint.blankOption',
                'Or start blank with 1 {{chief}} (add {{unit}} units later)',
                { chief: resolvedTerms.chiefLabel, unit: resolvedTerms.departmentLabel }
              )}
            </span>
          </span>
          {blankSelected ? (
            <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
              <Check className="size-2.5" aria-hidden />
            </span>
          ) : null}
        </button>
      </div>

      {selectedBlueprintId && starterRoleCount > 0 ? (
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-0.5">
              <Label htmlFor="pelago-welcome-starter-roles" variant="control">
                <span className="inline-flex items-center gap-1.5">
                  <Users className="size-3.5 shrink-0 text-primary" aria-hidden />
                  <span>
                    {t(
                      'pelago.onboarding.blueprint.deployStarterRoles',
                      'Also create starter AI employees & department leads'
                    )}
                  </span>
                </span>
              </Label>
              <p className="text-3xs text-muted-foreground">
                {t(
                  'pelago.onboarding.blueprint.starterRolesHint',
                  'Creates {{count}} pre-configured roles (paired core squad + War Rooms) with zero greeting token usage.',
                  { count: starterRoleCount }
                )}
              </p>
            </div>
            <Switch
              id="pelago-welcome-starter-roles"
              checked={createStarterRoles}
              disabled={busy}
              onCheckedChange={handleToggleStarterRoles}
            />
          </div>
          {starterPipelineCount > 0 ? (
            <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-2">
              <div className="min-w-0 flex-1 space-y-0.5">
                <Label htmlFor="pelago-welcome-starter-pipelines" variant="control">
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden />
                    <span>
                      {t(
                        'pelago.onboarding.blueprint.deployStarterPipelines',
                        'Include {{count}} ready-to-run starter workflows',
                        { count: starterPipelineCount }
                      )}
                    </span>
                  </span>
                </Label>
                <p className="text-3xs text-muted-foreground">
                  {t(
                    'pelago.onboarding.blueprint.starterPipelinesHint',
                    'Run in one click from Briefing right after launch — zero background runs until you trigger or schedule.'
                  )}
                </p>
              </div>
              <Switch
                id="pelago-welcome-starter-pipelines"
                checked={createStarterPipelines}
                disabled={busy}
                onCheckedChange={setPelagoBlueprintStarterPipelines}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/20 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
            <Building2 className="size-3.5 text-muted-foreground" aria-hidden />
            <span>{t('ztc.onboarding.blueprint.terminologyLabel', 'Org terminology')}</span>
          </span>
          <span className="text-3xs text-muted-foreground">
            {`${resolvedTerms.ownerLabel} → ${resolvedTerms.chiefLabel} → ${resolvedTerms.leadLabel} → ${resolvedTerms.departmentLabel}`}
          </span>
        </div>
        <div
          role="group"
          aria-label={t('ztc.onboarding.blueprint.terminologyLabel', 'Org terminology')}
          className="flex flex-wrap items-center gap-1.5"
        >
          {PRESET_CHOICES.map((preset) => {
            const active = terminologyPreset === preset.id
            return (
              <Button
                key={preset.id}
                type="button"
                size="xs"
                variant={active ? 'secondary' : 'outline'}
                aria-pressed={active}
                disabled={busy}
                onClick={() => onSelectTerminology(preset.id)}
              >
                {t(preset.titleKey, preset.titleFallback)}
              </Button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
