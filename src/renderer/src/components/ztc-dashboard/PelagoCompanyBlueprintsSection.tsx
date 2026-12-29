// Three 1-click AI Company Blueprint starter cards embedded inside PelagoPlaybookGuideTab.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Building2, Check, Code2, FlaskConical, GitBranch, Loader2, Megaphone } from 'lucide-react'
import { toast } from 'sonner'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoOrgRpcTarget } from '../pelago-org/pelago-org-client'
import { departmentAccentBarClass, usePelagoOrgTerminology } from '../pelago-org/pelago-org-display'
import { PelagoBlueprintActivatedDialog } from './PelagoBlueprintActivatedDialog'
import { PelagoBlueprintDeployDialog } from './PelagoBlueprintDeployDialog'
import {
  applyPelagoCompanyBlueprint,
  countBlueprintDeployedUnits,
  type BlueprintDeployResult
} from './pelago-company-blueprint-runner'
import {
  PELAGO_COMPANY_BLUEPRINTS,
  type PelagoCompanyBlueprint,
  type PelagoCompanyBlueprintId
} from './pelago-company-blueprints'

const EMPTY_BOTS: readonly Bot[] = []
const activeDeployByHost = new Map<string, PelagoCompanyBlueprintId>()
const activeDeployListeners = new Set<() => void>()

function notifyActiveDeploys(): void {
  for (const listener of activeDeployListeners) {
    listener()
  }
}

function blueprintIcon(id: PelagoCompanyBlueprintId): React.JSX.Element {
  if (id === 'solo-media') {
    return <Megaphone className="size-4 shrink-0 text-ztc-chart-3" aria-hidden />
  }
  if (id === 'indie-studio') {
    return <Code2 className="size-4 shrink-0 text-ztc-chart-1" aria-hidden />
  }
  return <FlaskConical className="size-4 shrink-0 text-ztc-chart-4" aria-hidden />
}

export function PelagoCompanyBlueprintsSection({
  hostId,
  target,
  bots = EMPTY_BOTS,
  departments,
  orgReady,
  offline,
  onOrgChanged,
  onOpenOrgChart
}: {
  hostId: ExecutionHostId
  target: PelagoOrgRpcTarget
  bots?: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  orgReady: boolean
  offline?: boolean
  onOrgChanged: () => Promise<void>
  onOpenOrgChart: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const terms = usePelagoOrgTerminology(undefined, hostId)
  const [busyId, setBusyId] = useState<PelagoCompanyBlueprintId | null>(
    () => activeDeployByHost.get(hostId) ?? null
  )
  const [confirmBp, setConfirmBp] = useState<PelagoCompanyBlueprint | null>(null)
  const [activatedState, setActivatedState] = useState<{
    blueprint: PelagoCompanyBlueprint
    result: BlueprintDeployResult
  } | null>(null)
  const [includeStarterRoles, setIncludeStarterRoles] = useState(true)
  const [includeStarterPipelines, setIncludeStarterPipelines] = useState(true)
  const [prevHostId, setPrevHostId] = useState(hostId)
  if (prevHostId !== hostId) {
    setPrevHostId(hostId)
    setBusyId(activeDeployByHost.get(hostId) ?? null)
    setConfirmBp(null)
    setActivatedState(null)
    setIncludeStarterRoles(true)
    setIncludeStarterPipelines(true)
  }
  const hostIdRef = useRef(hostId)
  const mountedRef = useRef(true)

  useLayoutEffect(() => {
    hostIdRef.current = hostId
  }, [hostId])
  useEffect(() => {
    mountedRef.current = true
    const sync = (): void => {
      if (mountedRef.current) {
        setBusyId(activeDeployByHost.get(hostIdRef.current) ?? null)
      }
    }
    activeDeployListeners.add(sync)
    return () => {
      mountedRef.current = false
      activeDeployListeners.delete(sync)
    }
  }, [])

  const handleDeploy = async (
    bp: PelagoCompanyBlueprint,
    createStarterRoles: boolean,
    createStarterPipelines: boolean
  ) => {
    const startedHost = hostId
    if (activeDeployByHost.has(startedHost) || !orgReady || offline) {
      return
    }
    activeDeployByHost.set(startedHost, bp.id)
    notifyActiveDeploys()
    const isSameHost = () => mountedRef.current && hostIdRef.current === startedHost
    await runWithFinally(
      async () => {
        try {
          const deployResult = await applyPelagoCompanyBlueprint(bp, target, t, isSameHost, {
            createStarterRoles,
            createStarterPipelines,
            hostId: startedHost
          })
          const { createdCount, skippedCount, createdBotsCount, createdPipelinesCount } = deployResult
          if (!isSameHost()) {
            return
          }
          setConfirmBp(null)
          setIncludeStarterRoles(true)
          setIncludeStarterPipelines(true)
          if (createdCount > 0 || createdBotsCount > 0 || createdPipelinesCount > 0) {
            await onOrgChanged()
          }
          setActivatedState({ blueprint: bp, result: deployResult })
          if (createdCount > 0 || createdBotsCount > 0 || createdPipelinesCount > 0) {
            toast.success(
              createdPipelinesCount > 0 && createdCount === 0 && createdBotsCount === 0
                ? t(
                    'pelago.blueprints.appliedPipelinesOnly',
                    'Installed {{pipelines}} starter workflow(s). Try them in one click from Briefing.',
                    { pipelines: createdPipelinesCount }
                  )
                : createdPipelinesCount > 0 && createdCount > 0 && createdBotsCount > 0
                  ? t(
                      'pelago.blueprints.appliedFull',
                      'Set up {{depts}} {{unit}}(s), {{bots}} employee(s), and {{pipelines}} starter workflow(s). Try them from Home.',
                      {
                        depts: createdCount,
                        bots: createdBotsCount,
                        pipelines: createdPipelinesCount,
                        unit: terms.departmentLabel
                      }
                    )
                  : createdBotsCount > 0 && createdCount === 0
                    ? t(
                        'pelago.blueprints.appliedRolesOnly',
                        'Created {{bots}} starter employee(s) ({{unit}} already existed).',
                        { bots: createdBotsCount, unit: terms.departmentLabel }
                      )
                    : createdBotsCount > 0
                      ? t(
                          'pelago.blueprints.appliedWithRoles',
                          'Deployed {{depts}} {{unit}}(s) and {{bots}} starter employee(s).',
                          { depts: createdCount, bots: createdBotsCount, unit: terms.departmentLabel }
                        )
                      : skippedCount > 0
                        ? t(
                            'ztc.blueprints.appliedPartial',
                            'Created {{created}} {{unit}}(s) ({{skipped}} already existed).',
                            { created: createdCount, skipped: skippedCount, unit: terms.departmentLabel }
                          )
                        : t(
                            'ztc.blueprints.appliedAll',
                            'Set up "{{name}}" ({{created}} {{unit}} created). You can assign employees on the Org Chart.',
                            {
                              name: t(bp.titleKey, bp.titleFallback),
                              created: createdCount,
                              unit: terms.departmentLabel
                            }
                          )
            )
          } else {
            toast.success(
              t('ztc.blueprints.alreadyDeployedToast', 'This structure already exists. There is nothing to create.')
            )
          }
        } catch (err) {
          if (isSameHost()) {
            await onOrgChanged().catch(() => {})
            toast.error(
              botErrorMessage(err) ||
                t('ztc.blueprints.applyFailed', 'Could not create the company structure.')
            )
          }
        }
      },
      () => {
        activeDeployByHost.delete(startedHost)
        notifyActiveDeploys()
      }
    )
  }

  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-foreground">
            <Building2 className="size-4 shrink-0 text-primary" aria-hidden />
            <span>{t('ztc.blueprints.sectionTitle', 'Ready-made company structures')}</span>
            <Badge variant="secondary">3</Badge>
          </div>
          <p className="text-2xs text-muted-foreground">
            {t(
              'ztc.blueprints.sectionDesc',
              'Choose a type of company. Pelago creates each {{unit}} with a description of its job. Anything you already have is kept and not overwritten.',
              { unit: terms.departmentLabel }
            )}
          </p>
        </div>
        <Button type="button" size="xs" variant="outline" onClick={onOpenOrgChart}>
          <GitBranch className="size-3" aria-hidden />
          <span>{t('ztc.blueprints.viewOrgBtn', 'Open Org Chart')}</span>
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 @xl:grid-cols-2 @xl:[&>:last-child:nth-child(odd)]:col-span-2 @4xl:grid-cols-3 @4xl:[&>:last-child:nth-child(odd)]:col-span-1">
        {PELAGO_COMPANY_BLUEPRINTS.map((bp) => {
          const { matched, total } = orgReady
            ? countBlueprintDeployedUnits(bp, departments, t)
            : { matched: 0, total: bp.departments.length }
          const deployed = orgReady && matched === total
          const partial = orgReady && matched > 0 && matched < total
          const roots = bp.departments.filter((d) => d.parentDeptId === null)
          return (
            <div
              key={bp.id}
              className="flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xs"
            >
              <div
                aria-hidden
                className={cn('h-1 w-full shrink-0', departmentAccentBarClass(bp.accentToken))}
              />
              <div className="flex flex-1 flex-col gap-3 p-3.5">
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {blueprintIcon(bp.id)}
                      <h3 className="truncate text-sm leading-snug font-semibold text-foreground">
                        {t(bp.titleKey, bp.titleFallback)}
                      </h3>
                    </div>
                    {deployed ? (
                      <Badge variant="secondary">
                        <Check className="size-3" />
                        <span>{t('ztc.blueprints.deployedBadge', 'Deployed')}</span>
                      </Badge>
                    ) : (
                      <Badge variant="outline">
                        {t('ztc.blueprints.unitCountBadge', '{{count}} departments & groups', { count: total })}
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {t(bp.taglineKey, bp.taglineFallback)}
                  </p>
                </div>

                <div className="flex flex-col gap-1 rounded-md border border-border/70 bg-muted/20 p-2 text-3xs">
                  {roots.map((root) => {
                    const children = bp.departments.filter((c) => c.parentDeptId === root.deptId)
                    return (
                      <div key={root.deptId} className="flex flex-col gap-0.5">
                        <span className="font-semibold text-foreground">
                          {t(root.nameKey, root.nameFallback)}
                        </span>
                        {children.length > 0 ? (
                          <span className="pl-2.5 text-muted-foreground">
                            {children.map((c) => t(c.nameKey, c.nameFallback)).join(' · ')}
                          </span>
                        ) : null}
                      </div>
                    )
                  })}
                </div>

                <div className="mt-auto flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant={deployed ? 'ghost' : 'secondary'}
                    disabled={offline || !orgReady || busyId !== null}
                    onClick={() => {
                      setIncludeStarterRoles(true)
                      setIncludeStarterPipelines(true)
                      setConfirmBp(bp)
                    }}
                  >
                    {busyId === bp.id ? (
                      <Loader2 className="size-3 animate-spin motion-reduce:animate-none" />
                    ) : null}
                    <span>
                      {deployed
                        ? t('ztc.blueprints.verifyBtn', 'Verify / Restore')
                        : partial
                          ? t('ztc.blueprints.syncMissingBtn', 'Restore Missing')
                          : t('ztc.blueprints.deployBtn', 'Deploy Blueprint')}
                    </span>
                  </Button>
                  {deployed || partial ? (
                    <Button type="button" size="xs" variant="ghost" onClick={onOpenOrgChart}>
                      {t('ztc.blueprints.assignBotsBtn', 'Assign Employees')}
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
          )
        })}
      </div>

      <PelagoBlueprintDeployDialog
        blueprint={confirmBp}
        departments={departments}
        bots={bots}
        includeStarterRoles={includeStarterRoles}
        includeStarterPipelines={includeStarterPipelines}
        busy={busyId !== null}
        offline={offline}
        chiefLabel={terms.chiefLabel}
        leadLabel={terms.leadLabel}
        onIncludeStarterRolesChange={setIncludeStarterRoles}
        onIncludeStarterPipelinesChange={setIncludeStarterPipelines}
        onClose={() => {
          setConfirmBp(null)
          setIncludeStarterRoles(true)
          setIncludeStarterPipelines(true)
        }}
        onConfirm={() => {
          if (confirmBp) {
            void handleDeploy(confirmBp, includeStarterRoles, includeStarterPipelines)
          }
        }}
      />
      <PelagoBlueprintActivatedDialog
        blueprint={activatedState?.blueprint ?? null}
        result={activatedState?.result ?? null}
        target={target}
        offline={offline}
        onClose={() => setActivatedState(null)}
        onOrgChanged={onOrgChanged}
      />
    </section>
  )
}
