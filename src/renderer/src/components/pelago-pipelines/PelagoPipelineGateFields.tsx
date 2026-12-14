// 0-Token Quality Gate field editor with quick threshold presets (`grounding`, `json_path`, `shell`, `human_approval`).
import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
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
import type {
  PelagoPipelineGateSpec,
  PelagoPipelineGateStepNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  ZTC_EVENT_PREDICATE_OPS,
  type ZtcEventCondition,
  type ZtcEventConditionLeaf,
  type ZtcEventPredicateOp
} from '../../../../shared/ztc-events/ztc-event-types'

const GATE_KINDS: readonly PelagoPipelineGateSpec['kind'][] = ['grounding', 'json_path', 'shell', 'human_approval']
const GATE_ON_FAIL_MODES: readonly PelagoPipelineGateStepNode['onFail'][] = ['fail', 'pause', 'loop_continue']

const parseGateKind = (raw: string): PelagoPipelineGateSpec['kind'] =>
  GATE_KINDS.find((k) => k === raw) ?? 'grounding'
const parseOnFail = (raw: string): PelagoPipelineGateStepNode['onFail'] =>
  GATE_ON_FAIL_MODES.find((m) => m === raw) ?? 'pause'
const parsePredicateOp = (raw: string): ZtcEventPredicateOp =>
  ZTC_EVENT_PREDICATE_OPS.find((op) => op === raw) ?? '='

function extractPrimaryLeaf(
  gate: Extract<PelagoPipelineGateSpec, { kind: 'json_path' }>
): ZtcEventConditionLeaf {
  if ('path' in gate.condition) {
    return gate.condition
  }
  const list = 'all' in gate.condition ? gate.condition.all : gate.condition.any
  const first = list[0]
  if (first && 'path' in first) {
    return first
  }
  return { path: 'output.ok', op: '=', value: true }
}

/** Updates only the primary leaf in-place so sibling clauses inside compound `all`/`any` conditions are preserved. */
function updatePrimaryLeaf(
  condition: ZtcEventCondition,
  nextLeaf: ZtcEventConditionLeaf
): ZtcEventCondition {
  if ('all' in condition && Array.isArray(condition.all) && condition.all.length > 0) {
    return { all: [nextLeaf, ...condition.all.slice(1)] }
  }
  if ('any' in condition && Array.isArray(condition.any) && condition.any.length > 0) {
    return { any: [nextLeaf, ...condition.any.slice(1)] }
  }
  return nextLeaf
}

const parseScalarValue = (raw: string): string | number | boolean =>
  raw === 'true'
    ? true
    : raw === 'false'
      ? false
      : raw.trim() !== '' && Number.isFinite(Number(raw))
        ? Number(raw)
        : raw

const parseRequiredKeys = (raw: string): string[] =>
  raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)

export function PelagoPipelineGateFields({
  node,
  insideLoop,
  onChange
}: {
  node: PelagoPipelineGateStepNode
  insideLoop: boolean
  onChange: (next: PelagoPipelineGateStepNode) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { gate } = node
  const [reqKeysDraft, setReqKeysDraft] = useState<string | null>(null)

  const applyPreset = (
    preset: 'grounding90' | 'zeroUngrounded' | 'score90' | 'okTrue' | 'approval'
  ) => {
    if (preset === 'grounding90') {
      onChange({
        ...node,
        title: t('pelago.pipelines.presetGrounding90', '0-Token Grounding >= 90%'),
        gate: { kind: 'grounding', minGroundingRate: 0.9, requireSchemaValid: true },
        onFail: insideLoop ? 'loop_continue' : 'pause'
      })
    } else if (preset === 'zeroUngrounded') {
      onChange({
        ...node,
        title: t('pelago.pipelines.presetZeroUngrounded', '0-Token Zero Ungrounded Claims'),
        gate: {
          kind: 'grounding',
          minGroundingRate: 1,
          maxUngroundedCount: 0,
          requireSchemaValid: true,
          requiredVerdict: 'verified'
        },
        onFail: insideLoop ? 'loop_continue' : 'fail'
      })
    } else if (preset === 'score90') {
      onChange({
        ...node,
        title: t('pelago.pipelines.presetScore90', '0-Token Score >= 90'),
        gate: { kind: 'json_path', condition: { path: 'output.score', op: '>=', value: 90 } },
        onFail: insideLoop ? 'loop_continue' : 'fail'
      })
    } else if (preset === 'okTrue') {
      onChange({
        ...node,
        title: t('pelago.pipelines.presetOkTrue', '0-Token output.ok = true'),
        gate: { kind: 'json_path', condition: { path: 'output.ok', op: '=', value: true } },
        onFail: insideLoop ? 'loop_continue' : 'fail'
      })
    } else {
      onChange({
        ...node,
        title: t('pelago.pipelines.presetApproval', 'Founder Approval Gate'),
        gate: {
          kind: 'human_approval',
          title: t('pelago.pipelines.approvalTitleDefault', 'Approve before continuing'),
          promptTemplate: '{{prev.summary}}'
        },
        onFail: 'pause'
      })
    }
  }

  const switchGateKind = (kind: PelagoPipelineGateSpec['kind']) => {
    if (kind === 'grounding') {
      onChange({ ...node, gate: { kind: 'grounding', minGroundingRate: 0.9, requireSchemaValid: true } })
    } else if (kind === 'json_path') {
      onChange({ ...node, gate: { kind: 'json_path', condition: { path: 'output.ok', op: '=', value: true } } })
    } else if (kind === 'shell') {
      onChange({ ...node, gate: { kind: 'shell', command: 'echo ok', expectedExitCode: 0 } })
    } else {
      onChange({
        ...node,
        gate: {
          kind: 'human_approval',
          title: t('pelago.pipelines.approvalSignoffDefault', 'Owner sign-off'),
          promptTemplate: '{{prev.summary}}'
        },
        onFail: 'pause'
      })
    }
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-dashed border-primary/40 bg-muted/20 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <ShieldCheck className="size-3.5 text-primary" aria-hidden />
          <Badge variant="secondary">
            <span>{t('pelago.pipelines.zeroTokenGateBadge', '0-Token Gate')}</span>
          </Badge>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button size="xs" variant="ghost" onClick={() => applyPreset('grounding90')}>
            {t('pelago.pipelines.quickGrounding90', 'Grounding >= 90%')}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => applyPreset('zeroUngrounded')}>
            {t('pelago.pipelines.quickZeroUngrounded', '0 Ungrounded')}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => applyPreset('score90')}>
            {t('pelago.pipelines.quickScore90', 'Score >= 90')}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => applyPreset('approval')}>
            {t('pelago.pipelines.quickApproval', 'Human Approval')}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-3xs font-medium text-muted-foreground">
            {t('pelago.pipelines.gateKindLabel', 'Gate Type')}
          </span>
          <Select value={gate.kind} onValueChange={(val) => switchGateKind(parseGateKind(val))}>
            <SelectTrigger size="sm" density="compact" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="grounding">
                {t('pelago.pipelines.gateGrounding', 'Source Grounding (VerifiedArtifact)')}
              </SelectItem>
              <SelectItem value="json_path">
                {t('pelago.pipelines.gateJsonPath', 'JSON / Schema Condition')}
              </SelectItem>
              <SelectItem value="human_approval">
                {t('pelago.pipelines.gateHumanApproval', 'Human Approval (Desktop + IM)')}
              </SelectItem>
              <SelectItem value="shell">
                {t('pelago.pipelines.gateShell', 'Shell Command Precheck')}
              </SelectItem>
            </SelectContent>
          </Select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-3xs font-medium text-muted-foreground">
            {t('pelago.pipelines.gateOnFailLabel', 'On Fail')}
          </span>
          <Select
            value={node.onFail}
            onValueChange={(val) => onChange({ ...node, onFail: parseOnFail(val) })}
          >
            <SelectTrigger size="sm" density="compact" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {insideLoop || node.onFail === 'loop_continue' ? (
                <SelectItem value="loop_continue">
                  {t('pelago.pipelines.onFailLoop', 'Loop Back (Maker-Checker Rework)')}
                </SelectItem>
              ) : null}
              <SelectItem value="pause">
                {t('pelago.pipelines.onFailPause', 'Pause & Escalate (input-required)')}
              </SelectItem>
              <SelectItem value="fail">
                {t('pelago.pipelines.onFailStop', 'Stop & Fail Run')}
              </SelectItem>
            </SelectContent>
          </Select>
        </label>
      </div>

      {gate.kind === 'grounding' ? (
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-3xs text-muted-foreground">
              {t('pelago.pipelines.minGroundingRate', 'Min Grounding Rate (0–1)')}
            </span>
            <Input
              density="compact"
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={gate.minGroundingRate ?? 0.9}
              onChange={(e) =>
                onChange({
                  ...node,
                  gate: {
                    ...gate,
                    minGroundingRate: Math.max(0, Math.min(1, Number(e.target.value) || 0))
                  }
                })
              }
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-3xs text-muted-foreground">
              {t('pelago.pipelines.maxUngrounded', 'Max Ungrounded Claims')}
            </span>
            <Input
              density="compact"
              type="number"
              min={0}
              max={500}
              value={gate.maxUngroundedCount ?? 0}
              onChange={(e) =>
                onChange({
                  ...node,
                  gate: {
                    ...gate,
                    maxUngroundedCount: Math.max(0, Math.round(Number(e.target.value) || 0))
                  }
                })
              }
            />
          </label>
        </div>
      ) : gate.kind === 'json_path' ? (
        (() => {
          const leaf = extractPrimaryLeaf(gate)
          const isUnary = leaf.op === 'exists' || leaf.op === '!exists'
          const isListOp = leaf.op === 'in' || leaf.op === 'not_in'
          const displayVal = Array.isArray(leaf.value)
            ? leaf.value.join(', ')
            : leaf.value === undefined
              ? ''
              : String(leaf.value)
          const requiredKeysText = reqKeysDraft ?? (gate.requiredKeys ?? []).join(', ')
          return (
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_5.5rem_minmax(0,1fr)]">
                <Input
                  variant="code"
                  density="compact"
                  value={leaf.path}
                  placeholder="output.score"
                  onChange={(e) =>
                    onChange({
                      ...node,
                      gate: { ...gate, condition: updatePrimaryLeaf(gate.condition, { ...leaf, path: e.target.value }) }
                    })
                  }
                />
                <Select
                  value={leaf.op}
                  onValueChange={(op) => {
                    const parsedOp = parsePredicateOp(op)
                    const nextLeaf: ZtcEventConditionLeaf =
                      parsedOp === 'exists' || parsedOp === '!exists'
                        ? { path: leaf.path, op: parsedOp }
                        : { ...leaf, op: parsedOp }
                    onChange({
                      ...node,
                      gate: { ...gate, condition: updatePrimaryLeaf(gate.condition, nextLeaf) }
                    })
                  }}
                >
                  <SelectTrigger size="sm" density="compact" className="w-full">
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
                {isUnary ? null : (
                  <Input
                    variant="code"
                    density="compact"
                    value={displayVal}
                    placeholder={isListOp ? 'ok, verified' : '90'}
                    onChange={(e) => {
                      const raw = e.target.value
                      const val = isListOp
                        ? parseRequiredKeys(raw).map(parseScalarValue)
                        : parseScalarValue(raw)
                      onChange({
                        ...node,
                        gate: { ...gate, condition: updatePrimaryLeaf(gate.condition, { ...leaf, value: val }) }
                      })
                    }}
                  />
                )}
              </div>
              <label className="flex flex-col gap-1">
                <span className="text-3xs text-muted-foreground">
                  {t(
                    'pelago.pipelines.requiredKeysLabel',
                    'Required JSON keys (comma-separated, optional)'
                  )}
                </span>
                <Input
                  variant="code"
                  density="compact"
                  value={requiredKeysText}
                  placeholder="prev.summary, prev.keyPoints"
                  onBlur={() => setReqKeysDraft(null)}
                  onChange={(e) => {
                    const raw = e.target.value
                    setReqKeysDraft(raw)
                    const keys = parseRequiredKeys(raw)
                    onChange({
                      ...node,
                      gate: { ...gate, requiredKeys: keys.length > 0 ? keys : undefined }
                    })
                  }}
                />
              </label>
            </div>
          )
        })()
      ) : gate.kind === 'shell' ? (
        <div className="flex flex-col gap-1.5">
          <Input
            variant="code"
            density="compact"
            value={gate.command}
            placeholder="pnpm test --run"
            onChange={(e) => onChange({ ...node, gate: { ...gate, command: e.target.value } })}
          />
          <p className="text-3xs text-muted-foreground">
            {t(
              'pelago.pipelines.shellGateGovernanceNote',
              'Shell gates require Owner approval under Governance Mode A and stay disabled on snapshot import by default.'
            )}
          </p>
        </div>
      ) : (
        <Input
          density="compact"
          value={gate.title}
          placeholder={t('pelago.pipelines.approvalTitlePlaceholder', 'Approval prompt title')}
          onChange={(e) => onChange({ ...node, gate: { ...gate, title: e.target.value } })}
        />
      )}
    </div>
  )
}
