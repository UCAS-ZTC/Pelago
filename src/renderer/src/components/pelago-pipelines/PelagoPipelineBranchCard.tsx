// Visual editor card for 0-Token Conditional Branch (`thenSteps` / `elseSteps`) nodes.
import { GitBranch, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import {
  PELAGO_MAX_AST_NESTING,
  type PelagoPipelineAgentStepNode,
  type PelagoPipelineBranchNode,
  type PelagoPipelineNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineBranchConditionFields } from './PelagoPipelineBranchConditionFields'
import {
  PelagoPipelineAddChildMenu,
  PelagoPipelineNodeIdEditor
} from './PelagoPipelineNodeControls'

function reorder<T>(items: readonly T[], idx: number, delta: -1 | 1): T[] {
  const targetIdx = idx + delta
  if (targetIdx < 0 || targetIdx >= items.length) {
    return [...items]
  }
  const copy = [...items]
  const [moved] = copy.splice(idx, 1)
  copy.splice(targetIdx, 0, moved)
  return copy
}

export function PelagoPipelineBranchCard({
  node,
  index,
  depth = 1,
  allNodeIds,
  insideLoop = false,
  headerControls,
  onRenameId,
  createDefaultStep,
  renderChild,
  onChange
}: {
  node: PelagoPipelineBranchNode
  index: number
  depth?: number
  allNodeIds?: ReadonlySet<string>
  insideLoop?: boolean
  headerControls: React.ReactNode
  onRenameId?: (nextId: string) => void
  createDefaultStep: (idx: number) => PelagoPipelineAgentStepNode
  renderChild: (
    child: PelagoPipelineNode,
    idx: number,
    total: number,
    callbacks: {
      canRemove?: boolean
      onChange: (next: PelagoPipelineNode) => void
      onMove: (delta: -1 | 1) => void
      onRemove: () => void
    }
  ) => React.ReactNode
  onChange: (next: PelagoPipelineBranchNode) => void
}): React.JSX.Element {
  const t = useTranslate()
  const canAddLeaf = depth < PELAGO_MAX_AST_NESTING
  const elseSteps = node.elseSteps ?? []
  return (
    <div className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-border bg-card p-3 shadow-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">
          <span className="font-mono tabular-nums">{index + 1}</span>
        </Badge>
        <GitBranch className="size-3.5 shrink-0 text-primary" aria-hidden />
        <Input
          variant="name"
          density="compact"
          className="h-7 min-w-36 flex-1"
          value={node.title}
          onChange={(e) => onChange({ ...node, title: e.target.value })}
        />
        <Badge variant="secondary">
          <span>{t('pelago.pipelines.branchBadge', 'Depends on a condition')}</span>
        </Badge>
        {headerControls}
      </div>
      <PelagoPipelineNodeIdEditor
        nodeId={node.id}
        allNodeIds={allNodeIds}
        onRename={(id) => (onRenameId ? onRenameId(id) : onChange({ ...node, id }))}
      />
      <PelagoPipelineBranchConditionFields node={node} onChange={onChange} />
      <div className="flex flex-col gap-1.5 border-l-2 border-primary/40 pl-3">
        <span className="text-3xs font-semibold text-muted-foreground">
          {t('pelago.pipelines.branchThenLabel', 'If yes')}
        </span>
        {node.thenSteps.map((child, cIdx) =>
          renderChild(child, cIdx, node.thenSteps.length, {
            onChange: (updated) =>
              onChange({
                ...node,
                thenSteps: node.thenSteps.map((item, idx) => (idx === cIdx ? updated : item))
              }),
            onMove: (delta) =>
              onChange({ ...node, thenSteps: reorder(node.thenSteps, cIdx, delta) }),
            onRemove: () =>
              node.thenSteps.length > 1 &&
              onChange({ ...node, thenSteps: node.thenSteps.filter((_, idx) => idx !== cIdx) })
          })
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="xs"
            variant="outline"
            disabled={!canAddLeaf}
            onClick={() =>
              onChange({
                ...node,
                thenSteps: [...node.thenSteps, createDefaultStep(node.thenSteps.length + 1)]
              })
            }
          >
            <Plus className="size-3" aria-hidden />
            {t('pelago.pipelines.addThenStep', 'Add a step for yes')}
          </Button>
          <PelagoPipelineAddChildMenu
            depth={depth}
            nextIndex={node.thenSteps.length + 1}
            insideLoop={insideLoop}
            label={t('pelago.pipelines.addNestedNode', 'Add Nested…')}
            variant="ghost"
            onAdd={(child) => onChange({ ...node, thenSteps: [...node.thenSteps, child] })}
          />
        </div>
      </div>
      <div className="flex flex-col gap-1.5 border-l-2 border-border pl-3">
        <span className="text-3xs font-semibold text-muted-foreground">
          {t('pelago.pipelines.branchElseLabel', 'If not (optional)')}
        </span>
        {elseSteps.map((child, cIdx) =>
          renderChild(child, cIdx, elseSteps.length, {
            canRemove: true,
            onChange: (updated) =>
              onChange({
                ...node,
                elseSteps: elseSteps.map((item, idx) => (idx === cIdx ? updated : item))
              }),
            onMove: (delta) => onChange({ ...node, elseSteps: reorder(elseSteps, cIdx, delta) }),
            onRemove: () => {
              const next = elseSteps.filter((_, idx) => idx !== cIdx)
              onChange({ ...node, elseSteps: next.length > 0 ? next : undefined })
            }
          })
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="xs"
            variant="ghost"
            disabled={!canAddLeaf}
            onClick={() =>
              onChange({
                ...node,
                elseSteps: [...elseSteps, createDefaultStep(elseSteps.length + 1)]
              })
            }
          >
            <Plus className="size-3" aria-hidden />
            {t('pelago.pipelines.addElseStep', 'Add a step for no')}
          </Button>
          <PelagoPipelineAddChildMenu
            depth={depth}
            nextIndex={elseSteps.length + 1}
            insideLoop={insideLoop}
            label={t('pelago.pipelines.addNestedNode', 'Add Nested…')}
            variant="ghost"
            onAdd={(child) => onChange({ ...node, elseSteps: [...elseSteps, child] })}
          />
        </div>
      </div>
    </div>
  )
}
