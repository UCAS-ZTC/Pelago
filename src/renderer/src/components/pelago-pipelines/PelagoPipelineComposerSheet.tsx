// Right-side Sheet Visual Step Spine Composer for creating and editing Pelago SOP Pipelines (0 graph library).
import { useMemo, useState } from 'react'
import {
  ArrowDown,
  GitBranch,
  GitFork,
  Globe,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useSelectedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoA2aPeerConfig } from '../../../../shared/pelago-a2a/pelago-a2a-contract'
import { validatePipelineAstStructure } from '../../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import { extractPipelineInputVariables } from '../../../../shared/ztc-bots/pelago-pipeline-input-vars'
import { validatePipelineCron } from '../../../../shared/ztc-bots/pelago-pipeline-cron'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineSchedule,
  PelagoPipelineSequenceNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineComposerMeta } from './PelagoPipelineComposerMeta'
import {
  PelagoPipelineDefaultStateEditor,
  defaultStateToEntries,
  entriesToDefaultState,
  validateDefaultStateEntries
} from './PelagoPipelineDefaultStateEditor'
import { PelagoPipelineWorkspaceSelect } from './PelagoPipelineRunInputDialog'
import { PelagoPipelineStepEditor } from './PelagoPipelineStepEditor'
import {
  createComposerTopLevelNode,
  createDefaultAgentStep,
  type ComposerTopLevelNodeKind
} from './pelago-pipeline-step-helpers'
import {
  startPelagoPipelineRun,
  upsertPelagoPipeline,
  type PelagoPipelinesRpcTarget
} from './pelago-pipelines-client'
import {
  resolvePipelineTargetHostId,
  SHARED_EXPORTS_WORKTREE_VALUE,
  usePelagoPipelineWorkspaceOptions
} from './use-pelago-pipeline-actions'

const TOP_LEVEL_NODE_BUTTONS: readonly {
  kind: ComposerTopLevelNodeKind
  icon: typeof Plus
  labelKey: string
  fallback: string
}[] = [
  { kind: 'agent_step', icon: Plus, labelKey: 'pelago.pipelines.addAgentStep', fallback: 'Agent Step' },
  { kind: 'parallel', icon: GitFork, labelKey: 'pelago.pipelines.addParallel', fallback: 'Parallel Group' },
  { kind: 'loop', icon: RefreshCw, labelKey: 'pelago.pipelines.addLoop', fallback: 'Maker-Checker Loop' },
  { kind: 'gate_step', icon: ShieldCheck, labelKey: 'pelago.pipelines.addGate', fallback: '0-Token Gate' },
  { kind: 'branch', icon: GitBranch, labelKey: 'pelago.pipelines.addBranchNode', fallback: 'Branch' },
  { kind: 'subpipeline', icon: Layers, labelKey: 'pelago.pipelines.addSubpipeline', fallback: 'Subpipeline' },
  { kind: 'remote_agent_step', icon: Globe, labelKey: 'pelago.pipelines.addRemoteStep', fallback: 'Remote A2A' }
]

function buildInitialRoot(editing: PelagoPipelineDefinition | null): PelagoPipelineSequenceNode {
  return editing
    ? structuredClone(editing.rootNode)
    : { id: 'root', kind: 'sequence', steps: [createDefaultAgentStep(1, '$chief')] }
}

export function PelagoPipelineComposerSheet({
  open,
  editing,
  bots,
  availablePipelines,
  a2aPeers,
  target,
  offline,
  onClose,
  onSaved,
  onRunPipeline
}: {
  open: boolean
  editing: PelagoPipelineDefinition | null
  bots: readonly Bot[]
  availablePipelines?: readonly PelagoPipelineDefinition[]
  a2aPeers?: readonly PelagoA2aPeerConfig[]
  target: PelagoPipelinesRpcTarget
  offline: boolean
  onClose: () => void
  onSaved: (pipelineId: string, runId?: string) => void
  onRunPipeline?: (pipeline: PelagoPipelineDefinition, worktreeId?: string | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  const selectedHostId = useSelectedPelagoHostId()
  const hostId = resolvePipelineTargetHostId(target, selectedHostId)
  const { options: workspaceOptions, defaultWorktreeId } = usePelagoPipelineWorkspaceOptions(hostId)
  const [runWorktreeId, setRunWorktreeId] = useState<string>(
    () => editing?.schedule?.worktreeId ?? defaultWorktreeId ?? SHARED_EXPORTS_WORKTREE_VALUE
  )
  const [name, setName] = useState(() => editing?.name ?? '')
  const [description, setDescription] = useState(() => editing?.description ?? '')
  const [maxTotalCostUsd, setMaxTotalCostUsd] = useState(() =>
    editing ? (editing.maxTotalCostUsd === null ? '' : String(editing.maxTotalCostUsd)) : '2.00'
  )
  const [maxConcurrentRuns, setMaxConcurrentRuns] = useState(() =>
    String(editing?.maxConcurrentRuns ?? 2)
  )
  const [scheduleEnabled, setScheduleEnabled] = useState(() => editing?.schedule?.enabled === true)
  const [scheduleCron, setScheduleCron] = useState(() => editing?.schedule?.cron ?? '@daily')
  const [scheduleTimezone, setScheduleTimezone] = useState(() => editing?.schedule?.timezone ?? '')
  const [scheduleCatchUpMinutes, setScheduleCatchUpMinutes] = useState(
    () => editing?.schedule?.catchUpWindowMinutes ?? 0
  )
  const [rootNode, setRootNode] = useState<PelagoPipelineSequenceNode>(() =>
    buildInitialRoot(editing)
  )
  const [defaultStateEntries, setDefaultStateEntries] = useState(() =>
    defaultStateToEntries(editing?.defaultState)
  )
  const [saving, setSaving] = useState(false)
  const suggestedInputKeys = useMemo(
    () =>
      extractPipelineInputVariables(rootNode)
        .filter((v) => v.fromTemplate)
        .map((v) => v.key),
    [rootNode]
  )
  const composerContext = useMemo(
    () => ({
      availablePipelines,
      selfPipelineId: editing?.pipelineId ?? null,
      a2aPeers
    }),
    [availablePipelines, editing?.pipelineId, a2aPeers]
  )

  const addTopLevelNode = (kind: ComposerTopLevelNodeKind) => {
    const nextNode = createComposerTopLevelNode(kind, rootNode.steps.length + 1, t)
    setRootNode((prev) => ({ ...prev, steps: [...prev.steps, nextNode] }))
  }

  const moveStep = (idx: number, delta: -1 | 1) => {
    setRootNode((prev) => {
      const targetIdx = idx + delta
      if (targetIdx < 0 || targetIdx >= prev.steps.length) {
        return prev
      }
      const copy = [...prev.steps]
      const [moved] = copy.splice(idx, 1)
      copy.splice(targetIdx, 0, moved)
      return { ...prev, steps: copy }
    })
  }

  const handleSave = async (runAfterSave: boolean) => {
    const trimmedName = name.trim()
    if (!trimmedName) {
      toast.error(t('pelago.pipelines.nameRequired', 'Please enter a pipeline name.'))
      return
    }
    const trimmedCost = maxTotalCostUsd.trim()
    let validatedCost: number | null = null
    if (trimmedCost !== '') {
      const parsedCost = Number(trimmedCost)
      if (!Number.isFinite(parsedCost) || parsedCost < 0.001 || parsedCost > 500) {
        toast.error(
          t(
            'pelago.pipelines.invalidCostCap',
            'Cost cap must be empty (unlimited) or between $0.001 and $500.'
          )
        )
        return
      }
      validatedCost = parsedCost
    }
    const defaultStateError = validateDefaultStateEntries(defaultStateEntries)
    if (defaultStateError) {
      toast.error(defaultStateError)
      return
    }
    const defaultState = entriesToDefaultState(defaultStateEntries)
    const astError = validatePipelineAstStructure(rootNode, defaultState, editing?.pipelineId)
    if (astError) {
      toast.error(astError)
      return
    }
    const chosenWorktreeId =
      runWorktreeId === SHARED_EXPORTS_WORKTREE_VALUE ? null : runWorktreeId
    let nextSchedule: PelagoPipelineSchedule | null = editing?.schedule
      ? { ...editing.schedule, enabled: false, worktreeId: chosenWorktreeId }
      : null
    if (scheduleEnabled) {
      const cronTrim = scheduleCron.trim()
      const tzTrim = scheduleTimezone.trim() || undefined
      const cronCheck = validatePipelineCron(cronTrim, tzTrim)
      if (!cronCheck.ok) {
        toast.error(cronCheck.error)
        return
      }
      const { timezone: _tz, catchUpWindowMinutes: _cu, ...preserved } = editing?.schedule ?? {}
      nextSchedule = {
        ...preserved,
        enabled: true,
        cron: cronTrim,
        ...(tzTrim ? { timezone: tzTrim } : {}),
        ...(scheduleCatchUpMinutes > 0 ? { catchUpWindowMinutes: scheduleCatchUpMinutes } : {}),
        skipIfRunning: editing?.schedule?.skipIfRunning ?? true,
        worktreeId: chosenWorktreeId
      }
    }
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          const parsedConc = Math.max(1, Math.min(10, Math.round(Number(maxConcurrentRuns) || 2)))
          const res = await upsertPelagoPipeline(
            {
              ...(editing?.pipelineId ? { pipelineId: editing.pipelineId } : {}),
              name: trimmedName,
              description: description.trim() || null,
              enabled: editing?.enabled ?? true,
              rootNode,
              defaultState,
              schedule: nextSchedule,
              maxTotalCostUsd: validatedCost,
              maxConcurrentRuns: parsedConc
            },
            target
          )
          if (res.proposed) {
            toast.info(
              t(
                'pelago.pipelines.proposedNotice',
                'Pipeline queued for Owner approval under governance policy.'
              )
            )
            onClose()
            return
          }
          const pid = res.pipeline?.pipelineId ?? editing?.pipelineId ?? ''
          if (runAfterSave && pid) {
            const savedPipeline = res.pipeline
            if (
              savedPipeline &&
              onRunPipeline &&
              extractPipelineInputVariables(savedPipeline.rootNode, savedPipeline.defaultState)
                .length > 0
            ) {
              toast.success(t('pelago.pipelines.saved', 'Pipeline saved.'))
              onSaved(pid)
              onClose()
              onRunPipeline(savedPipeline, chosenWorktreeId)
              return
            }
            try {
              const started = await startPelagoPipelineRun(
                { pipelineId: pid, input: {}, ...(chosenWorktreeId ? { worktreeId: chosenWorktreeId } : {}) },
                target
              )
              toast.success(t('pelago.pipelines.savedAndStarted', 'Pipeline saved and started.'))
              onSaved(pid, started.run.runId)
            } catch (runErr) {
              toast.error(runErr instanceof Error ? runErr.message : t('pelago.pipelines.runFailed', 'Failed to start run.'))
              onSaved(pid)
            }
          } else {
            toast.success(t('pelago.pipelines.saved', 'Pipeline saved.'))
            onSaved(pid)
          }
          onClose()
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.pipelines.saveFailed', 'Failed to save pipeline.')
          )
        }
      },
      () => setSaving(false)
    )
  }

  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="@container flex w-full flex-col sm:max-w-2xl">
        <div className="shrink-0 border-b border-border px-4 py-3 pr-10">
          <SheetTitle>
            {editing
              ? t('pelago.pipelines.editTitle', 'Edit SOP Pipeline')
              : t('pelago.pipelines.newTitle', 'New SOP Pipeline')}
          </SheetTitle>
          <SheetDescription>
            {t(
              'pelago.pipelines.composerDesc',
              'Compose deterministic multi-employee steps, parallel fan-outs, and 0-token Maker-Checker quality gates.'
            )}
          </SheetDescription>
        </div>

        <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
          {/* Metadata, Guardrails & Zero-Idle Cron Schedule */}
          <PelagoPipelineComposerMeta
            name={name}
            description={description}
            maxTotalCostUsd={maxTotalCostUsd}
            maxConcurrentRuns={maxConcurrentRuns}
            scheduleEnabled={scheduleEnabled}
            scheduleCron={scheduleCron}
            scheduleTimezone={scheduleTimezone}
            scheduleCatchUpMinutes={scheduleCatchUpMinutes}
            onName={setName}
            onDescription={setDescription}
            onMaxTotalCostUsd={setMaxTotalCostUsd}
            onMaxConcurrentRuns={setMaxConcurrentRuns}
            onScheduleEnabled={setScheduleEnabled}
            onScheduleCron={setScheduleCron}
            onScheduleTimezone={setScheduleTimezone}
            onScheduleCatchUpMinutes={setScheduleCatchUpMinutes}
          />

          <PelagoPipelineDefaultStateEditor
            entries={defaultStateEntries}
            suggestedKeys={suggestedInputKeys}
            onChange={setDefaultStateEntries}
          />

          {/* Connected Vertical Step Spine */}
          <div className="flex flex-col gap-1.5">
            {rootNode.steps.map((step, idx) => (
              <div key={step.id} className="flex flex-col items-stretch">
                {idx > 0 ? (
                  <div className="flex justify-center py-0.5 text-muted-foreground/60">
                    <ArrowDown className="size-3.5" aria-hidden />
                  </div>
                ) : null}
                <PelagoPipelineStepEditor
                  node={step}
                  index={idx}
                  total={rootNode.steps.length}
                  bots={bots}
                  composerContext={composerContext}
                  onChange={(updated) =>
                    setRootNode((prev) => ({
                      ...prev,
                      steps: prev.steps.map((it, i) => (i === idx ? updated : it))
                    }))
                  }
                  onMove={(delta) => moveStep(idx, delta)}
                  onRemove={() =>
                    rootNode.steps.length > 1 &&
                    setRootNode((prev) => ({
                      ...prev,
                      steps: prev.steps.filter((_, i) => i !== idx)
                    }))
                  }
                />
              </div>
            ))}
          </div>

          {/* Add Step Quick Bar */}
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-dashed border-border p-2.5">
            {TOP_LEVEL_NODE_BUTTONS.map(({ kind, icon: Icon, labelKey, fallback }) => (
              <Button key={kind} size="xs" variant="outline" onClick={() => addTopLevelNode(kind)}>
                <Icon className="size-3" aria-hidden />
                {t(labelKey, fallback)}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3">
          <div className="min-w-0 flex-1 sm:max-w-60">
            <PelagoPipelineWorkspaceSelect
              value={runWorktreeId}
              options={workspaceOptions}
              onChange={setRunWorktreeId}
            />
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              {t('pelago.common.cancel', 'Cancel')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={saving || offline}
              onClick={() => void handleSave(false)}
            >
              <Save className="size-3.5" aria-hidden />
              {t('pelago.pipelines.savePipeline', 'Save')}
            </Button>
            <Button size="sm" disabled={saving || offline} onClick={() => void handleSave(true)}>
              <Play className="size-3.5" aria-hidden />
              {t('pelago.pipelines.saveAndRun', 'Save & Run')}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}
