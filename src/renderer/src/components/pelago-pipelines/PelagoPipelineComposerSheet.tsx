// Right-side Sheet Visual Step Spine Composer for creating and editing Pelago SOP Pipelines (0 graph library).
import { useState } from 'react'
import { ArrowDown, GitFork, Play, Plus, RefreshCw, Save, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import { validatePipelineAstStructure } from '../../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineNode,
  PelagoPipelineSequenceNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { createDefaultAgentStep, PelagoPipelineStepEditor } from './PelagoPipelineStepEditor'
import {
  startPelagoPipelineRun,
  upsertPelagoPipeline,
  type PelagoPipelinesRpcTarget
} from './pelago-pipelines-client'

function buildInitialRoot(editing: PelagoPipelineDefinition | null): PelagoPipelineSequenceNode {
  if (editing) {
    return structuredClone(editing.rootNode)
  }
  return {
    id: 'root',
    kind: 'sequence',
    steps: [createDefaultAgentStep(1, '$chief')]
  }
}

export function PelagoPipelineComposerSheet({
  open,
  editing,
  bots,
  target,
  offline,
  onClose,
  onSaved
}: {
  open: boolean
  editing: PelagoPipelineDefinition | null
  bots: readonly Bot[]
  target: PelagoPipelinesRpcTarget
  offline: boolean
  onClose: () => void
  onSaved: (pipelineId: string, runId?: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [name, setName] = useState(() => editing?.name ?? '')
  const [description, setDescription] = useState(() => editing?.description ?? '')
  const [maxTotalCostUsd, setMaxTotalCostUsd] = useState(() =>
    editing ? (editing.maxTotalCostUsd === null ? '' : String(editing.maxTotalCostUsd)) : '2.00'
  )
  const [maxConcurrentRuns, setMaxConcurrentRuns] = useState(() =>
    String(editing?.maxConcurrentRuns ?? 2)
  )
  const [rootNode, setRootNode] = useState<PelagoPipelineSequenceNode>(() =>
    buildInitialRoot(editing)
  )
  const [saving, setSaving] = useState(false)

  const addTopLevelNode = (kind: 'agent_step' | 'parallel' | 'loop' | 'gate_step') => {
    const idx = rootNode.steps.length + 1
    let nextNode: PelagoPipelineNode
    if (kind === 'agent_step') {
      nextNode = createDefaultAgentStep(idx)
    } else if (kind === 'parallel') {
      nextNode = {
        id: `par_${Date.now().toString(36)}`,
        kind: 'parallel',
        title: t('pelago.pipelines.newParallelTitle', 'Parallel Fan-Out'),
        joinPolicy: 'all',
        branches: [createDefaultAgentStep(1), createDefaultAgentStep(2)]
      }
    } else if (kind === 'loop') {
      nextNode = {
        id: `loop_${Date.now().toString(36)}`,
        kind: 'loop',
        title: t('pelago.pipelines.newLoopTitle', 'Maker-Checker Loop'),
        maxIterations: 2,
        onExhausted: 'escalate',
        injectFeedback: true,
        body: [
          createDefaultAgentStep(1),
          {
            id: `gate_${Date.now().toString(36)}`,
            kind: 'gate_step',
            title: t('pelago.pipelines.presetGrounding90', '0-Token Grounding >= 90%'),
            gate: { kind: 'grounding', minGroundingRate: 0.9, requireSchemaValid: true },
            onFail: 'loop_continue'
          }
        ]
      }
    } else {
      nextNode = {
        id: `gate_${Date.now().toString(36)}`,
        kind: 'gate_step',
        title: t('pelago.pipelines.presetApproval', 'Founder Approval Gate'),
        gate: {
          kind: 'human_approval',
          title: t('pelago.pipelines.approvalTitleDefault', 'Approve before continuing'),
          promptTemplate: '{{prev.summary}}'
        },
        onFail: 'pause'
      }
    }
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
    const astError = validatePipelineAstStructure(rootNode)
    if (astError) {
      toast.error(astError)
      return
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
            const started = await startPelagoPipelineRun({ pipelineId: pid, input: {} }, target)
            toast.success(t('pelago.pipelines.savedAndStarted', 'Pipeline saved and started.'))
            onSaved(pid, started.run.runId)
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
          {/* Metadata & Guardrails */}
          <div className="grid grid-cols-1 gap-2 rounded-xl border bg-muted/20 p-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-3xs font-medium text-muted-foreground">
                {t('pelago.pipelines.nameLabel', 'Pipeline Name')}
              </span>
              <Input
                density="compact"
                value={name}
                placeholder={t(
                  'pelago.pipelines.namePlaceholder',
                  'e.g. Daily Grounded Research Briefing'
                )}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-3xs font-medium text-muted-foreground">
                {t('pelago.pipelines.descLabel', 'Description (optional)')}
              </span>
              <Input
                density="compact"
                value={description}
                placeholder={t(
                  'pelago.pipelines.descPlaceholder',
                  'What this SOP delivers and when to trigger it'
                )}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-3xs font-medium text-muted-foreground">
                {t('pelago.pipelines.maxCostLabel', 'Max Cost Guardrail (USD)')}
              </span>
              <Input
                density="compact"
                type="number"
                min={0.001}
                max={500}
                step={0.25}
                value={maxTotalCostUsd}
                onChange={(e) => setMaxTotalCostUsd(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-3xs font-medium text-muted-foreground">
                {t('pelago.pipelines.maxConcLabel', 'Max Concurrent Runs')}
              </span>
              <Input
                density="compact"
                type="number"
                min={1}
                max={10}
                value={maxConcurrentRuns}
                onChange={(e) => setMaxConcurrentRuns(e.target.value)}
              />
            </label>
          </div>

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
            <Button size="xs" variant="outline" onClick={() => addTopLevelNode('agent_step')}>
              <Plus className="size-3" aria-hidden />
              {t('pelago.pipelines.addAgentStep', 'Agent Step')}
            </Button>
            <Button size="xs" variant="outline" onClick={() => addTopLevelNode('parallel')}>
              <GitFork className="size-3" aria-hidden />
              {t('pelago.pipelines.addParallel', 'Parallel Group')}
            </Button>
            <Button size="xs" variant="outline" onClick={() => addTopLevelNode('loop')}>
              <RefreshCw className="size-3" aria-hidden />
              {t('pelago.pipelines.addLoop', 'Maker-Checker Loop')}
            </Button>
            <Button size="xs" variant="outline" onClick={() => addTopLevelNode('gate_step')}>
              <ShieldCheck className="size-3" aria-hidden />
              {t('pelago.pipelines.addGate', '0-Token Gate')}
            </Button>
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-4 py-3">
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
      </SheetContent>
    </Sheet>
  )
}
