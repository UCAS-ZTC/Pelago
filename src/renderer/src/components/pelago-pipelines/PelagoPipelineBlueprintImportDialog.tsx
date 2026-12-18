// Fail-closed `.pelago-pipeline.json` Blueprint Import dialog (decoded shell-gate preview, capability notices, schedule-disarmed).
import { useMemo, useRef, useState } from 'react'
import { AlertTriangle, FileUp, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { usePelagoOrgState } from '@/components/pelago-org/pelago-org-client'
import { usePelagoHostDepartments } from '@/pelago-shell/pelago-topbar-context'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { countPipelineNodes } from '../../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import {
  PELAGO_PIPELINE_BLUEPRINT_MAX_BYTES,
  blueprintToUpsertPayload,
  collectTransitiveBlueprintShellGates,
  parsePelagoPipelineBlueprintJson,
  type PelagoBlueprintMemorySinkBinding
} from '../../../../shared/ztc-bots/pelago-pipeline-blueprint-export'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  PelagoPipelineBlueprintCapabilityCard,
  PelagoPipelineBlueprintMemoryRebindCard
} from './PelagoPipelineBlueprintMemoryRebindCard'
import { formatLocalizedBlueprintError } from './pelago-pipeline-localized-messages'
import { upsertPelagoPipeline, type PelagoPipelinesRpcTarget } from './pelago-pipelines-client'

const EMPTY_BOTS: readonly Bot[] = []

export function PelagoPipelineBlueprintImportDialog({
  open,
  hostId: hostIdProp,
  bots = EMPTY_BOTS,
  departments: departmentsProp,
  target,
  offline,
  existingPipelines,
  onClose,
  onImported
}: {
  open: boolean
  hostId?: ExecutionHostId
  bots?: readonly Bot[]
  departments?: readonly PelagoDepartmentRecord[]
  target: PelagoPipelinesRpcTarget
  offline: boolean
  existingPipelines: readonly PelagoPipelineDefinition[]
  onClose: () => void
  onImported: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [rawJson, setRawJson] = useState('')
  const [allowShellGates, setAllowShellGates] = useState(false)
  const [memoryBindings, setMemoryBindings] = useState<
    Record<string, PelagoBlueprintMemorySinkBinding>
  >({})
  const [importing, setImporting] = useState(false)

  const parsed = useMemo(() => {
    const trimmed = rawJson.trim()
    return trimmed ? parsePelagoPipelineBlueprintJson(trimmed) : null
  }, [rawJson])

  const unboundMemorySinks = parsed?.ok ? parsed.unboundMemorySinks : []
  const resolvedHostId = hostIdProp ?? getRuntimeTargetHostId(target)
  const needsDepartments =
    departmentsProp === undefined && open && !offline && unboundMemorySinks.length > 0
  const contextDepartments = usePelagoHostDepartments(resolvedHostId)
  const orgState = usePelagoOrgState({
    hostId: resolvedHostId,
    target,
    enabled: needsDepartments
  })
  const departments = useMemo(
    () =>
      (departmentsProp ?? orgState.state?.departments ?? contextDepartments).filter((d) =>
        Boolean(d.deptId)
      ),
    [contextDepartments, departmentsProp, orgState.state?.departments]
  )

  const allShellGates = useMemo(() => {
    if (!parsed || !parsed.ok) {
      return []
    }
    return collectTransitiveBlueprintShellGates(parsed.file.pipeline.rootNode, existingPipelines)
  }, [parsed, existingPipelines])

  const requiresShellApproval = allShellGates.length > 0

  const resetAndClose = () => {
    setRawJson('')
    setAllowShellGates(false)
    setMemoryBindings({})
    onClose()
  }

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) {
      return
    }
    if (file.size > PELAGO_PIPELINE_BLUEPRINT_MAX_BYTES) {
      toast.error(
        t('pelago.pipelines.importTooLarge', 'Blueprint file exceeds the 256 KB size limit.')
      )
      return
    }
    try {
      const text = await file.text()
      setRawJson(text)
      setAllowShellGates(false)
      setMemoryBindings({})
    } catch {
      toast.error(t('pelago.pipelines.importReadFailed', 'Failed to read blueprint file.'))
    }
  }

  const handleImport = async () => {
    if (!parsed || !parsed.ok || importing || offline) {
      return
    }
    if (requiresShellApproval && !allowShellGates) {
      return
    }
    setImporting(true)
    await runWithFinally(
      async () => {
        try {
          const payload = blueprintToUpsertPayload(parsed.file, {
            allowShellGates,
            memorySinkBindings: memoryBindings,
            fallbackUnboundMemoryToShared: true
          })
          const res = await upsertPelagoPipeline(payload, target)
          if (res.proposed) {
            toast.info(
              t(
                'pelago.pipelines.proposedNotice',
                'Pipeline queued for Owner approval under governance policy.'
              )
            )
          } else {
            toast.success(
              t('pelago.pipelines.blueprintImported', 'Imported SOP blueprint "{{name}}".', {
                name: payload.name
              })
            )
          }
          onImported()
          resetAndClose()
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.pipelines.importFailed', 'Failed to import pipeline blueprint.')
          )
        }
      },
      () => setImporting(false)
    )
  }

  const canSubmit = Boolean(parsed?.ok) && (!requiresShellApproval || allowShellGates) && !offline

  return (
    <Dialog open={open} onOpenChange={(next) => !next && resetAndClose()}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>
            {t('pelago.pipelines.importTitle', 'Import SOP Blueprint (.pelago-pipeline.json)')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.pipelines.importDesc',
              'Load a shared single-pipeline blueprint. Embedded secrets are auto-redacted and cron schedules are imported disarmed.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3 py-1">
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.pelago-pipeline.json,application/json"
              className="hidden"
              onChange={(e) => void handleFileChange(e)}
            />
            <Button
              size="xs"
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
              disabled={importing}
            >
              <FileUp className="size-3" aria-hidden />
              {t('pelago.pipelines.chooseBlueprintFile', 'Choose .pelago-pipeline.json')}
            </Button>
          </div>

          <Textarea
            rows={5}
            variant="code"
            value={rawJson}
            onChange={(e) => {
              setRawJson(e.target.value)
              setAllowShellGates(false)
              setMemoryBindings({})
            }}
            placeholder={t(
              'pelago.pipelines.importPastePlaceholder',
              'Or paste `.pelago-pipeline.json` contents here...'
            )}
          />

          {parsed && !parsed.ok ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-2xs text-destructive">
              {formatLocalizedBlueprintError(t, parsed)}
            </div>
          ) : null}

          {parsed && parsed.ok ? (
            <div className="flex flex-col gap-2 rounded-lg border bg-muted/20 p-3 text-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-foreground">{parsed.file.pipeline.name}</span>
                <div className="flex flex-wrap items-center gap-1">
                  <Badge variant="outline">
                    <span className="font-mono tabular-nums">
                      {t('pelago.pipelines.nodeCountBadge', '{{n}} nodes', {
                        n: countPipelineNodes(parsed.file.pipeline.rootNode)
                      })}
                    </span>
                  </Badge>
                  {parsed.hasSchedule ? (
                    <Badge variant="secondary">
                      <span>{t('pelago.pipelines.scheduleDisarmedBadge', 'Cron disarmed')}</span>
                    </Badge>
                  ) : null}
                </div>
              </div>
              {parsed.file.pipeline.description ? (
                <p className="text-muted-foreground">{parsed.file.pipeline.description}</p>
              ) : null}
              {parsed.secretFindings.length > 0 ? (
                <div className="flex items-center gap-1.5 text-3xs text-foreground">
                  <ShieldCheck
                    className="size-3.5 shrink-0 text-[var(--status-success)]"
                    aria-hidden
                  />
                  <span>
                    {t(
                      'pelago.pipelines.importSecretsRedacted',
                      'Auto-redacted {{n}} secret or local path reference(s) from this blueprint.',
                      { n: parsed.secretFindings.length }
                    )}
                  </span>
                </div>
              ) : null}
              <PelagoPipelineBlueprintCapabilityCard parsed={parsed} />
              <PelagoPipelineBlueprintMemoryRebindCard
                sinks={unboundMemorySinks}
                bindings={memoryBindings}
                departments={departments}
                bots={bots}
                onChangeBinding={(key, next) =>
                  setMemoryBindings((prev) => ({ ...prev, [key]: next }))
                }
              />
              {requiresShellApproval ? (
                <div className="flex flex-col gap-2 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] p-2.5 text-3xs text-foreground">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span>
                      {t(
                        'pelago.pipelines.importShellGateWarning',
                        'This blueprint executes local shell gate command(s). Review every decoded command below before enabling import.'
                      )}
                    </span>
                  </div>
                  <div className="scrollbar-sleek max-h-36 space-y-1.5 overflow-y-auto rounded border border-border/70 bg-background/90 p-2 font-mono text-3xs">
                    {allShellGates.map((gate) => (
                      <div
                        key={`${gate.sourcePipelineId ?? 'self'}:${gate.nodeId}`}
                        className="flex flex-col gap-0.5 border-b border-border/50 pb-1 last:border-b-0 last:pb-0"
                      >
                        <div className="text-muted-foreground">
                          {gate.title} ({gate.nodeId})
                          {gate.sourcePipelineId
                            ? ` ${t(
                                'pelago.pipelines.importShellGateTransitive',
                                '(via subpipeline {{id}})',
                                { id: gate.sourcePipelineId }
                              )}`
                            : ''}
                          {gate.cwd ? ` · cwd: ${gate.cwd}` : ''}
                        </div>
                        <pre className="whitespace-pre-wrap break-all text-foreground">
                          {gate.command}
                        </pre>
                      </div>
                    ))}
                  </div>
                  <label className="inline-flex w-fit cursor-pointer items-center gap-2 font-medium">
                    <Switch
                      checked={allowShellGates}
                      onCheckedChange={setAllowShellGates}
                      aria-label={t(
                        'pelago.pipelines.allowShellGatesImport',
                        'Allow shell gate commands in imported blueprint'
                      )}
                    />
                    <span>
                      {t(
                        'pelago.pipelines.allowShellGatesImport',
                        'I reviewed and allow these shell gate commands'
                      )}
                    </span>
                  </label>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={resetAndClose}>
            {t('pelago.common.cancel', 'Cancel')}
          </Button>
          <Button size="sm" disabled={!canSubmit || importing} onClick={() => void handleImport()}>
            {t('pelago.pipelines.importConfirm', 'Import Pipeline')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
