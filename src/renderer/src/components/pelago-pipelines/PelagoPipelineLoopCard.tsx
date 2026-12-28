// Maker-Checker Loop card editor with maxIterations, onExhausted, and escalateBotTarget selector.
import { Plus, RefreshCw, ShieldCheck } from 'lucide-react'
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
import {
  PELAGO_MAX_AST_NESTING,
  type PelagoPipelineLoopNode,
  type PelagoPipelineNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  PelagoPipelineAddChildMenu,
  PelagoPipelineNodeIdEditor
} from './PelagoPipelineNodeControls'
import {
  createDefaultAgentStep,
  nextPelagoNodeId,
  parseExhaustMode,
  reorderList
} from './pelago-pipeline-step-helpers'

const INHERIT_ESCALATE_TARGET = '__inherit__'

export function PelagoPipelineLoopCard({
  node,
  index,
  bots,
  depth = 1,
  allNodeIds,
  headerControls,
  onRenameId,
  onChange,
  renderChild
}: {
  node: PelagoPipelineLoopNode
  index: number
  bots: readonly Bot[]
  depth?: number
  allNodeIds?: ReadonlySet<string>
  headerControls: React.ReactNode
  onRenameId?: (nextId: string) => void
  onChange: (next: PelagoPipelineLoopNode) => void
  renderChild: (
    child: PelagoPipelineNode,
    childIdx: number,
    childTotal: number,
    callbacks: {
      onChange: (updated: PelagoPipelineNode) => void
      onMove: (delta: -1 | 1) => void
      onRemove: () => void
    }
  ) => React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const canAddLeaf = depth < PELAGO_MAX_AST_NESTING

  return (
    <div className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] p-3 shadow-xs">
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
          onValueChange={(v) => {
            const nextMode = parseExhaustMode(v)
            onChange({
              ...node,
              onExhausted: nextMode,
              ...(nextMode !== 'escalate' ? { escalateBotTarget: undefined } : {})
            })
          }}
        >
          <SelectTrigger size="sm" density="compact" className="h-7 min-w-36 w-auto">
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
      <PelagoPipelineNodeIdEditor
        nodeId={node.id}
        allNodeIds={allNodeIds}
        onRename={(id) => (onRenameId ? onRenameId(id) : onChange({ ...node, id }))}
      />

      {node.onExhausted === 'escalate' ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border/60 bg-background/70 px-2.5 py-1.5">
          <span className="text-3xs font-medium text-muted-foreground">
            {t('pelago.pipelines.escalateTargetLabel', 'Escalate To:')}
          </span>
          <Select
            value={node.escalateBotTarget ?? INHERIT_ESCALATE_TARGET}
            onValueChange={(val) =>
              onChange({
                ...node,
                escalateBotTarget: val === INHERIT_ESCALATE_TARGET ? undefined : val
              })
            }
          >
            <SelectTrigger
              size="sm"
              density="compact"
              className="h-7 w-full max-w-56"
              aria-label={t('pelago.pipelines.escalateTargetLabel', 'Escalate To:')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={INHERIT_ESCALATE_TARGET}>
                {t('pelago.pipelines.escalateTargetDefault', 'Owner / Default Escalation')}
              </SelectItem>
              <SelectItem value="$chief">
                {t('pelago.pipelines.targetChief', 'Chief of Staff')}
              </SelectItem>
              <SelectItem value="$manager">
                {t('pelago.pipelines.targetManager', '$manager (Manager)')}
              </SelectItem>
              {bots.map((bot) => (
                <SelectItem key={bot.id} value={bot.id}>
                  {bot.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}

      <div className="flex flex-col gap-2 border-l-2 border-[var(--status-warning-border)] pl-3">
        {node.body.map((child, cIdx) =>
          renderChild(child, cIdx, node.body.length, {
            onChange: (updated) =>
              onChange({
                ...node,
                body: node.body.map((item, idx) => (idx === cIdx ? updated : item))
              }),
            onMove: (delta) => onChange({ ...node, body: reorderList(node.body, cIdx, delta) }),
            onRemove: () =>
              node.body.length > 1 &&
              onChange({ ...node, body: node.body.filter((_, idx) => idx !== cIdx) })
          })
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pl-3">
        <Button
          size="xs"
          variant="outline"
          disabled={!canAddLeaf}
          onClick={() =>
            onChange({
              ...node,
              body: [...node.body, createDefaultAgentStep(node.body.length + 1, '$chief', t)]
            })
          }
        >
          <Plus className="size-3" aria-hidden />
          {t('pelago.pipelines.addLoopStep', 'Add Step')}
        </Button>
        <Button
          size="xs"
          variant="outline"
          disabled={!canAddLeaf}
          onClick={() =>
            onChange({
              ...node,
              body: [
                ...node.body,
                {
                  id: nextPelagoNodeId('gate'),
                  kind: 'gate_step',
                  title: t(
                    'pelago.pipelines.presetGrounding90',
                    'At least 90% of conclusions have a source'
                  ),
                  gate: { kind: 'grounding', minGroundingRate: 0.9, requireSchemaValid: true },
                  onFail: 'loop_continue'
                }
              ]
            })
          }
        >
          <ShieldCheck className="size-3" aria-hidden />
          {t('pelago.pipelines.addLoopGate', 'Add check')}
        </Button>
        <PelagoPipelineAddChildMenu
          depth={depth}
          nextIndex={node.body.length + 1}
          insideLoop
          label={t('pelago.pipelines.addNestedNode', 'Add Nested…')}
          variant="ghost"
          onAdd={(child) => onChange({ ...node, body: [...node.body, child] })}
        />
      </div>
    </div>
  )
}
