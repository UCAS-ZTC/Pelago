// Stateful form, dirty-tracking, and save/run logic for PelagoPipelineComposerSheet.
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { usePelagoUnsavedConfirm } from '@/components/settings/bots/ztc-shared/use-pelago-unsaved-confirm'
import { useSelectedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { extractPipelineInputVariables } from '../../../../shared/ztc-bots/pelago-pipeline-input-vars'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineSequenceNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { defaultStateToEntries } from './PelagoPipelineDefaultStateEditor'
import {
  buildInitialComposerRoot,
  serializeComposerSnapshot
} from './pelago-pipeline-composer-helpers'
import {
  buildComposerUpsertPayload,
  resolveInitialComposerWorktreeId
} from './pelago-pipeline-composer-payload'
import {
  createComposerTopLevelNode,
  type ComposerTopLevelNodeKind
} from './pelago-pipeline-step-helpers'
import {
  startPelagoPipelineRun,
  upsertPelagoPipeline,
  type PelagoPipelinesRpcTarget
} from './pelago-pipelines-client'
import {
  resolvePipelineTargetHostId,
  usePelagoPipelineWorkspaceOptions
} from './use-pelago-pipeline-actions'

export function usePelagoPipelineComposerState({
  editing,
  target,
  onClose,
  onSaved,
  onRunPipeline
}: {
  editing: PelagoPipelineDefinition | null
  target: PelagoPipelinesRpcTarget
  onClose: () => void
  onSaved: (pipelineId: string, runId?: string) => void
  onRunPipeline?: (pipeline: PelagoPipelineDefinition, worktreeId?: string | null) => void
}) {
  const t = useTranslate()
  const confirmDiscard = usePelagoUnsavedConfirm()
  const selectedHostId = useSelectedPelagoHostId()
  const hostId = resolvePipelineTargetHostId(target, selectedHostId)
  const { options: workspaceOptions } = usePelagoPipelineWorkspaceOptions(hostId)
  const [runWorktreeId, setRunWorktreeId] = useState<string>(() =>
    resolveInitialComposerWorktreeId(editing, null)
  )
  const [requiresWorkspace, setRequiresWorkspace] = useState<boolean>(
    () => editing?.requiresWorkspace === true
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
  const [scheduleSkipIfRunning, setScheduleSkipIfRunning] = useState(
    () => editing?.schedule?.skipIfRunning ?? true
  )
  const [scheduleInputEntries, setScheduleInputEntries] = useState(() =>
    defaultStateToEntries(editing?.schedule?.input)
  )
  const [rootNode, setRootNode] = useState<PelagoPipelineSequenceNode>(() =>
    buildInitialComposerRoot(editing, t)
  )
  const [defaultStateEntries, setDefaultStateEntries] = useState(() =>
    defaultStateToEntries(editing?.defaultState)
  )
  const [saveMode, setSaveMode] = useState<'save' | 'run' | null>(null)
  const saving = saveMode !== null
  const closingConfirmRef = useRef(false)

  const currentSnapshot = useMemo(
    () =>
      serializeComposerSnapshot({
        name, description, maxTotalCostUsd, maxConcurrentRuns, runWorktreeId, requiresWorkspace,
        scheduleEnabled, scheduleCron, scheduleTimezone, scheduleCatchUpMinutes,
        scheduleSkipIfRunning, scheduleInputEntries, defaultStateEntries, rootNode
      }),
    [
      name, description, maxTotalCostUsd, maxConcurrentRuns, runWorktreeId, requiresWorkspace,
      scheduleEnabled, scheduleCron, scheduleTimezone, scheduleCatchUpMinutes,
      scheduleSkipIfRunning, scheduleInputEntries, defaultStateEntries, rootNode
    ]
  )
  const [initialSnapshot] = useState(currentSnapshot)
  const isDirty = currentSnapshot !== initialSnapshot

  const requestClose = async (): Promise<void> => {
    if (saving || closingConfirmRef.current) {
      return
    }
    if (!isDirty) {
      onClose()
      return
    }
    closingConfirmRef.current = true
    try {
      const ok = await confirmDiscard({
        title: t('pelago.pipelines.discardComposerTitle', 'Discard unsaved workflow changes?'),
        description: t(
          'pelago.pipelines.discardComposerDesc',
          'Steps and settings you have not saved will be lost.'
        )
      })
      if (ok) {
        onClose()
      }
    } finally {
      closingConfirmRef.current = false
    }
  }

  const suggestedInputKeys = useMemo(
    () =>
      extractPipelineInputVariables(rootNode)
        .filter((v) => v.fromTemplate)
        .map((v) => v.key),
    [rootNode]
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
    if (saving) {
      return
    }
    const built = buildComposerUpsertPayload({
      editing,
      name,
      description,
      maxTotalCostUsd,
      maxConcurrentRuns,
      runWorktreeId,
      requiresWorkspace,
      scheduleEnabled,
      scheduleCron,
      scheduleTimezone,
      scheduleCatchUpMinutes,
      scheduleSkipIfRunning,
      scheduleInputEntries,
      defaultStateEntries,
      rootNode,
      defaultStepTitle: (n) => t('pelago.pipelines.defaultStepTitle', 'Step {{n}}', { n }),
      messages: {
        nameRequired: t('pelago.pipelines.nameRequired', 'Please enter a workflow name.'),
        invalidCostCap: t(
          'pelago.pipelines.invalidCostCap',
          'Cost cap must be empty (unlimited) or between $0.001 and $500.'
        ),
        stepNeedsWords: (title) =>
          t('pelago.pipelines.stepNeedsWords', '"{{title}}" does not say what to do yet.', { title })
      }
    })
    if (!built.ok) {
      toast.error(built.error)
      return
    }
    const { chosenWorktreeId, payload } = built
    setSaveMode(runAfterSave ? 'run' : 'save')
    await runWithFinally(
      async () => {
        try {
          const res = await upsertPelagoPipeline(payload, target)
          if (res.proposed) {
            toast.info(
              t(
                'pelago.pipelines.proposedNotice',
                'Submitted. It takes effect after you approve it.'
              )
            )
            onClose()
            return
          }
          const pid = res.pipeline?.pipelineId ?? editing?.pipelineId ?? ''
          if (runAfterSave && pid) {
            const savedPipeline = res.pipeline
            const chosenIsLive = Boolean(
              chosenWorktreeId && workspaceOptions.some((w) => w.id === chosenWorktreeId)
            )
            if (
              savedPipeline &&
              onRunPipeline &&
              (extractPipelineInputVariables(savedPipeline.rootNode, savedPipeline.defaultState)
                .length > 0 ||
                (savedPipeline.requiresWorkspace && !chosenIsLive))
            ) {
              toast.success(t('pelago.pipelines.saved', 'Workflow saved.'))
              onSaved(pid)
              onClose()
              onRunPipeline(savedPipeline, chosenWorktreeId)
              return
            }
            try {
              const started = await startPelagoPipelineRun(
                {
                  pipelineId: pid,
                  input: {},
                  ...(chosenWorktreeId ? { worktreeId: chosenWorktreeId } : {})
                },
                target
              )
              toast.success(t('pelago.pipelines.savedAndStarted', 'Workflow saved and started.'))
              onSaved(pid, started.run.runId)
            } catch (runErr) {
              toast.error(
                runErr instanceof Error
                  ? runErr.message
                  : t('pelago.pipelines.runFailed', 'Failed to start run.')
              )
              onSaved(pid)
            }
          } else {
            toast.success(t('pelago.pipelines.saved', 'Workflow saved.'))
            onSaved(pid)
          }
          onClose()
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.pipelines.saveFailed', 'Failed to save workflow.')
          )
        }
      },
      () => setSaveMode(null)
    )
  }

  return {
    workspaceOptions, runWorktreeId, setRunWorktreeId, requiresWorkspace, setRequiresWorkspace,
    name, setName, description, setDescription,
    maxTotalCostUsd, setMaxTotalCostUsd, maxConcurrentRuns, setMaxConcurrentRuns,
    scheduleEnabled, setScheduleEnabled, scheduleCron, setScheduleCron,
    scheduleTimezone, setScheduleTimezone, scheduleCatchUpMinutes, setScheduleCatchUpMinutes,
    scheduleSkipIfRunning, setScheduleSkipIfRunning, scheduleInputEntries, setScheduleInputEntries,
    rootNode, setRootNode, defaultStateEntries, setDefaultStateEntries,
    saveMode, saving, isDirty, suggestedInputKeys, addTopLevelNode, moveStep,
    handleSave, requestClose
  }
}
