// 0-Token Conditional Branch condition editor extracted from PelagoPipelineAdvancedNodeFields.
import { useState } from 'react'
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
import type { PelagoPipelineBranchNode } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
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

function coerceValueForOp(nextOp: ZtcEventPredicateOp, currentValue: unknown): { value?: unknown } {
  if (nextOp === 'exists' || nextOp === '!exists') {
    return {}
  }
  if (nextOp === 'in' || nextOp === 'not_in') {
    if (Array.isArray(currentValue)) {
      return { value: currentValue }
    }
    return {
      value: currentValue === undefined || currentValue === '' ? [] : [currentValue]
    }
  }
  if (Array.isArray(currentValue)) {
    return { value: currentValue[0] }
  }
  return { value: currentValue }
}

export function PelagoPipelineBranchConditionFields({
  node,
  onChange
}: {
  node: PelagoPipelineBranchNode
  onChange: (next: PelagoPipelineBranchNode) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [draftValue, setDraftValue] = useState<string | null>(null)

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
          onClick={() => {
            setDraftValue(null)
            onChange({ ...node, when: { path: 'prev.risk', op: '=', value: 'high' } })
          }}
        >
          {t('pelago.pipelines.branchReplaceSingle', 'Replace with single rule')}
        </Button>
      </div>
    )
  }
  const cond = node.when
  const isUnaryOp = cond.op === 'exists' || cond.op === '!exists'
  const isListOp = cond.op === 'in' || cond.op === 'not_in'
  const displayedValue = draftValue ?? formatCondValue(cond.value)

  return (
    <div className="grid grid-cols-1 gap-2 rounded-lg border border-border/70 bg-muted/20 p-2 @lg:grid-cols-3">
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
                : { path: cond.path, op: nextOp, ...coerceValueForOp(nextOp, cond.value) }
            setDraftValue(null)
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
            value={displayedValue}
            placeholder={isListOp ? 'a, b, c' : 'high'}
            onFocus={() => setDraftValue(formatCondValue(cond.value))}
            onBlur={() => setDraftValue(null)}
            onChange={(e) => {
              const raw = e.target.value
              setDraftValue(raw)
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
