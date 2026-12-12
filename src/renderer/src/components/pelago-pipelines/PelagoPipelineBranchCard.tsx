// Visual editor card for 0-Token Conditional Branch (`thenSteps` / `elseSteps`) nodes.
import { GitBranch, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineBranchNode,
  PelagoPipelineNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineBranchConditionFields } from './PelagoPipelineBranchConditionFields'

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
  headerControls,
  createDefaultStep,
  renderChild,
  onChange
}: {
  node: PelagoPipelineBranchNode
  index: number
  headerControls: React.ReactNode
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
  const elseSteps = node.elseSteps ?? []
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-3 shadow-xs">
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
          <span>{t('pelago.pipelines.branchBadge', '0-Token Branch')}</span>
        </Badge>
        {headerControls}
      </div>
      <PelagoPipelineBranchConditionFields node={node} onChange={onChange} />
      <div className="flex flex-col gap-1.5 border-l-2 border-primary/40 pl-3">
        <span className="text-3xs font-semibold text-muted-foreground">
          {t('pelago.pipelines.branchThenLabel', 'Then Steps')}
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
        <Button
          size="xs"
          variant="outline"
          className="self-start"
          onClick={() =>
            onChange({
              ...node,
              thenSteps: [...node.thenSteps, createDefaultStep(node.thenSteps.length + 1)]
            })
          }
        >
          <Plus className="size-3" aria-hidden />
          {t('pelago.pipelines.addThenStep', 'Add Then Step')}
        </Button>
      </div>
      <div className="flex flex-col gap-1.5 border-l-2 border-border pl-3">
        <span className="text-3xs font-semibold text-muted-foreground">
          {t('pelago.pipelines.branchElseLabel', 'Else Steps (optional)')}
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
        <Button
          size="xs"
          variant="ghost"
          className="self-start"
          onClick={() =>
            onChange({
              ...node,
              elseSteps: [...elseSteps, createDefaultStep(elseSteps.length + 1)]
            })
          }
        >
          <Plus className="size-3" aria-hidden />
          {t('pelago.pipelines.addElseStep', 'Add Else Step')}
        </Button>
      </div>
    </div>
  )
}
