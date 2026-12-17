// Collapsible key-value defaultState editor inside PelagoPipelineComposerSheet with auto-discovered `{{input.*}}` chips.
import { useState } from 'react'
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { isSafeNodeId } from '../../../../shared/ztc-bots/pelago-pipeline-leaf-schemas'

export type PelagoDefaultStateEntry = {
  id: string
  key: string
  value: string
  /** Preserves original non-string typed value when user does not modify the stringified value. */
  rawValue?: unknown
  rawText?: string
}

const VALID_INPUT_KEY_RE = /^[A-Za-z0-9_-]{1,64}$/

export function isValidDefaultStateKey(raw: string): boolean {
  const key = raw.trim()
  return Boolean(key) && VALID_INPUT_KEY_RE.test(key) && isSafeNodeId(key)
}

export function validateDefaultStateEntries(
  entries: readonly PelagoDefaultStateEntry[]
): string | null {
  const seen = new Set<string>()
  for (const entry of entries) {
    const key = entry.key.trim()
    if (!key) {
      continue
    }
    if (!isValidDefaultStateKey(key)) {
      return `Invalid default input key "${key}". Use letters, numbers, "_" or "-".`
    }
    if (seen.has(key)) {
      return `Duplicate default input key "${key}".`
    }
    seen.add(key)
  }
  return null
}

function safeStringify(val: unknown): string {
  try {
    return JSON.stringify(val) ?? ''
  } catch {
    return ''
  }
}

export function defaultStateToEntries(
  state?: Readonly<Record<string, unknown>>
): PelagoDefaultStateEntry[] {
  if (!state) {
    return []
  }
  return Object.entries(state).map(([key, val], idx) => {
    const text =
      typeof val === 'string'
        ? val
        : val === null || val === undefined
          ? ''
          : typeof val === 'number' || typeof val === 'boolean'
            ? String(val)
            : safeStringify(val)
    return {
      id: `ds_${idx}_${key}`,
      key,
      value: text,
      ...(typeof val !== 'string' ? { rawValue: val, rawText: text } : {})
    }
  })
}

export function entriesToDefaultState(
  entries: readonly PelagoDefaultStateEntry[]
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const entry of entries) {
    const key = entry.key.trim()
    if (!isValidDefaultStateKey(key)) {
      continue
    }
    out[key] =
      entry.rawValue !== undefined && entry.value === entry.rawText ? entry.rawValue : entry.value
  }
  return out
}

export function PelagoPipelineDefaultStateEditor({
  entries,
  suggestedKeys,
  onChange,
  titleLabel,
  emptyHint,
  addLabel
}: {
  entries: readonly PelagoDefaultStateEntry[]
  suggestedKeys: readonly string[]
  onChange: (next: PelagoDefaultStateEntry[]) => void
  titleLabel?: string
  emptyHint?: string
  addLabel?: string
}): React.JSX.Element {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(entries.length > 0)
  const validKeys = new Set(entries.map((e) => e.key.trim()).filter(isValidDefaultStateKey))
  const missingSuggestions = suggestedKeys.filter((k) => !validKeys.has(k))
  const validationError = validateDefaultStateEntries(entries)

  const addEntry = (initialKey = '') => {
    setExpanded(true)
    onChange([...entries, { id: `ds_${Date.now()}_${entries.length}`, key: initialKey, value: '' }])
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-muted/20 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1.5 text-2xs font-medium text-foreground"
        >
          {expanded ? (
            <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
          ) : (
            <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
          )}
          <span>
            {titleLabel ??
              t('pelago.pipelines.defaultInputsTitle', 'Default Runtime Inputs ({{n}})', {
                n: validKeys.size
              })}
          </span>
        </button>
        <Button type="button" size="xs" variant="ghost" onClick={() => addEntry()}>
          <Plus className="size-3" aria-hidden />
          {addLabel ?? t('pelago.pipelines.addDefaultInput', 'Add Default')}
        </Button>
      </div>

      {expanded ? (
        <div className="flex flex-col gap-2">
          {missingSuggestions.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-3xs text-muted-foreground">
                {t('pelago.pipelines.detectedInputsHint', 'Detected in steps:')}
              </span>
              {missingSuggestions.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => addEntry(k)}
                  className="rounded border border-border/70 bg-background px-1.5 py-0.5 font-mono text-3xs text-muted-foreground hover:border-primary/40 hover:text-foreground"
                >
                  + {k}
                </button>
              ))}
            </div>
          ) : null}

          {validationError ? <p className="text-3xs text-destructive">{validationError}</p> : null}

          {entries.length === 0 ? (
            <p className="text-3xs text-muted-foreground">
              {emptyHint ??
                t(
                  'pelago.pipelines.defaultInputsEmpty',
                  'Optional fallback values for {{input.*}} variables when running manually or on a Cron schedule.'
                )}
            </p>
          ) : (
            entries.map((entry, idx) => (
              <div key={entry.id} className="flex items-center gap-1.5">
                <Input
                  variant="code"
                  density="compact"
                  className="w-36 shrink-0"
                  value={entry.key}
                  placeholder="topic"
                  onChange={(e) =>
                    onChange(
                      entries.map((it, i) => (i === idx ? { ...it, key: e.target.value } : it))
                    )
                  }
                />
                <Input
                  density="compact"
                  className="flex-1"
                  value={entry.value}
                  placeholder={t('pelago.pipelines.defaultInputValuePlaceholder', 'Default value')}
                  onChange={(e) =>
                    onChange(
                      entries.map((it, i) => (i === idx ? { ...it, value: e.target.value } : it))
                    )
                  }
                />
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={t('pelago.common.delete', 'Delete')}
                  onClick={() => onChange(entries.filter((_, i) => i !== idx))}
                >
                  <Trash2 className="size-3" aria-hidden />
                </Button>
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  )
}
