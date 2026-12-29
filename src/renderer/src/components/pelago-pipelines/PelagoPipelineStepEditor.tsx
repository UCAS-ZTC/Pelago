// Connected Vertical Step Spine editors for Agent Step, Parallel Fan-Out, Maker-Checker Loop, and Gate nodes.
import { useState } from 'react'
import { ArrowDown, ArrowUp, GitFork, ListOrdered, Plus, ShieldCheck, Trash2, User } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import {
  PELAGO_MAX_PARALLEL_BRANCHES,
  type PelagoPipelineNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  isDefaultPipelineStepTitle,
  summarizePipelineStepPrompt
} from '../../../../shared/ztc-bots/pelago-pipeline-step-title'
import {
  PelagoPipelineRemoteStepCard,
  PelagoPipelineSubpipelineCard,
  type PelagoPipelineComposerContext
} from './PelagoPipelineAdvancedNodeFields'
import { PelagoPipelineAgentStepFields } from './PelagoPipelineAgentStepFields'
import { PelagoPipelineBranchCard } from './PelagoPipelineBranchCard'
import { PelagoPipelineGateFields } from './PelagoPipelineGateFields'
import { PelagoPipelineLoopCard } from './PelagoPipelineLoopCard'
import {
  PelagoPipelineAddChildMenu,
  PelagoPipelineNodeIdEditor
} from './PelagoPipelineNodeControls'
import { createDefaultAgentStep, reorderList } from './pelago-pipeline-step-helpers'

export { createDefaultAgentStep, nextPelagoNodeId } from './pelago-pipeline-step-helpers'

export function PelagoPipelineStepEditor({
  node,
  index,
  total,
  bots,
  composerContext,
  depth = 1,
  allNodeIds,
  insideLoop = false,
  canRemove,
  onChange,
  onMove,
  onRemove
}: {
  node: PelagoPipelineNode
  index: number
  total: number
  bots: readonly Bot[]
  composerContext?: PelagoPipelineComposerContext
  depth?: number
  allNodeIds?: ReadonlySet<string>
  insideLoop?: boolean
  canRemove?: boolean
  onChange: (next: PelagoPipelineNode) => void
  onMove?: (delta: -1 | 1) => void
  onRemove: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [editingDefaultTitle, setEditingDefaultTitle] = useState(false)
  const keyFor = (id: string): string => composerContext?.getNodeKey?.(id) ?? id
  const renameCurrentNode = (nextId: string) => {
    composerContext?.renameNodeKey?.(node.id, nextId)
    onChange({ ...node, id: nextId })
  }

  const headerControls = (
    <div className="flex shrink-0 items-center gap-0.5">
      {onMove ? (
        <>
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={index === 0}
            onClick={() => onMove(-1)}
            aria-label={t('pelago.pipelines.moveUp', 'Move up')}
          >
            <ArrowUp className="size-3" aria-hidden />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={index >= total - 1}
            onClick={() => onMove(1)}
            aria-label={t('pelago.pipelines.moveDown', 'Move down')}
          >
            <ArrowDown className="size-3" aria-hidden />
          </Button>
        </>
      ) : null}
      <Button
        size="icon-xs"
        variant="ghost"
        disabled={canRemove === undefined ? total <= 1 : !canRemove}
        onClick={onRemove}
        aria-label={t('pelago.pipelines.removeStep', 'Remove step')}
      >
        <Trash2 className="size-3" aria-hidden />
      </Button>
    </div>
  )

  if (node.kind === 'gate_step') {
    return (
      <div className="flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-3 shadow-xs">
        <div className="flex items-center gap-2">
          <Badge variant="outline">
            <span className="font-mono tabular-nums">{index + 1}</span>
          </Badge>
          <ShieldCheck className="size-3.5 shrink-0 text-primary" aria-hidden />
          <Input
            variant="name"
            density="compact"
            className="h-7 flex-1"
            value={node.title}
            onChange={(e) => onChange({ ...node, title: e.target.value })}
          />
          {headerControls}
        </div>
        <PelagoPipelineNodeIdEditor
          nodeId={node.id}
          allNodeIds={allNodeIds}
          onRename={renameCurrentNode}
        />
        <PelagoPipelineGateFields node={node} insideLoop={insideLoop} onChange={onChange} />
      </div>
    )
  }

  if (node.kind === 'parallel') {
    return (
      <div className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-border bg-card p-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">
            <span className="font-mono tabular-nums">{index + 1}</span>
          </Badge>
          <GitFork className="size-3.5 shrink-0 text-primary" aria-hidden />
          <Input
            variant="name"
            density="compact"
            className="h-7 min-w-36 flex-1"
            value={node.title}
            onChange={(e) => onChange({ ...node, title: e.target.value })}
          />
          <Badge variant="secondary">
            <span>
              {t('pelago.pipelines.parallelBarrierBadge', 'At the same time, then continue when all are done')}
            </span>
          </Badge>
          {headerControls}
        </div>
        <PelagoPipelineNodeIdEditor
          nodeId={node.id}
          allNodeIds={allNodeIds}
          onRename={renameCurrentNode}
        />
        <div className="grid grid-cols-1 gap-2 @xl:grid-cols-2">
          {node.branches.map((branch, bIdx) => (
            <PelagoPipelineStepEditor
              key={keyFor(branch.id)}
              node={branch}
              index={bIdx}
              total={node.branches.length}
              bots={bots}
              composerContext={composerContext}
              depth={depth + 1}
              allNodeIds={allNodeIds}
              insideLoop={insideLoop}
              onChange={(updated) =>
                onChange({
                  ...node,
                  branches: node.branches.map((item, idx) => (idx === bIdx ? updated : item))
                })
              }
              onMove={(delta) =>
                onChange({ ...node, branches: reorderList(node.branches, bIdx, delta) })
              }
              onRemove={() =>
                node.branches.length > 1 &&
                onChange({ ...node, branches: node.branches.filter((_, idx) => idx !== bIdx) })
              }
            />
          ))}
        </div>
        {node.branches.length < PELAGO_MAX_PARALLEL_BRANCHES ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                onChange({
                  ...node,
                  branches: [
                    ...node.branches,
                    createDefaultAgentStep(node.branches.length + 1, '$chief', t)
                  ]
                })
              }
            >
              <Plus className="size-3" aria-hidden />
              {t('pelago.pipelines.addBranch', 'Add Branch')}
            </Button>
            <PelagoPipelineAddChildMenu
              depth={depth}
              nextIndex={node.branches.length + 1}
              insideLoop={insideLoop}
              label={t('pelago.pipelines.addNestedBranch', 'Add Nested Branch…')}
              variant="ghost"
              onAdd={(child) => onChange({ ...node, branches: [...node.branches, child] })}
            />
          </div>
        ) : null}
      </div>
    )
  }

  if (node.kind === 'loop') {
    return (
      <PelagoPipelineLoopCard
        node={node}
        index={index}
        bots={bots}
        depth={depth}
        allNodeIds={allNodeIds}
        headerControls={headerControls}
        onRenameId={renameCurrentNode}
        onChange={onChange}
        renderChild={(child, cIdx, childTotal, cb) => (
          <PelagoPipelineStepEditor
            key={keyFor(child.id)}
            node={child}
            index={cIdx}
            total={childTotal}
            bots={bots}
            composerContext={composerContext}
            depth={depth + 1}
            allNodeIds={allNodeIds}
            insideLoop
            {...cb}
          />
        )}
      />
    )
  }

  if (node.kind === 'branch') {
    return (
      <PelagoPipelineBranchCard
        node={node}
        index={index}
        depth={depth}
        allNodeIds={allNodeIds}
        insideLoop={insideLoop}
        headerControls={headerControls}
        onRenameId={renameCurrentNode}
        createDefaultStep={(stepIdx) => createDefaultAgentStep(stepIdx, '$chief', t)}
        onChange={onChange}
        renderChild={(child, cIdx, childTotal, cb) => (
          <PelagoPipelineStepEditor
            key={keyFor(child.id)}
            node={child}
            index={cIdx}
            total={childTotal}
            bots={bots}
            composerContext={composerContext}
            depth={depth + 1}
            allNodeIds={allNodeIds}
            insideLoop={insideLoop}
            {...cb}
          />
        )}
      />
    )
  }
  if (node.kind === 'subpipeline') {
    return (
      <PelagoPipelineSubpipelineCard
        node={node}
        index={index}
        allNodeIds={allNodeIds}
        headerControls={headerControls}
        composerContext={composerContext}
        onChange={onChange}
      />
    )
  }
  if (node.kind === 'remote_agent_step') {
    return (
      <PelagoPipelineRemoteStepCard
        node={node}
        index={index}
        allNodeIds={allNodeIds}
        headerControls={headerControls}
        composerContext={composerContext}
        onChange={onChange}
      />
    )
  }

  if (node.kind === 'sequence') {
    return (
      <div className="flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">
            <span className="font-mono tabular-nums">{index + 1}</span>
          </Badge>
          <ListOrdered className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <Input
            variant="name"
            density="compact"
            className="h-7 min-w-32 flex-1"
            value={node.title ?? ''}
            placeholder={t('pelago.pipelines.newSequenceTitle', 'Step Sequence')}
            onChange={(e) => onChange({ ...node, title: e.target.value || undefined })}
          />
          {headerControls}
        </div>
        <PelagoPipelineNodeIdEditor
          nodeId={node.id}
          allNodeIds={allNodeIds}
          onRename={renameCurrentNode}
        />
        <div className="flex flex-col gap-2 border-l-2 border-border pl-3">
          {node.steps.map((s, sIdx) => (
            <PelagoPipelineStepEditor
              key={keyFor(s.id)}
              node={s}
              index={sIdx}
              total={node.steps.length}
              bots={bots}
              composerContext={composerContext}
              depth={depth + 1}
              allNodeIds={allNodeIds}
              insideLoop={insideLoop}
              onChange={(updated) =>
                onChange({ ...node, steps: node.steps.map((it, i) => (i === sIdx ? updated : it)) })
              }
              onMove={(delta) => onChange({ ...node, steps: reorderList(node.steps, sIdx, delta) })}
              onRemove={() =>
                node.steps.length > 1 &&
                onChange({ ...node, steps: node.steps.filter((_, i) => i !== sIdx) })
              }
            />
          ))}
        </div>
        <div className="pl-3">
          <PelagoPipelineAddChildMenu
            depth={depth}
            nextIndex={node.steps.length + 1}
            insideLoop={insideLoop}
            onAdd={(child) => onChange({ ...node, steps: [...node.steps, child] })}
          />
        </div>
      </div>
    )
  }

  const fallbackStepTitle = t('pelago.pipelines.defaultStepTitle', 'Step {{n}}', { n: index + 1 })
  const suggestedStepTitle = summarizePipelineStepPrompt(node.promptTemplate) || fallbackStepTitle
  const showPlaceholderOnly = !editingDefaultTitle && isDefaultPipelineStepTitle(node.title)

  return (
    <div className="flex min-w-0 flex-col gap-2.5 rounded-xl border bg-card p-3 shadow-xs">
      <div className="flex items-center gap-2">
        <Badge variant="outline">
          <span className="font-mono tabular-nums">{index + 1}</span>
        </Badge>
        <User className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <Input
          variant="name"
          density="compact"
          className="h-7 flex-1"
          value={showPlaceholderOnly ? '' : node.title}
          placeholder={suggestedStepTitle}
          onChange={(e) => {
            const nextTitle = e.target.value
            setEditingDefaultTitle(nextTitle.trim().length > 0)
            onChange({ ...node, title: nextTitle })
          }}
        />
        {headerControls}
      </div>
      <PelagoPipelineAgentStepFields
        node={node}
        bots={bots}
        idEditor={
          <PelagoPipelineNodeIdEditor
            nodeId={node.id}
            allNodeIds={allNodeIds}
            onRename={renameCurrentNode}
          />
        }
        onChange={onChange}
      />
    </div>
  )
}
