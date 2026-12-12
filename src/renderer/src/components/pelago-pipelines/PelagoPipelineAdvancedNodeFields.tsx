// Field editors for v0.1.8 advanced SOP nodes: Conditional Branch, Subpipeline, and Remote A2A Step.
import { Globe, Layers } from 'lucide-react'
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
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type {
  PelagoPipelineBranchNode,
  PelagoPipelineRemoteAgentStepNode,
  PelagoPipelineSubpipelineNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type {
  ZtcEventCondition,
  ZtcEventPredicateOp
} from '../../../../shared/ztc-events/ztc-event-types'
import { ZTC_EVENT_PREDICATE_OPS } from '../../../../shared/ztc-events/ztc-event-types'

function parsePredicateOp(raw: string): ZtcEventPredicateOp {
  return ZTC_EVENT_PREDICATE_OPS.find((op) => op === raw) ?? '='
}

function formatCondValue(val: unknown): string {
  if (val === undefined || val === null) {
    return ''
  }
  return Array.isArray(val) ? val.map(String).join(', ') : String(val)
}

function parseScalar(raw: string): string | number | boolean {
  if (raw === 'true') {
    return true
  }
  if (raw === 'false') {
    return false
  }
  return /^-?\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : raw
}

export function PelagoPipelineBranchConditionFields({
  node,
  onChange
}: {
  node: PelagoPipelineBranchNode
  onChange: (next: PelagoPipelineBranchNode) => void
}): React.JSX.Element {
  const t = useTranslate()
  if (!('path' in node.when)) {
    const kindLabel =
      'all' in node.when ? `ALL (${node.when.all.length})` : `ANY (${node.when.any.length})`
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 px-2.5 py-2 text-3xs">
        <span className="text-muted-foreground">
          {t('pelago.pipelines.branchCompoundSummary', 'Compound condition preserved: {{kind}}', {
            kind: kindLabel
          })}
        </span>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => onChange({ ...node, when: { path: 'prev.risk', op: '=', value: 'high' } })}
        >
          {t('pelago.pipelines.branchReplaceSingle', 'Replace with single rule')}
        </Button>
      </div>
    )
  }
  const cond = node.when
  const isUnaryOp = cond.op === 'exists' || cond.op === '!exists'
  const isListOp = cond.op === 'in' || cond.op === 'not_in'
  return (
    <div className="grid grid-cols-1 gap-2 rounded-lg border border-border/70 bg-muted/20 p-2 sm:grid-cols-3">
      <label className="flex flex-col gap-1">
        <span className="text-3xs text-muted-foreground">
          {t('pelago.pipelines.branchPathLabel', 'Condition Path (0-Token)')}
        </span>
        <Input
          variant="code"
          density="compact"
          value={cond.path}
          placeholder="prev.risk"
          onChange={(e) => onChange({ ...node, when: { ...cond, path: e.target.value } })}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-3xs text-muted-foreground">
          {t('pelago.pipelines.branchOpLabel', 'Operator')}
        </span>
        <Select
          value={cond.op}
          onValueChange={(v) => {
            const nextOp = parsePredicateOp(v)
            const nextCond: ZtcEventCondition =
              nextOp === 'exists' || nextOp === '!exists'
                ? { path: cond.path, op: nextOp }
                : { ...cond, op: nextOp }
            onChange({ ...node, when: nextCond })
          }}
        >
          <SelectTrigger size="sm" density="compact" className="h-7">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ZTC_EVENT_PREDICATE_OPS.map((op) => (
              <SelectItem key={op} value={op}>
                {op}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>
      {isUnaryOp ? null : (
        <label className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t('pelago.pipelines.branchValueLabel', 'Value')}
          </span>
          <Input
            variant="code"
            density="compact"
            value={formatCondValue(cond.value)}
            placeholder={isListOp ? 'a, b, c' : 'high'}
            onChange={(e) => {
              const raw = e.target.value
              if (isListOp) {
                const list = raw
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean)
                  .map(parseScalar)
                onChange({ ...node, when: { ...cond, value: list } })
                return
              }
              const parsed = raw === '' ? undefined : parseScalar(raw)
              onChange({ ...node, when: { ...cond, value: parsed } })
            }}
          />
        </label>
      )}
    </div>
  )
}

export function PelagoPipelineSubpipelineCard({
  node,
  index,
  headerControls,
  onChange
}: {
  node: PelagoPipelineSubpipelineNode
  index: number
  headerControls: React.ReactNode
  onChange: (next: PelagoPipelineSubpipelineNode) => void
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-xs">
      <div className="flex items-center gap-2">
        <Badge variant="outline">
          <span className="font-mono tabular-nums">{index + 1}</span>
        </Badge>
        <Layers className="size-3.5 shrink-0 text-primary" aria-hidden />
        <Input
          variant="name"
          density="compact"
          className="h-7 flex-1"
          value={node.title}
          onChange={(e) => onChange({ ...node, title: e.target.value })}
        />
        {headerControls}
      </div>
      <PelagoPipelineSubpipelineFields node={node} onChange={onChange} />
    </div>
  )
}

export function PelagoPipelineRemoteStepCard({
  node,
  index,
  headerControls,
  onChange
}: {
  node: PelagoPipelineRemoteAgentStepNode
  index: number
  headerControls: React.ReactNode
  onChange: (next: PelagoPipelineRemoteAgentStepNode) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-primary/30 bg-card p-3 shadow-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">
          <span className="font-mono tabular-nums">{index + 1}</span>
        </Badge>
        <Globe className="size-3.5 shrink-0 text-primary" aria-hidden />
        <Input
          variant="name"
          density="compact"
          className="h-7 min-w-36 flex-1"
          value={node.title}
          onChange={(e) => onChange({ ...node, title: e.target.value })}
        />
        <Badge variant="secondary">
          <span>{t('pelago.pipelines.remoteA2aBadge', 'Remote A2A')}</span>
        </Badge>
        {headerControls}
      </div>
      <PelagoPipelineRemoteStepFields node={node} onChange={onChange} />
    </div>
  )
}

export function PelagoPipelineSubpipelineFields({
  node,
  onChange
}: {
  node: PelagoPipelineSubpipelineNode
  onChange: (next: PelagoPipelineSubpipelineNode) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <label className="flex flex-col gap-1">
        <span className="text-3xs text-muted-foreground">
          {t('pelago.pipelines.subpipelineIdLabel', 'Target Pipeline ID')}
        </span>
        <Input
          variant="code"
          density="compact"
          value={node.pipelineId}
          placeholder="pipe_..."
          onChange={(e) => onChange({ ...node, pipelineId: e.target.value })}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-3xs text-muted-foreground">
          {t('pelago.pipelines.outputKeyLabel', 'Save Output As State Key (optional)')}
        </span>
        <Input
          variant="code"
          density="compact"
          value={node.outputKey ?? ''}
          placeholder="childResult"
          onChange={(e) => onChange({ ...node, outputKey: e.target.value.trim() || undefined })}
        />
      </label>
      <label className="flex items-center gap-2 text-2xs text-foreground sm:col-span-2">
        <Switch
          checked={node.inheritWorktree !== false}
          onCheckedChange={(checked) => onChange({ ...node, inheritWorktree: checked })}
        />
        <span>{t('pelago.pipelines.subpipelineInheritWorktree', 'Inherit parent worktree')}</span>
      </label>
    </div>
  )
}

export function PelagoPipelineRemoteStepFields({
  node,
  onChange
}: {
  node: PelagoPipelineRemoteAgentStepNode
  onChange: (next: PelagoPipelineRemoteAgentStepNode) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t('pelago.pipelines.remotePeerIdLabel', 'Registered A2A Peer ID')}
          </span>
          <Input
            variant="code"
            density="compact"
            value={node.peerId}
            placeholder="a2apeer_..."
            onChange={(e) => onChange({ ...node, peerId: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t('pelago.pipelines.remoteSkillIdLabel', 'Remote Skill ID (optional)')}
          </span>
          <Input
            variant="code"
            density="compact"
            value={node.skillId ?? ''}
            placeholder="skill-audit"
            onChange={(e) => onChange({ ...node, skillId: e.target.value.trim() || undefined })}
          />
        </label>
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-3xs text-muted-foreground">
          {t('pelago.pipelines.remotePromptLabel', 'Prompt Template Sent to Remote Peer')}
        </span>
        <Textarea
          rows={2}
          className="text-xs"
          value={node.promptTemplate}
          onChange={(e) => onChange({ ...node, promptTemplate: e.target.value })}
        />
      </label>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t(
              'pelago.pipelines.remoteVerifySourceLabel',
              'Local Source Path for 0-Token Grounding (optional)'
            )}
          </span>
          <Input
            variant="code"
            density="compact"
            value={node.verifyAgainstSourcePathTemplate ?? ''}
            placeholder="{{input.sourceFile}}"
            onChange={(e) =>
              onChange({
                ...node,
                verifyAgainstSourcePathTemplate: e.target.value || undefined
              })
            }
            onBlur={(e) =>
              onChange({
                ...node,
                verifyAgainstSourcePathTemplate: e.target.value.trim() || undefined
              })
            }
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t('pelago.pipelines.outputKeyLabel', 'Save Output As State Key (optional)')}
          </span>
          <Input
            variant="code"
            density="compact"
            value={node.outputKey ?? ''}
            placeholder="partnerAudit"
            onChange={(e) => onChange({ ...node, outputKey: e.target.value.trim() || undefined })}
          />
        </label>
      </div>
    </div>
  )
}
