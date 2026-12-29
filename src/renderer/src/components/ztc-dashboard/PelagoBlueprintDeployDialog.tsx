// Confirmation & preview dialog for deploying a Company Blueprint with ready-to-run starter roles and workflows.
import { useId } from 'react'
import { Check, Loader2, Users, Workflow } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { findChiefBot } from '../../../../shared/ztc-bots/pelago-org-tree'
import { BLUEPRINT_STARTER_PIPELINES } from './pelago-blueprint-starter-pipelines'
import { BLUEPRINT_STARTER_ROLES } from './pelago-blueprint-starter-roles'
import { isStarterRoleAlreadyPresent } from './pelago-company-blueprint-runner'
import type { PelagoCompanyBlueprint } from './pelago-company-blueprints'

export function PelagoBlueprintDeployDialog({
  blueprint,
  departments,
  bots,
  includeStarterRoles,
  includeStarterPipelines = true,
  busy,
  offline,
  chiefLabel,
  leadLabel,
  onIncludeStarterRolesChange,
  onIncludeStarterPipelinesChange,
  onClose,
  onConfirm
}: {
  blueprint: PelagoCompanyBlueprint | null
  departments: readonly PelagoDepartmentRecord[]
  bots: readonly Bot[]
  includeStarterRoles: boolean
  includeStarterPipelines?: boolean
  busy: boolean
  offline?: boolean
  chiefLabel: string
  leadLabel: string
  onIncludeStarterRolesChange: (checked: boolean) => void
  onIncludeStarterPipelinesChange?: (checked: boolean) => void
  onClose: () => void
  onConfirm: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const checkboxId = useId()
  const pipelinesCheckboxId = useId()
  const roles = blueprint ? (BLUEPRINT_STARTER_ROLES[blueprint.id] ?? []) : []
  const starterPipelines = blueprint ? (BLUEPRINT_STARTER_PIPELINES[blueprint.id] ?? []) : []
  const deptNameById = new Map(
    blueprint?.departments.map((d) => [d.deptId, t(d.nameKey, d.nameFallback)]) ?? []
  )
  const existingById = new Map(departments.map((d) => [d.deptId, d]))
  const existingDeptIdBySpec = new Map<string, string>()
  if (blueprint) {
    for (const spec of blueprint.departments) {
      const localName = t(spec.nameKey, spec.nameFallback).trim().toLowerCase()
      const match =
        existingById.get(spec.deptId) ??
        departments.find((d) => d.name.trim().toLowerCase() === localName)
      if (match) {
        existingDeptIdBySpec.set(spec.deptId, match.deptId)
      }
    }
  }
  const hasExistingChief = findChiefBot(bots, { activeOnly: false }) !== null
  const roleLabel = (role: 'chief' | 'lead' | 'member'): string =>
    role === 'chief' ? chiefLabel : role === 'lead' ? leadLabel : t('ztc.org.role.member', 'Member')

  return (
    <Dialog
      open={blueprint !== null}
      onOpenChange={(open) => {
        if (!open && !busy) {
          onClose()
        }
      }}
    >
      <DialogContent
        size="form"
        busy={busy}
        className="flex max-h-[calc(100dvh-3rem)] flex-col overflow-hidden"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>
            {blueprint
              ? t('pelago.blueprints.deployDialogTitle', 'Set up “{{name}}”', {
                  name: t(blueprint.titleKey, blueprint.titleFallback)
                })
              : null}
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.blueprints.deployDialogDesc',
              'Creates any missing departments, job descriptions, and starter department memories. Existing ones are kept and never overwritten.'
            )}
          </DialogDescription>
        </DialogHeader>

        {blueprint ? (
          <div className="scrollbar-sleek min-h-0 flex-1 space-y-3 overflow-y-auto py-1 pr-1">
            <div className="flex flex-wrap gap-1.5">
              {blueprint.departments.map((spec) => {
                const exists = existingDeptIdBySpec.has(spec.deptId)
                return (
                  <Badge key={spec.deptId} variant={exists ? 'secondary' : 'outline'}>
                    {exists ? <Check className="size-3" aria-hidden /> : null}
                    <span>{t(spec.nameKey, spec.nameFallback)}</span>
                  </Badge>
                )
              })}
            </div>

            <div className="rounded-lg border border-border bg-muted/20 p-3">
              <div className="flex items-start gap-2.5">
                <Checkbox
                  id={checkboxId}
                  className="mt-0.5"
                  checked={includeStarterRoles}
                  disabled={busy}
                  onCheckedChange={(checked) => onIncludeStarterRolesChange(checked === true)}
                />
                <div className="space-y-0.5">
                  <Label htmlFor={checkboxId} variant="control">
                    <span className="inline-flex items-center gap-1.5">
                      <Users className="size-3.5 text-muted-foreground" aria-hidden />
                      <span>
                        {t(
                          'pelago.blueprints.includeRolesLabel',
                          'Also create starter employee roles (using default agent)'
                        )}
                      </span>
                    </span>
                  </Label>
                  <p className="text-2xs text-muted-foreground">
                    {t(
                      'pelago.blueprints.includeRolesHint',
                      'Optional. Each employee gets a written job description. No chat starts and no model credit is used. Employees with the same name or role are skipped.'
                    )}
                  </p>
                </div>
              </div>

              {includeStarterRoles ? (
                <div className="mt-2.5 space-y-1.5 border-t border-border/70 pt-2.5">
                  {roles.map((spec) => {
                    const effectiveRole =
                      spec.role === 'chief' && hasExistingChief ? 'lead' : spec.role
                    const targetSpecDeptId =
                      effectiveRole === 'chief' ? null : (spec.deptId ?? spec.fallbackDeptId ?? null)
                    const resolvedDeptId = targetSpecDeptId
                      ? (existingDeptIdBySpec.get(targetSpecDeptId) ?? null)
                      : null
                    const present = isStarterRoleAlreadyPresent(spec, resolvedDeptId, bots, t)
                    const unitLabel = targetSpecDeptId
                      ? (deptNameById.get(targetSpecDeptId) ?? targetSpecDeptId)
                      : t('ztc.org.dept.topLevelShort', 'Top-level')
                    return (
                      <div
                        key={spec.roleId}
                        className="flex items-start justify-between gap-2 rounded-md border border-border/70 bg-background/80 px-2.5 py-1.5 text-2xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
                            <span>{t(spec.nameKey, spec.nameFallback)}</span>
                            <Badge variant="outline">
                              <span className="text-3xs">{roleLabel(effectiveRole)}</span>
                            </Badge>
                            <span className="text-3xs font-normal text-muted-foreground">
                              {unitLabel}
                            </span>
                          </div>
                          <p className="text-3xs text-muted-foreground">
                            {t(spec.purposeKey, spec.purposeFallback)}
                          </p>
                        </div>
                        {present ? (
                          <Badge variant="secondary">
                            <span className="text-3xs">
                              {t('pelago.blueprints.roleExists', 'Exists')}
                            </span>
                          </Badge>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              ) : null}
            </div>

            {starterPipelines.length > 0 && onIncludeStarterPipelinesChange ? (
              <div className="rounded-lg border border-border bg-muted/20 p-3">
                <div className="flex items-start gap-2.5">
                  <Checkbox
                    id={pipelinesCheckboxId}
                    className="mt-0.5"
                    checked={includeStarterPipelines}
                    disabled={busy}
                    onCheckedChange={(checked) =>
                      onIncludeStarterPipelinesChange(checked === true)
                    }
                  />
                  <div className="space-y-0.5">
                    <Label htmlFor={pipelinesCheckboxId} variant="control">
                      <span className="inline-flex items-center gap-1.5">
                        <Workflow className="size-3.5 text-muted-foreground" aria-hidden />
                        <span>
                          {t(
                            'pelago.blueprints.includePipelinesLabel',
                            'Also install {{count}} ready-to-run starter workflow(s)',
                            { count: starterPipelines.length }
                          )}
                        </span>
                      </span>
                    </Label>
                    <p className="text-2xs text-muted-foreground">
                      {t(
                        'pelago.blueprints.includePipelinesHint',
                        'Pre-filled with sample settings so you can try them in one click from Briefing. Nothing runs or spends money automatically in the background.'
                      )}
                    </p>
                  </div>
                </div>
                {includeStarterPipelines ? (
                  <div className="mt-2.5 space-y-1.5 border-t border-border/70 pt-2.5">
                    {starterPipelines.map((pipe) => (
                      <div
                        key={pipe.pipelineId}
                        className="rounded-md border border-border/70 bg-background/80 px-2.5 py-1.5 text-2xs"
                      >
                        <div className="font-medium text-foreground">
                          {t(pipe.nameKey, pipe.nameFallback)}
                        </div>
                        <p className="text-3xs text-muted-foreground">
                          {t(pipe.descKey, pipe.descFallback)}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        <DialogFooter className="shrink-0">
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onClose}>
            {t('pelago.common.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={busy || offline || !blueprint}
            onClick={onConfirm}
          >
            {busy ? (
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : null}
            <span>{t('pelago.blueprints.confirmDeploy', 'Deploy now')}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
