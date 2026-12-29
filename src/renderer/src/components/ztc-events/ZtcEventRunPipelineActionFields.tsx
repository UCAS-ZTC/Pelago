// SOP Pipeline target, worktree picker, and inputTemplate mapping fields for `run_pipeline` event routes.
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Plus, ShieldCheck, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useSelectedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { useTranslate } from '@/i18n/use-translate'
import { botHostTarget } from '@/lib/bot-hosts'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { extractPipelineInputVariables } from '../../../../shared/ztc-bots/pelago-pipeline-input-vars'
import type { ZtcEventRouteAction } from '../../../../shared/ztc-events/ztc-event-types'
import { ZtcEventPipelineTrustGuardBanner } from './ZtcEventPipelineTrustGuardBanner'
import type { ZtcEventsRpcTarget } from './ztc-events-client'
import { PelagoPipelineWorkspaceSelect } from '../pelago-pipelines/PelagoPipelineRunInputDialog'
import { listPelagoPipelines } from '../pelago-pipelines/pelago-pipelines-client'
import {
  SHARED_EXPORTS_WORKTREE_VALUE,
  usePelagoPipelineWorkspaceOptions
} from '../pelago-pipelines/use-pelago-pipeline-actions'

type InputTemplateRow = { id: string; key: string; value: string }
const EMPTY_EVENT_TYPES: readonly string[] = []

function stringifyTemplateVal(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  try {
    return JSON.stringify(value)
  } catch {
    return ''
  }
}

function parseTemplateVal(raw: string): unknown {
  const trimmed = raw.trim()
  if (
    trimmed.startsWith('{') ||
    trimmed.startsWith('[') ||
    trimmed === 'true' ||
    trimmed === 'false' ||
    trimmed === 'null'
  ) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return raw
    }
  }
  return raw
}

function templateToRows(template: Record<string, unknown> | undefined): InputTemplateRow[] {
  if (!template) {
    return []
  }
  return Object.entries(template)
    .filter(([k]) => k !== '__proto__' && k !== 'constructor' && k !== 'prototype')
    .map(([key, val], idx) => ({ id: `row-${idx}-${key}`, key, value: stringifyTemplateVal(val) }))
}

function rowsToTemplate(rows: readonly InputTemplateRow[]): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {}
  let count = 0
  for (const row of rows) {
    const k = row.key.trim()
    if (!k || k === '__proto__' || k === 'constructor' || k === 'prototype') {
      continue
    }
    out[k] = parseTemplateVal(row.value)
    count += 1
  }
  return count > 0 ? out : undefined
}

export function ZtcEventRunPipelineActionFields({
  action,
  eventTypes = EMPTY_EVENT_TYPES,
  pipelines: providedPipelines,
  pipelinesLoaded: providedPipelinesLoaded,
  target: providedTarget,
  onChange,
  onMigrateBareTopics
}: {
  action: Extract<ZtcEventRouteAction, { kind: 'run_pipeline' }>
  eventTypes?: readonly string[]
  pipelines?: readonly PelagoPipelineDefinition[]
  pipelinesLoaded?: boolean
  target?: ZtcEventsRpcTarget
  onChange: (next: ZtcEventRouteAction) => void
  onMigrateBareTopics?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const trustedToolsId = useId()
  const hostId = useSelectedPelagoHostId()
  const providedEnvId =
    providedTarget && providedTarget.kind === 'environment' ? providedTarget.environmentId : null
  const target = useMemo(
    () =>
      providedTarget
        ? providedEnvId
          ? { kind: 'environment' as const, environmentId: providedEnvId }
          : { kind: 'local' as const }
        : botHostTarget(hostId),
    [hostId, providedEnvId, providedTarget]
  )
  const [fetchedPipelines, setFetchedPipelines] = useState<PelagoPipelineDefinition[]>([])
  const [fetchedLoaded, setFetchedLoaded] = useState(false)
  const pipelines = providedPipelines ?? fetchedPipelines
  const pipelinesLoaded = providedPipelinesLoaded ?? fetchedLoaded
  const serializedTemplate = useMemo(
    () => JSON.stringify(action.inputTemplate ?? null),
    [action.inputTemplate]
  )
  const [rows, setRows] = useState<InputTemplateRow[]>(() => templateToRows(action.inputTemplate))
  const lastEmittedTemplateRef = useRef(serializedTemplate)
  const { options: workspaceOptions } = usePelagoPipelineWorkspaceOptions(hostId)

  useEffect(() => {
    if (serializedTemplate !== lastEmittedTemplateRef.current) {
      lastEmittedTemplateRef.current = serializedTemplate
      setRows(templateToRows(action.inputTemplate))
    }
  }, [action.inputTemplate, serializedTemplate])

  useEffect(() => {
    if (providedPipelines !== undefined || providedPipelinesLoaded !== undefined) {
      return
    }
    let live = true
    void listPelagoPipelines(target)
      .then((res) => {
        if (live) {
          setFetchedPipelines(res.pipelines)
          setFetchedLoaded(true)
        }
      })
      .catch(() => {
        if (live) {
          setFetchedPipelines([])
          setFetchedLoaded(false)
        }
      })
    return () => {
      live = false
    }
  }, [providedPipelines, providedPipelinesLoaded, target])

  const selectPh = t('ztc.events.editor.route.selectPipeline', 'Select workflow…')
  const idPh = t('pelago.pipelines.pipelineIdPlaceholder', 'Workflow ID')
  const trimmedPipelineId = action.pipelineId.trim()
  const selectedPipeline = pipelines.find((p) => p.pipelineId === trimmedPipelineId) ?? null
  const suggestedKeys = useMemo(() => {
    if (!selectedPipeline) {
      return []
    }
    const existing = new Set(rows.map((r) => r.key.trim()).filter(Boolean))
    return extractPipelineInputVariables(selectedPipeline.rootNode, selectedPipeline.defaultState)
      .map((v) => v.key)
      .filter((key) => !existing.has(key))
  }, [rows, selectedPipeline])

  const commitRows = (nextRows: InputTemplateRow[]) => {
    setRows(nextRows)
    const inputTemplate = rowsToTemplate(nextRows)
    lastEmittedTemplateRef.current = JSON.stringify(inputTemplate ?? null)
    onChange({
      ...action,
      ...(inputTemplate ? { inputTemplate } : { inputTemplate: undefined })
    })
  }

  return (
    <div className="flex flex-col gap-2">
      {pipelines.length > 0 ? (
        <Select
          value={selectedPipeline ? selectedPipeline.pipelineId : ''}
          onValueChange={(pipelineId) => onChange({ ...action, pipelineId })}
        >
          <SelectTrigger size="sm" density="compact" className="w-full" aria-label={selectPh}>
            <SelectValue placeholder={selectPh} />
          </SelectTrigger>
          <SelectContent>
            {pipelines.map((p) => (
              <SelectItem key={p.pipelineId} value={p.pipelineId}>
                {p.name} ({p.pipelineId})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <p className="text-3xs text-muted-foreground">
          {t(
            'ztc.events.editor.route.noPipelinesHint',
            'There are no workflows yet. Create one from a template in Workflows, or type a workflow ID.'
          )}
        </p>
      )}
      <Input
        density="compact"
        aria-label={idPh}
        value={action.pipelineId}
        onChange={(e) => onChange({ ...action, pipelineId: e.target.value })}
        placeholder={idPh}
      />

      <div className="flex flex-col gap-1">
        <span className="text-2xs font-medium text-muted-foreground">
          {t('ztc.events.editor.route.pipelineWorktreeLabel', 'Project to run in (optional)')}
        </span>
        <PelagoPipelineWorkspaceSelect
          value={action.worktreeId ?? SHARED_EXPORTS_WORKTREE_VALUE}
          options={workspaceOptions}
          defaultOptionLabel={t(
            'ztc.events.editor.route.pipelineWorkspaceDefault',
            'The workflow\'s own project (without one, results go to the shared results folder)'
          )}
          onChange={(val) =>
            onChange({
              ...action,
              worktreeId: val === SHARED_EXPORTS_WORKTREE_VALUE ? undefined : val
            })
          }
        />
      </div>

      <div
        data-pelago-trusted-local-optin=""
        className="flex items-start justify-between gap-2.5 rounded-md border border-border/70 bg-muted/20 px-2.5 py-2"
      >
        <div className="flex min-w-0 items-start gap-2">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
          <div className="min-w-0">
            <Label htmlFor={trustedToolsId} variant="control" className="cursor-pointer">
              {t(
                'ztc.events.editor.route.allowTrustedToolsLabel',
                'Let this rule start workflows that use files or commands on this computer'
              )}
            </Label>
            <p className="mt-0.5 text-3xs leading-snug text-muted-foreground">
              {t(
                'ztc.events.editor.route.allowTrustedToolsDesc',
                'Only for events of this computer: code changes, scheduled tasks, card buttons and your own programs. Events from outside or from employees never get this.'
              )}
            </p>
          </div>
        </div>
        <Switch
          id={trustedToolsId}
          checked={action.allowTrustedTools === true}
          onCheckedChange={(checked) =>
            onChange({
              ...action,
              ...(checked ? { allowTrustedTools: true } : { allowTrustedTools: undefined })
            })
          }
          aria-label={t(
            'ztc.events.editor.route.allowTrustedToolsLabel',
            'Let this rule start workflows that use files or commands on this computer'
          )}
        />
      </div>

      <ZtcEventPipelineTrustGuardBanner
        selectedPipeline={selectedPipeline}
        rawPipelineId={trimmedPipelineId}
        pipelinesLoaded={pipelinesLoaded}
        allPipelines={pipelines}
        eventTypes={eventTypes}
        allowTrustedTools={action.allowTrustedTools === true}
        onEnableTrustedTools={() => onChange({ ...action, allowTrustedTools: true })}
        onMigrateBareTopics={onMigrateBareTopics}
      />

      <div className="flex flex-col gap-1.5 rounded-md border border-border/70 bg-background/60 p-2">
        <div className="flex items-center justify-between gap-2">
          <span className="min-w-0 text-2xs font-medium text-muted-foreground">
            {t(
              'ztc.events.editor.route.inputTemplateLabel',
              'What to fill in for the workflow (optional; when empty it gets the event\'s own data)'
            )}
          </span>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="shrink-0"
            onClick={() =>
              commitRows([
                ...rows,
                { id: `row-${Date.now()}-${rows.length}`, key: '', value: '{{result.}}' }
              ])
            }
          >
            <Plus className="size-3" aria-hidden />
            {t('ztc.events.editor.route.addInputField', 'Add one')}
          </Button>
        </div>
        {suggestedKeys.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-3xs text-muted-foreground">
              {t('ztc.events.editor.route.suggestedInputs', 'This workflow asks for:')}
            </span>
            {suggestedKeys.map((key) => (
              <Button
                key={key}
                type="button"
                size="xs"
                variant="outline"
                onClick={() =>
                  commitRows([
                    ...rows,
                    { id: `row-${Date.now()}-${key}`, key, value: `{{result.${key}}}` }
                  ])
                }
              >
                + {key}
              </Button>
            ))}
          </div>
        ) : null}
        {rows.map((row, idx) => (
          <div key={row.id} className="flex items-center gap-1.5">
            <Input
              density="compact"
              variant="code"
              className="w-32 shrink-0"
              aria-label={t('ztc.events.editor.route.inputKeyPlaceholder', 'Name')}
              value={row.key}
              placeholder="topic"
              onChange={(e) =>
                commitRows(rows.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r)))
              }
            />
            <Input
              density="compact"
              variant="code"
              className="min-w-0 flex-1"
              aria-label={t('ztc.events.editor.route.inputValuePlaceholder', 'Text')}
              value={row.value}
              placeholder="{{result.topic}}"
              onChange={(e) =>
                commitRows(rows.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)))
              }
            />
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={t('ztc.events.editor.route.removeInputField', 'Remove')}
              onClick={() => commitRows(rows.filter((_, i) => i !== idx))}
            >
              <Trash2 className="size-3" aria-hidden />
            </Button>
          </div>
        ))}
      </div>
    </div>
  )
}
