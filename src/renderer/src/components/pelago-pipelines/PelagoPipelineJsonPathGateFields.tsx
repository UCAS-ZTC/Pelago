// Compound JSON-Path condition editor (all/any multi-clause + requiredKeys) for 0-Token Gates.
import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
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

type JsonPathGate = Extract<PelagoPipelineGateSpec, { kind: 'json_path' }>

const parsePredicateOp = (raw: string): ZtcEventPredicateOp =>
  ZTC_EVENT_PREDICATE_OPS.find((op) => op === raw) ?? '='

const parseScalarValue = (raw: string): string | number | boolean =>
  raw === 'true'
    ? true
    : raw === 'false'
      ? false
      : raw.trim() !== '' && Number.isFinite(Number(raw))
        ? Number(raw)
        : raw

const parseCommaList = (raw: string): string[] =>
  raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)

type JsonPathClause =
  | ZtcEventConditionLeaf
  | { all?: ZtcEventConditionLeaf[]; any?: ZtcEventConditionLeaf[] }

type ConditionClausesView = {
  readonly combinator: 'all' | 'any'
  readonly clauses: readonly JsonPathClause[]
}

function decomposeCondition(condition: ZtcEventCondition): ConditionClausesView {
  if ('all' in condition && Array.isArray(condition.all) && condition.all.length > 0) {
    return { combinator: 'all', clauses: condition.all }
  }
  if ('any' in condition && Array.isArray(condition.any) && condition.any.length > 0) {
    return { combinator: 'any', clauses: condition.any }
  }
  return { combinator: 'all', clauses: 'path' in condition ? [condition] : [] }
}

function recomposeCondition(
  combinator: 'all' | 'any',
  clauses: readonly JsonPathClause[]
): ZtcEventCondition {
  if (clauses.length === 0) {
    return { path: 'output.ok', op: '=', value: true }
  }
  if (clauses.length === 1) {
    const only = clauses[0]!
    if ('path' in only) {
      return only
    }
    if (Array.isArray(only.any)) {
      return { any: only.any }
    }
    return { all: only.all ?? [] }
  }
  return combinator === 'any' ? { any: [...clauses] } : { all: [...clauses] }
}

function formatLeafValue(value: ZtcEventConditionLeaf['value']): string {
  if (Array.isArray(value)) {
    return value.join(', ')
  }
  return value === undefined ? '' : String(value)
}

// Changing only the operator must produce the same value as typing into its field.
// In particular the evaluator rejects a scalar for "in" and numbers for "matches".
export function parseGateOperand(op: ZtcEventPredicateOp, raw: string): unknown {
  if (op === 'in' || op === 'not_in') {
    return parseCommaList(raw).map(parseScalarValue)
  }
  if (op === 'startsWith' || op === 'matches' || op === 'contains') {
    return raw
  }
  return parseScalarValue(raw)
}

export function PelagoPipelineJsonPathGateFields({
  node,
  gate,
  onChange
}: {
  node: PelagoPipelineGateStepNode
  gate: JsonPathGate
  onChange: (next: PelagoPipelineGateStepNode) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [reqKeysDraft, setReqKeysDraft] = useState<string | null>(null)
  const [valueDrafts, setValueDrafts] = useState<Record<number, string>>({})
  const { combinator, clauses } = decomposeCondition(gate.condition)
  // Preserve each surviving input's DOM identity when a preceding row is removed.
  const [rowKeys, setRowKeys] = useState(() =>
    Array.from({ length: Math.max(12, clauses.length) }, (_, i) => `condition-${i}`)
  )
  const requiredKeysText = reqKeysDraft ?? (gate.requiredKeys ?? []).join(', ')

  const clearValueDraft = (idx: number) => {
    setValueDrafts((prev) => {
      if (!(idx in prev)) {
        return prev
      }
      const next = { ...prev }
      delete next[idx]
      return next
    })
  }

  const clearAllValueDrafts = () => setValueDrafts({})

  const commitClauses = (
    nextCombinator: 'all' | 'any',
    nextClauses: readonly JsonPathClause[]
  ) => {
    onChange({
      ...node,
      gate: { ...gate, condition: recomposeCondition(nextCombinator, nextClauses) }
    })
  }

  const updateClause = (idx: number, nextLeaf: ZtcEventConditionLeaf) => {
    commitClauses(
      combinator,
      clauses.map((c, i) => (i === idx ? nextLeaf : c))
    )
  }

  const addClause = () => {
    clearAllValueDrafts()
    commitClauses(combinator, [...clauses, { path: 'output.ok', op: '=', value: true }])
  }

  const removeClause = (idx: number) => {
    if (clauses.length <= 1) {
      return
    }
    clearAllValueDrafts()
    setRowKeys((keys) => {
      const removed = keys[idx] ?? `condition-extra-${Date.now()}-${idx}`
      return [...keys.filter((_, i) => i !== idx), removed]
    })
    commitClauses(
      combinator,
      clauses.filter((_, i) => i !== idx)
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1">
          {clauses.length > 1 ? (
            <>
              <span className="text-3xs text-muted-foreground">
                {t('pelago.pipelines.jsonPathCombinator', 'Match:')}
              </span>
              <Button
                type="button"
                size="xs"
                variant={combinator === 'all' ? 'secondary' : 'outline'}
                onClick={() => commitClauses('all', clauses)}
              >
                {t('pelago.pipelines.jsonPathAll', 'ALL (AND)')}
              </Button>
              <Button
                type="button"
                size="xs"
                variant={combinator === 'any' ? 'secondary' : 'outline'}
                onClick={() => commitClauses('any', clauses)}
              >
                {t('pelago.pipelines.jsonPathAny', 'ANY (OR)')}
              </Button>
            </>
          ) : (
            <span className="text-3xs text-muted-foreground">
              {t('pelago.pipelines.jsonPathConditionsLabel', 'Conditions')}
            </span>
          )}
        </div>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={clauses.length >= 12}
          onClick={addClause}
        >
          <Plus className="size-3" aria-hidden />
          {t('pelago.pipelines.jsonPathAddClause', 'Add Condition')}
        </Button>
      </div>

      <div className="flex flex-col gap-1.5">
        {clauses.map((clause, idx) => {
          const rowKey = rowKeys[idx] ?? `condition-fallback-${idx}`
          if (!('path' in clause)) {
            return (
              <div
                key={rowKey}
                className="flex items-center justify-between gap-2 rounded border border-border/70 bg-background/70 px-2 py-1 text-3xs text-muted-foreground"
              >
                <span className="truncate font-mono">{JSON.stringify(clause)}</span>
                {clauses.length > 1 ? (
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={t('pelago.pipelines.jsonPathRemoveClause', 'Remove condition')}
                    onClick={() => removeClause(idx)}
                  >
                    <Trash2 className="size-3" aria-hidden />
                  </Button>
                ) : null}
              </div>
            )
          }
          const isUnary = clause.op === 'exists' || clause.op === '!exists'
          const isListOp = clause.op === 'in' || clause.op === 'not_in'
          return (
            <div
              key={rowKey}
              className="grid grid-cols-1 items-center gap-1.5 @lg:grid-cols-[minmax(0,1fr)_5.5rem_minmax(0,1fr)_auto]"
            >
              <Input
                variant="code"
                density="compact"
                aria-label={t('pelago.pipelines.jsonPathField', 'Condition path {{n}}', {
                  n: idx + 1
                })}
                value={clause.path}
                placeholder="output.score"
                onChange={(e) => updateClause(idx, { ...clause, path: e.target.value })}
              />
              <Select
                value={clause.op}
                onValueChange={(op) => {
                  const parsedOp = parsePredicateOp(op)
                  clearValueDraft(idx)
                  const nextLeaf: ZtcEventConditionLeaf =
                    parsedOp === 'exists' || parsedOp === '!exists'
                      ? { path: clause.path, op: parsedOp }
                      : {
                          ...clause,
                          op: parsedOp,
                          value: parseGateOperand(parsedOp, valueDrafts[idx] ?? formatLeafValue(clause.value))
                        }
                  updateClause(idx, nextLeaf)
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
              {isUnary ? (
                <div className="hidden @lg:block" />
              ) : (
                <Input
                  variant="code"
                  density="compact"
                  aria-label={t('pelago.pipelines.jsonPathValue', 'Condition value {{n}}', {
                    n: idx + 1
                  })}
                  value={valueDrafts[idx] ?? formatLeafValue(clause.value)}
                  placeholder={isListOp ? 'ok, verified' : '90'}
                  onBlur={() => clearValueDraft(idx)}
                  onChange={(e) => {
                    const raw = e.target.value
                    setValueDrafts((prev) => ({ ...prev, [idx]: raw }))
                    updateClause(idx, { ...clause, value: parseGateOperand(clause.op, raw) })
                  }}
                />
              )}
              {clauses.length > 1 ? (
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={t('pelago.pipelines.jsonPathRemoveClause', 'Remove condition')}
                  onClick={() => removeClause(idx)}
                >
                  <Trash2 className="size-3" aria-hidden />
                </Button>
              ) : null}
            </div>
          )
        })}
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
            const keys = parseCommaList(raw)
            onChange({
              ...node,
              gate: { ...gate, requiredKeys: keys.length > 0 ? keys : undefined }
            })
          }}
        />
      </label>
    </div>
  )
}
