// "Only if": everyday conditions in words; one written by hand (field, comparison, value) stays possible.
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

function conditionCount(when: ZtcEventCondition): number {
  return 'all' in when ? when.all.length : 'any' in when ? when.any.length : 1
}

type EverydayCondition = 'always' | 'failed' | 'ok' | 'score' | 'contains'

/** Which everyday condition this is; null for one written by hand. */
export function everydayCondition(when: ZtcEventCondition | undefined): EverydayCondition | null {
  if (when === undefined) {
    return 'always'
  }
  const leaf = asLeaf(when)
  if (leaf?.path === 'result.ok' && leaf.op === '=' && typeof leaf.value === 'boolean') {
    return leaf.value ? 'ok' : 'failed'
  }
  if (leaf?.path === 'result.score' && leaf.op === '<') {
    return 'score'
  }
  return leaf?.path === 'result.outputPreview' && leaf.op === 'contains' ? 'contains' : null
}

function labelPredicateOp(op: ZtcEventPredicateOp, t: Translate): string {
  switch (op) {
    case '=':
      return t('ztc.events.editor.route.opEq', 'is')
    case '!=':
      return t('ztc.events.editor.route.opNeq', 'is not')
    case 'in':
      return t('ztc.events.editor.route.opIn', 'is one of')
    case 'not_in':
      return t('ztc.events.editor.route.opNotIn', 'is none of')
    case 'contains':
      return t('ztc.events.editor.route.opContains', 'contains')
    case 'startsWith':
      return t('ztc.events.editor.route.opStartsWith', 'starts with')
    case 'matches':
      return t('ztc.events.editor.route.opMatches', 'matches (regex)')
    case 'exists':
      return t('ztc.events.editor.route.opExists', 'exists')
    case '!exists':
      return t('ztc.events.editor.route.opNotExists', 'does not exist')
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
  const everyday = everydayCondition(when)
  const isListOp = leaf?.op === 'in' || leaf?.op === 'not_in'
  const [listDraft, setListDraft] = useState<string | null>(null)
  const [byHand, setByHand] = useState(false)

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

  const choices: { id: EverydayCondition; label: string; when: ZtcEventCondition | undefined }[] = [
    { id: 'always', label: t('ztc.events.editor.route.always', 'Always'), when: undefined },
    {
      id: 'failed',
      label: t('ztc.events.editor.route.condFailed', 'Only if it failed'),
      when: { path: 'result.ok', op: '=', value: false }
    },
    {
      id: 'ok',
      label: t('ztc.events.editor.route.condOk', 'Only if it worked'),
      when: { path: 'result.ok', op: '=', value: true }
    },
    {
      id: 'score',
      label: t('ztc.events.editor.route.condLowScore', 'Only if the score is below…'),
      when: { path: 'result.score', op: '<', value: 90 }
    },
    {
      id: 'contains',
      label: t('ztc.events.editor.route.condContains', 'Only if the result contains…'),
      when: { path: 'result.outputPreview', op: 'contains', value: '' }
    }
  ]
  const showByHand = byHand || everyday === null

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-2xs font-medium text-muted-foreground">
          {t('ztc.events.editor.route.quickConditions', 'Only if:')}
        </span>
        {choices.map((choice) => (
          <Button
            key={choice.id}
            size="xs"
            variant={!byHand && everyday === choice.id ? 'secondary' : 'ghost'}
            aria-pressed={!byHand && everyday === choice.id}
            onClick={() => {
              setByHand(false)
              onChange(choice.when)
            }}
          >
            {choice.label}
          </Button>
        ))}
        <Button
          size="xs"
          variant={showByHand ? 'secondary' : 'ghost'}
          aria-pressed={showByHand}
          onClick={() => {
            setByHand(true)
            if (when === undefined) {
              onChange({ path: 'result.status', op: '=', value: '' })
            }
          }}
        >
          {t('ztc.events.editor.route.byHand', 'Write my own')}
        </Button>
      </div>

      {!showByHand && leaf && (everyday === 'score' || everyday === 'contains') ? (
        <Input
          density="compact"
          className={everyday === 'score' ? 'w-24' : 'w-60'}
          type={everyday === 'score' ? 'number' : 'text'}
          aria-label={
            everyday === 'score'
              ? t('ztc.events.editor.route.scoreLimit', 'Score below')
              : t('ztc.events.editor.route.containsText', 'Text to look for')
          }
          placeholder={
            everyday === 'contains'
              ? t('ztc.events.editor.route.containsText', 'Text to look for')
              : undefined
          }
          value={leaf.value === undefined ? '' : String(leaf.value)}
          onChange={(e) =>
            onChange({
              ...leaf,
              value: everyday === 'score' ? parseScalarValue(e.target.value) : e.target.value
            })
          }
        />
      ) : null}

      {showByHand && when !== undefined ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {leaf ? (
            <>
              <Input
                density="compact"
                value={leaf.path}
                onChange={(e) => onChange({ ...leaf, path: e.target.value })}
                placeholder="result.score"
                aria-label={t('ztc.events.editor.route.fieldName', 'Field')}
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
              {leaf.op === 'exists' || leaf.op === '!exists' ? null : (
                <Input
                  density="compact"
                  value={
                    isListOp
                      ? (listDraft ?? formatListValue(leaf.value))
                      : leaf.value === undefined
                        ? ''
                        : String(leaf.value)
                  }
                  onChange={(e) => {
                    if (isListOp) {
                      setListDraft(e.target.value)
                      onChange({ ...leaf, value: parseListValue(e.target.value) })
                    } else {
                      onChange({ ...leaf, value: parseScalarValue(e.target.value) })
                    }
                  }}
                  onBlur={() => setListDraft(null)}
                  placeholder={
                    isListOp
                      ? t('ztc.events.editor.route.listValuePlaceholder', 'a, b, c')
                      : t('ztc.events.editor.route.valuePlaceholder', 'Value')
                  }
                  className="w-40"
                />
              )}
            </>
          ) : (
            <Badge variant="secondary">
              {t('ztc.events.editor.route.severalConditions', '{{count}} conditions, kept as they are', {
                count: conditionCount(when)
              })}
            </Badge>
          )}
        </div>
      ) : null}
    </div>
  )
}
