// Route IF-condition editor row with compound all/any preservation, shadcn Select, and in/not_in list support.
import { useState } from 'react'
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
import { useTranslate, type Translate } from '@/i18n/use-translate'
import {
  ZTC_EVENT_PREDICATE_OPS,
  type ZtcEventCondition,
  type ZtcEventConditionLeaf,
  type ZtcEventPredicateOp
} from '../../../../shared/ztc-events/ztc-event-types'

function parseScalarValue(raw: string): unknown {
  const trimmed = raw.trim()
  if (trimmed === 'true') {
    return true
  }
  if (trimmed === 'false') {
    return false
  }
  if (trimmed !== '') {
    const num = Number(trimmed)
    if (Number.isFinite(num) && String(num) === trimmed) {
      return num
    }
  }
  return raw
}

function parseListValue(raw: string): unknown[] {
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map(parseScalarValue)
}

function formatListValue(value: unknown): string {
  if (Array.isArray(value)) {
    return value.map((item) => String(item)).join(', ')
  }
  return value === undefined ? '' : String(value)
}

function asLeaf(when: ZtcEventCondition | undefined): ZtcEventConditionLeaf | null {
  return when && 'path' in when && 'op' in when ? when : null
}

function describeCompoundCondition(when: ZtcEventCondition, t: Translate): string {
  if ('all' in when) {
    return t('ztc.events.editor.route.compoundAll', 'Compound ALL ({{count}}) — preserved', {
      count: when.all.length
    })
  }
  if ('any' in when) {
    return t('ztc.events.editor.route.compoundAny', 'Compound ANY ({{count}}) — preserved', {
      count: when.any.length
    })
  }
  return t('ztc.events.editor.route.compoundGeneric', 'Compound condition ({{count}})', {
    count: 1
  })
}

function labelPredicateOp(op: ZtcEventPredicateOp, t: Translate): string {
  switch (op) {
    case '=':
      return t('ztc.events.editor.route.opEq', '= (equals)')
    case '!=':
      return t('ztc.events.editor.route.opNeq', '!= (not equals)')
    case 'in':
      return t('ztc.events.editor.route.opIn', 'in (in list)')
    case 'not_in':
      return t('ztc.events.editor.route.opNotIn', 'not_in (not in list)')
    case 'contains':
      return t('ztc.events.editor.route.opContains', 'contains')
    case 'startsWith':
      return t('ztc.events.editor.route.opStartsWith', 'starts with')
    case 'matches':
      return t('ztc.events.editor.route.opMatches', 'matches (regex)')
    case 'exists':
      return t('ztc.events.editor.route.opExists', 'exists')
    case '!exists':
      return t('ztc.events.editor.route.opNotExists', 'not exists')
    case '>':
    case '>=':
    case '<':
    case '<=':
      return op
  }
}

export function ZtcEventRouteConditionRow({
  when,
  onChange
}: {
  when: ZtcEventCondition | undefined
  onChange: (next: ZtcEventCondition | undefined) => void
}): React.JSX.Element {
  const t = useTranslate()
  const leaf = asLeaf(when)
  const isCompound = when !== undefined && leaf === null
  const isListOp = leaf?.op === 'in' || leaf?.op === 'not_in'
  const [listDraft, setListDraft] = useState<string | null>(null)

  const handleOpChange = (nextOp: ZtcEventPredicateOp) => {
    if (!leaf) {
      return
    }
    setListDraft(null)
    if (nextOp === 'exists' || nextOp === '!exists') {
      onChange({ path: leaf.path, op: nextOp })
      return
    }
    if (nextOp === 'in' || nextOp === 'not_in') {
      const nextValue = Array.isArray(leaf.value)
        ? leaf.value
        : leaf.value === undefined
          ? []
          : [leaf.value]
      onChange({ ...leaf, op: nextOp, value: nextValue })
      return
    }
    const scalar = Array.isArray(leaf.value) ? (leaf.value[0] ?? '') : leaf.value
    onChange({ ...leaf, op: nextOp, value: scalar })
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-2xs font-medium text-muted-foreground">
          {t('ztc.events.editor.route.quickConditions', 'Quick:')}
        </span>
        <Button
          size="xs"
          variant={when === undefined ? 'secondary' : 'ghost'}
          onClick={() => onChange(undefined)}
        >
          {t('ztc.events.editor.route.always', 'Always')}
        </Button>
        <Button
          size="xs"
          variant={
            leaf?.path === 'result.ok' && leaf.op === '=' && leaf.value === false
              ? 'secondary'
              : 'ghost'
          }
          onClick={() => onChange({ path: 'result.ok', op: '=', value: false })}
        >
          {t('ztc.events.editor.route.condFailed', 'Only on fail (ok=false)')}
        </Button>
        <Button
          size="xs"
          variant={
            leaf?.path === 'result.ok' && leaf.op === '=' && leaf.value === true
              ? 'secondary'
              : 'ghost'
          }
          onClick={() => onChange({ path: 'result.ok', op: '=', value: true })}
        >
          {t('ztc.events.editor.route.condOk', 'Only on success (ok=true)')}
        </Button>
        <Button
          size="xs"
          variant={leaf?.path === 'result.score' && leaf.op === '<' ? 'secondary' : 'ghost'}
          onClick={() => onChange({ path: 'result.score', op: '<', value: 90 })}
        >
          {t('ztc.events.editor.route.condLowScore', 'Score < 90')}
        </Button>
        <Button
          size="xs"
          variant={leaf?.op === 'contains' ? 'secondary' : 'ghost'}
          onClick={() => onChange({ path: 'result.outputPreview', op: 'contains', value: 'error' })}
        >
          {t('ztc.events.editor.route.condContains', 'Output contains…')}
        </Button>
      </div>

      {leaf || isCompound ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-2xs font-medium text-muted-foreground">
            {t('ztc.events.editor.route.ifLabel', 'IF:')}
          </span>
          {leaf ? (
            <>
              <Input
                density="compact"
                value={leaf.path}
                onChange={(e) => onChange({ ...leaf, path: e.target.value })}
                placeholder="result.score"
                className="w-36"
              />
              <Select
                value={leaf.op}
                onValueChange={(v) => handleOpChange(v as ZtcEventPredicateOp)}
              >
                <SelectTrigger size="sm" density="compact" className="min-w-32 w-auto">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ZTC_EVENT_PREDICATE_OPS.map((op) => (
                    <SelectItem key={op} value={op}>
                      {labelPredicateOp(op, t)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {leaf.op !== 'exists' && leaf.op !== '!exists' ? (
                isListOp ? (
                  <Input
                    density="compact"
                    value={listDraft ?? formatListValue(leaf.value)}
                    onChange={(e) => {
                      setListDraft(e.target.value)
                      onChange({ ...leaf, value: parseListValue(e.target.value) })
                    }}
                    onBlur={() => setListDraft(null)}
                    placeholder={t('ztc.events.editor.route.listValuePlaceholder', 'a, b, c')}
                    className="w-40"
                  />
                ) : (
                  <Input
                    density="compact"
                    value={leaf.value === undefined ? '' : String(leaf.value)}
                    onChange={(e) => onChange({ ...leaf, value: parseScalarValue(e.target.value) })}
                    placeholder={t('ztc.events.editor.route.valuePlaceholder', 'Value')}
                    className="w-32"
                  />
                )
              ) : null}
            </>
          ) : (
            <>
              <Badge variant="secondary">{describeCompoundCondition(when!, t)}</Badge>
              <Button
                size="xs"
                variant="outline"
                onClick={() => onChange({ path: 'result.score', op: '<', value: 90 })}
              >
                {t('ztc.events.editor.route.replaceSimple', 'Replace with simple')}
              </Button>
              <Button size="xs" variant="ghost" onClick={() => onChange(undefined)}>
                {t('ztc.events.editor.route.clear', 'Clear')}
              </Button>
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}
