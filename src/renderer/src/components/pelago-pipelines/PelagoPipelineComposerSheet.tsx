// Right-side Sheet Visual Step Spine Composer for creating and editing Pelago SOP Pipelines (0 graph library).
import { useMemo, useRef } from 'react'
import { ArrowDown, Loader2, Play, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoA2aPeerConfig } from '../../../../shared/pelago-a2a/pelago-a2a-contract'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineComposerMeta } from './PelagoPipelineComposerMeta'
import { PelagoPipelineDefaultStateEditor } from './PelagoPipelineDefaultStateEditor'
import { PelagoPipelineWorkspaceSelect } from './PelagoPipelineRunInputDialog'
import { PelagoPipelineStepEditor } from './PelagoPipelineStepEditor'
import { TOP_LEVEL_NODE_BUTTONS } from './pelago-pipeline-composer-helpers'
import { collectAllPipelineNodeIds } from './pelago-pipeline-step-helpers'
import type { PelagoPipelineComposerDraft } from './pelago-pipeline-run-focus'
import type { PelagoPipelinesRpcTarget } from './pelago-pipelines-client'
import { usePelagoPipelineComposerState } from './use-pelago-pipeline-composer-state'

export function PelagoPipelineComposerSheet({
  open,
  editing,
  initialDraft,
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
  initialDraft?: PelagoPipelineComposerDraft | null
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
  const state = usePelagoPipelineComposerState({
    editing,
    initialDraft,
    target,
    onClose,
    onSaved,
    onRunPipeline
  })
  const allNodeIds = useMemo(() => collectAllPipelineNodeIds(state.rootNode), [state.rootNode])
  const nodeKeyMapRef = useRef<Map<string, string>>(new Map())
  const nextNodeKeySeqRef = useRef(1)
  const composerContext = useMemo(
    () => ({
      availablePipelines,
      selfPipelineId: editing?.pipelineId ?? null,
      a2aPeers,
      getNodeKey: (nodeId: string): string => {
        const existing = nodeKeyMapRef.current.get(nodeId)
        if (existing) {
          return existing
        }
        const minted = `nk_${nextNodeKeySeqRef.current++}`
        nodeKeyMapRef.current.set(nodeId, minted)
        return minted
      },
      renameNodeKey: (oldId: string, newId: string): void => {
        if (oldId === newId) {
          return
        }
        const existing = nodeKeyMapRef.current.get(oldId)
        if (existing) {
          nodeKeyMapRef.current.delete(oldId)
          nodeKeyMapRef.current.set(newId, existing)
        }
      }
    }),
    [availablePipelines, editing?.pipelineId, a2aPeers]
  )

  const guardCloseEvent = (event: { preventDefault: () => void }) => {
    if (state.saving || state.isDirty) {
      event.preventDefault()
      void state.requestClose()
    }
  }

  return (
    <Sheet open={open} onOpenChange={(next) => !next && void state.requestClose()}>
      <SheetContent
        side="right"
        showCloseButton={!state.saving}
        onEscapeKeyDown={guardCloseEvent}
        onPointerDownOutside={guardCloseEvent}
        className="@container flex w-full flex-col sm:max-w-[min(56rem,92vw)]"
      >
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
          <PelagoPipelineComposerMeta
            name={state.name}
            description={state.description}
            maxTotalCostUsd={state.maxTotalCostUsd}
            maxConcurrentRuns={state.maxConcurrentRuns}
            scheduleEnabled={state.scheduleEnabled}
            scheduleCron={state.scheduleCron}
            scheduleTimezone={state.scheduleTimezone}
            scheduleCatchUpMinutes={state.scheduleCatchUpMinutes}
            scheduleSkipIfRunning={state.scheduleSkipIfRunning}
            scheduleInputEntries={state.scheduleInputEntries}
            suggestedInputKeys={state.suggestedInputKeys}
            onName={state.setName}
            onDescription={state.setDescription}
            onMaxTotalCostUsd={state.setMaxTotalCostUsd}
            onMaxConcurrentRuns={state.setMaxConcurrentRuns}
            onScheduleEnabled={state.setScheduleEnabled}
            onScheduleCron={state.setScheduleCron}
            onScheduleTimezone={state.setScheduleTimezone}
            onScheduleCatchUpMinutes={state.setScheduleCatchUpMinutes}
            onScheduleSkipIfRunning={state.setScheduleSkipIfRunning}
            onScheduleInputEntries={state.setScheduleInputEntries}
          />
          <PelagoPipelineDefaultStateEditor
            entries={state.defaultStateEntries}
            suggestedKeys={state.suggestedInputKeys}
            onChange={state.setDefaultStateEntries}
          />
          <div className="flex flex-col gap-1.5">
            {state.rootNode.steps.map((step, idx) => (
              <div key={composerContext.getNodeKey(step.id)} className="flex flex-col items-stretch">
                {idx > 0 ? (
                  <div className="flex justify-center py-0.5 text-muted-foreground/60">
                    <ArrowDown className="size-3.5" aria-hidden />
                  </div>
                ) : null}
                <PelagoPipelineStepEditor
                  node={step}
                  index={idx}
                  total={state.rootNode.steps.length}
                  bots={bots}
                  composerContext={composerContext}
                  depth={1}
                  allNodeIds={allNodeIds}
                  onChange={(updated) =>
                    state.setRootNode((prev) => ({
                      ...prev,
                      steps: prev.steps.map((it, i) => (i === idx ? updated : it))
                    }))
                  }
                  onMove={(delta) => state.moveStep(idx, delta)}
                  onRemove={() =>
                    state.rootNode.steps.length > 1 &&
                    state.setRootNode((prev) => ({
                      ...prev,
                      steps: prev.steps.filter((_, i) => i !== idx)
                    }))
                  }
                />
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-dashed border-border p-2.5">
            {TOP_LEVEL_NODE_BUTTONS.map(({ kind, icon: Icon, labelKey, fallback }) => (
              <Button
                key={kind}
                size="xs"
                variant="outline"
                disabled={state.saving}
                onClick={() => state.addTopLevelNode(kind)}
              >
                <Icon className="size-3" aria-hidden />
                {t(labelKey, fallback)}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
            <div className="min-w-[11rem] max-w-60 flex-1">
              <PelagoPipelineWorkspaceSelect
                value={
                  state.requiresWorkspace && state.runWorktreeId === '__shared_exports__'
                    ? ''
                    : state.runWorktreeId
                }
                options={state.workspaceOptions}
                required={state.requiresWorkspace}
                onChange={state.setRunWorktreeId}
              />
            </div>
            <label className="flex cursor-pointer items-center gap-1.5 text-3xs text-muted-foreground">
              <Switch
                checked={state.requiresWorkspace}
                onCheckedChange={(checked) => {
                  state.setRequiresWorkspace(checked)
                  if (
                    checked &&
                    state.runWorktreeId === '__shared_exports__' &&
                    state.workspaceOptions[0]
                  ) {
                    state.setRunWorktreeId(state.workspaceOptions[0].id)
                  }
                }}
                aria-label={t(
                  'pelago.pipelines.requiresWorkspaceToggle',
                  'Require bound project workspace'
                )}
              />
              <span>
                {t('pelago.pipelines.requiresWorkspaceToggle', 'Require workspace')}
              </span>
            </label>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={state.saving}
              onClick={() => void state.requestClose()}
            >
              {t('pelago.common.cancel', 'Cancel')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={state.saving || offline}
              onClick={() => void state.handleSave(false)}
            >
              {state.saveMode === 'save' ? (
                <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
              ) : (
                <Save className="size-3.5" aria-hidden />
              )}
              {t('pelago.pipelines.savePipeline', 'Save')}
            </Button>
            <Button
              size="sm"
              disabled={state.saving || offline}
              onClick={() => void state.handleSave(true)}
            >
              {state.saveMode === 'run' ? (
                <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
              ) : (
                <Play className="size-3.5" aria-hidden />
              )}
              {t('pelago.pipelines.saveAndRun', 'Save & Run')}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}
