// Connected Vertical Step Spine editors for Agent Step, Parallel Fan-Out, Maker-Checker Loop, and Gate nodes.
import {
  ArrowDown,
  ArrowUp,
  GitFork,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  User
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoPipelineNode } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  PelagoPipelineRemoteStepCard,
  PelagoPipelineSubpipelineCard,
  type PelagoPipelineComposerContext
} from './PelagoPipelineAdvancedNodeFields'
import { PelagoPipelineAgentStepFields } from './PelagoPipelineAgentStepFields'
import { PelagoPipelineBranchCard } from './PelagoPipelineBranchCard'
import { PelagoPipelineGateFields } from './PelagoPipelineGateFields'
import {
  createDefaultAgentStep,
  nextPelagoNodeId,
  parseExhaustMode,
  reorderList
} from './pelago-pipeline-step-helpers'

export { createDefaultAgentStep, nextPelagoNodeId } from './pelago-pipeline-step-helpers'

export function PelagoPipelineStepEditor({
  node,
  index,
  total,
  bots,
  composerContext,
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
  insideLoop?: boolean
  canRemove?: boolean
  onChange: (next: PelagoPipelineNode) => void
  onMove?: (delta: -1 | 1) => void
  onRemove: () => void
}): React.JSX.Element {
  const t = useTranslate()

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
      <div className="flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-xs">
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
        <PelagoPipelineGateFields node={node} insideLoop={insideLoop} onChange={onChange} />
      </div>
    )
  }

  if (node.kind === 'parallel') {
    return (
      <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-3 shadow-xs">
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
              {t('pelago.pipelines.parallelBarrierBadge', 'Parallel Fan-Out · 0-Token Join')}
            </span>
          </Badge>
          {headerControls}
        </div>
        <div className="grid grid-cols-1 gap-2 @xl:grid-cols-2">
          {node.branches.map((branch, bIdx) => (
            <PelagoPipelineStepEditor
              key={branch.id}
              node={branch}
              index={bIdx}
              total={node.branches.length}
              bots={bots}
              composerContext={composerContext}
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
        {node.branches.length < 5 ? (
          <Button
            size="xs"
            variant="outline"
            className="self-start"
            onClick={() =>
              onChange({
                ...node,
                branches: [...node.branches, createDefaultAgentStep(node.branches.length + 1)]
              })
            }
          >
            <Plus className="size-3" aria-hidden />
            {t('pelago.pipelines.addBranch', 'Add Branch')}
          </Button>
        ) : null}
      </div>
    )
  }

  if (node.kind === 'loop') {
    return (
      <div className="flex flex-col gap-2.5 rounded-xl border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] p-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">
            <span className="font-mono tabular-nums">{index + 1}</span>
          </Badge>
          <RefreshCw className="size-3.5 shrink-0 text-foreground" aria-hidden />
          <Input
            variant="name"
            density="compact"
            className="h-7 min-w-36 flex-1"
            value={node.title}
            onChange={(e) => onChange({ ...node, title: e.target.value })}
          />
          <label className="flex items-center gap-1 text-3xs text-muted-foreground">
            <span>{t('pelago.pipelines.maxRevisions', 'Max')}</span>
            <Input
              density="compact"
              type="number"
              min={1}
              max={10}
              className="h-7 w-14 text-center"
              value={node.maxIterations}
              onChange={(e) =>
                onChange({
                  ...node,
                  maxIterations: Math.max(1, Math.min(10, Math.round(Number(e.target.value) || 1)))
                })
              }
            />
          </label>
          <Select
            value={node.onExhausted}
            onValueChange={(v) => onChange({ ...node, onExhausted: parseExhaustMode(v) })}
          >
            <SelectTrigger size="sm" density="compact" className="h-7 w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="escalate">
                {t('pelago.pipelines.exhaustEscalate', 'Escalate')}
              </SelectItem>
              <SelectItem value="fail">{t('pelago.pipelines.exhaustFail', 'Fail')}</SelectItem>
              <SelectItem value="accept_last">
                {t('pelago.pipelines.exhaustAcceptLast', 'Accept Last')}
              </SelectItem>
            </SelectContent>
          </Select>
          {headerControls}
        </div>
        <div className="flex flex-col gap-2 border-l-2 border-[var(--status-warning-border)] pl-3">
          {node.body.map((child, cIdx) => (
            <PelagoPipelineStepEditor
              key={child.id}
              node={child}
              index={cIdx}
              total={node.body.length}
              bots={bots}
              composerContext={composerContext}
              insideLoop
              onChange={(updated) =>
                onChange({
                  ...node,
                  body: node.body.map((item, idx) => (idx === cIdx ? updated : item))
                })
              }
              onMove={(delta) => onChange({ ...node, body: reorderList(node.body, cIdx, delta) })}
              onRemove={() =>
                node.body.length > 1 &&
                onChange({ ...node, body: node.body.filter((_, idx) => idx !== cIdx) })
              }
            />
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 pl-3">
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              onChange({
                ...node,
                body: [...node.body, createDefaultAgentStep(node.body.length + 1)]
              })
            }
          >
            <Plus className="size-3" aria-hidden />
            {t('pelago.pipelines.addLoopStep', 'Add Step')}
          </Button>
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              onChange({
                ...node,
                body: [
                  ...node.body,
                  {
                    id: nextPelagoNodeId('gate'),
                    kind: 'gate_step',
                    title: t('pelago.pipelines.presetGrounding90', '0-Token Grounding >= 90%'),
                    gate: { kind: 'grounding', minGroundingRate: 0.9, requireSchemaValid: true },
                    onFail: 'loop_continue'
                  }
                ]
              })
            }
          >
            <ShieldCheck className="size-3" aria-hidden />
            {t('pelago.pipelines.addLoopGate', 'Add 0-Token Gate')}
          </Button>
        </div>
      </div>
    )
  }

  if (node.kind === 'branch') {
    return (
      <PelagoPipelineBranchCard
        node={node}
        index={index}
        headerControls={headerControls}
        createDefaultStep={createDefaultAgentStep}
        onChange={onChange}
        renderChild={(child, cIdx, childTotal, cb) => (
          <PelagoPipelineStepEditor
            key={child.id}
            node={child}
            index={cIdx}
            total={childTotal}
            bots={bots}
            composerContext={composerContext}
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
        headerControls={headerControls}
        composerContext={composerContext}
        onChange={onChange}
      />
    )
  }

  if (node.kind === 'sequence') {
    return (
      <div className="flex flex-col gap-2 rounded-xl border bg-card p-3">
        {node.steps.map((s, sIdx) => (
          <PelagoPipelineStepEditor
            key={s.id}
            node={s}
            index={sIdx}
            total={node.steps.length}
            bots={bots}
            composerContext={composerContext}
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
    )
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border bg-card p-3 shadow-xs">
      <div className="flex items-center gap-2">
        <Badge variant="outline">
          <span className="font-mono tabular-nums">{index + 1}</span>
        </Badge>
        <User className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <Input
          variant="name"
          density="compact"
          className="h-7 flex-1"
          value={node.title}
          onChange={(e) => onChange({ ...node, title: e.target.value })}
        />
        {headerControls}
      </div>
      <PelagoPipelineAgentStepFields node={node} bots={bots} onChange={onChange} />
    </div>
  )
}
