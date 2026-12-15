// Fail-closed `.pelago-pipeline.json` Blueprint Import dialog (decoded shell-gate preview, capability notices, schedule-disarmed).
import { useMemo, useRef, useState } from 'react'
import { AlertTriangle, FileUp, ShieldAlert, ShieldCheck } from 'lucide-react'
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
import { countPipelineNodes } from '../../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import {
  PELAGO_PIPELINE_BLUEPRINT_MAX_BYTES,
  blueprintToUpsertPayload,
  collectTransitiveBlueprintShellGates,
  parsePelagoPipelineBlueprintJson
} from '../../../../shared/ztc-bots/pelago-pipeline-blueprint-export'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { upsertPelagoPipeline, type PelagoPipelinesRpcTarget } from './pelago-pipelines-client'

export function PelagoPipelineBlueprintImportDialog({
  open,
  target,
  offline,
  existingPipelines,
  onClose,
  onImported
}: {
  open: boolean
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
  const [importing, setImporting] = useState(false)

  const parsed = useMemo(() => {
    const trimmed = rawJson.trim()
    return trimmed ? parsePelagoPipelineBlueprintJson(trimmed) : null
  }, [rawJson])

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
          const payload = blueprintToUpsertPayload(parsed.file, { allowShellGates })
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

  const capabilityNotices: string[] = []
  if (parsed?.ok) {
    if (parsed.hasRemoteAgent) {
      capabilityNotices.push(
        t('pelago.pipelines.importCapabilityRemote', 'Calls external A2A peer(s): {{ids}}', {
          ids: parsed.remotePeerIds.join(', ')
        })
      )
    }
    if (parsed.hasSubpipeline) {
      capabilityNotices.push(
        t('pelago.pipelines.importCapabilitySubpipeline', 'Invokes local subpipeline(s): {{ids}}', {
          ids: parsed.subpipelineIds.join(', ')
        })
      )
    }
    if (parsed.hasSharedSink) {
      capabilityNotices.push(
        t(
          'pelago.pipelines.importCapabilitySharedSink',
          'Writes to Shared Brain memory or global Live Cards.'
        )
      )
    }
    if (parsed.hasWriteFileSink) {
      capabilityNotices.push(
        t(
          'pelago.pipelines.importCapabilityWriteFileSink',
          'Writes files into your workspace or shared exports folder (write_file sink).'
        )
      )
    }
    if (parsed.hasImSink) {
      capabilityNotices.push(
        t(
          'pelago.pipelines.importCapabilityImSink',
          'Sends outbound IM notifications (Feishu / Telegram).'
        )
      )
    }
    if (parsed.concreteBotTargets.length > 0) {
      capabilityNotices.push(
        t(
          'pelago.pipelines.importCapabilityConcreteBots',
          'References host-specific bot target(s): {{ids}}',
          { ids: parsed.concreteBotTargets.join(', ') }
        )
      )
    }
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
            }}
            placeholder={t(
              'pelago.pipelines.importPastePlaceholder',
              'Or paste `.pelago-pipeline.json` contents here...'
            )}
          />

          {parsed && !parsed.ok ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-2xs text-destructive">
              {parsed.error}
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
              {capabilityNotices.length > 0 ? (
                <div className="flex flex-col gap-1 rounded-md border border-border/80 bg-background/70 p-2 text-3xs text-foreground">
                  <div className="flex items-center gap-1.5 font-medium">
                    <ShieldAlert className="size-3.5 shrink-0 text-primary" aria-hidden />
                    <span>
                      {t('pelago.pipelines.importCapabilitiesTitle', 'Privileged Capabilities')}
                    </span>
                  </div>
                  <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                    {capabilityNotices.map((notice) => (
                      <li key={notice}>{notice}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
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
