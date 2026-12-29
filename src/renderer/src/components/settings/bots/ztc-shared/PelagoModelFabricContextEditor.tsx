// Inline per-model context window & tool-calling capability editor for Model Routing Center (R3-4).
import React from 'react'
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
import type { ModelFabricModelEntry } from '../../../../../../shared/model-fabric/model-fabric-schemas'

const MIN_CONTEXT_WINDOW = 512
const MAX_CONTEXT_WINDOW = 10_000_000
const CONTEXT_PRESETS: readonly { label: string; tokens: number }[] = [
  { label: '8K', tokens: 8_192 },
  { label: '16K', tokens: 16_384 },
  { label: '32K', tokens: 32_768 },
  { label: '64K', tokens: 65_536 },
  { label: '128K', tokens: 128_000 },
  { label: '200K', tokens: 200_000 },
  { label: '1M', tokens: 1_000_000 }
]

export type ToolSupportDraft = 'auto' | 'supported' | 'chat-only'

export function formatContextWindowBadge(tokens: number | undefined): string | null {
  if (!tokens || !Number.isFinite(tokens) || tokens <= 0) {
    return null
  }
  if (tokens < 1_000) {
    return String(Math.floor(tokens))
  }
  if (tokens >= 1_000_000) {
    if (tokens % 1_000_000 === 0) {
      return `${tokens / 1_000_000}M`
    }
    if (tokens % 1_048_576 === 0) {
      return `${tokens / 1_048_576}M`
    }
    const m = Math.round((tokens / 1_000_000) * 10) / 10
    return `${m}M`
  }
  if (tokens % 1_000 === 0) {
    return `${tokens / 1_000}K`
  }
  if (tokens % 1024 === 0) {
    return `${tokens / 1024}K`
  }
  return `${Math.max(1, Math.round(tokens / 1_000))}K`
}

export function toolSupportToDraft(supportsTools: boolean | undefined): ToolSupportDraft {
  if (supportsTools === true) {
    return 'supported'
  }
  if (supportsTools === false) {
    return 'chat-only'
  }
  return 'auto'
}

export function isContextDraftDirty(
  entry: ModelFabricModelEntry | null,
  ctxDraft: string,
  toolsDraft: ToolSupportDraft
): boolean {
  if (!entry) {
    return false
  }
  const baseCtx = entry.contextWindow ? String(entry.contextWindow) : ''
  return ctxDraft.trim() !== baseCtx || toolsDraft !== toolSupportToDraft(entry.supportsTools)
}

export function resolveModelContextDraft(args: {
  ctxDraft: string
  toolsDraft: ToolSupportDraft
  invalidMsg: string
}):
  | { kind: 'error'; message: string }
  | { kind: 'ok'; contextWindow: number | undefined; supportsTools: boolean | undefined } {
  const trimmed = args.ctxDraft.trim()
  let contextWindow: number | undefined
  if (trimmed) {
    if (!/^\d+$/.test(trimmed)) {
      return { kind: 'error', message: args.invalidMsg }
    }
    const parsed = Number.parseInt(trimmed, 10)
    if (!Number.isFinite(parsed) || parsed < MIN_CONTEXT_WINDOW || parsed > MAX_CONTEXT_WINDOW) {
      return { kind: 'error', message: args.invalidMsg }
    }
    contextWindow = parsed
  }
  const supportsTools =
    args.toolsDraft === 'supported' ? true : args.toolsDraft === 'chat-only' ? false : undefined
  return { kind: 'ok', contextWindow, supportsTools }
}

export function PelagoModelFabricContextEditor({
  ctxDraft,
  toolsDraft,
  disabled,
  onCtxChange,
  onToolsChange,
  onApply
}: {
  ctxDraft: string
  toolsDraft: ToolSupportDraft
  disabled?: boolean
  onCtxChange: (next: string) => void
  onToolsChange: (next: ToolSupportDraft) => void
  onApply: () => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div className="space-y-2 rounded-md border border-border/70 bg-muted/20 p-2">
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-3xs text-muted-foreground">
        <span>
          {t(
            'pelago.modelFabric.models.contextHeading',
            'Max conversation length (context) & tool use'
          )}
        </span>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            type="button"
            size="xs"
            disabled={disabled}
            variant={ctxDraft.trim() === '' ? 'secondary' : 'ghost'}
            onClick={() => onCtxChange('')}
          >
            {t('pelago.modelFabric.models.contextAuto', 'Auto')}
          </Button>
          {CONTEXT_PRESETS.map((preset) => (
            <Button
              key={preset.label}
              type="button"
              size="xs"
              disabled={disabled}
              variant={ctxDraft.trim() === String(preset.tokens) ? 'secondary' : 'ghost'}
              onClick={() => onCtxChange(String(preset.tokens))}
            >
              <span className="font-mono text-3xs tabular-nums">{preset.label}</span>
            </Button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        <Input
          density="compact"
          type="number"
          step="1"
          min={MIN_CONTEXT_WINDOW}
          max={MAX_CONTEXT_WINDOW}
          disabled={disabled}
          aria-label={t('pelago.modelFabric.models.contextInputAria', 'Context window tokens')}
          value={ctxDraft}
          placeholder={t(
            'pelago.modelFabric.models.contextPlaceholder',
            'Auto (e.g. 32768 or 128000)'
          )}
          onChange={(e) => onCtxChange(e.target.value)}
        />
        <Select
          value={toolsDraft}
          disabled={disabled}
          onValueChange={(val) => {
            if (val === 'auto' || val === 'supported' || val === 'chat-only') {
              onToolsChange(val)
            }
          }}
        >
          <SelectTrigger
            size="xs"
            density="compact"
            className="w-full"
            aria-label={t('pelago.modelFabric.models.toolSupportAria', 'Tool calling support')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">
              {t('pelago.modelFabric.models.toolSupportAuto', 'Tools: Auto detect')}
            </SelectItem>
            <SelectItem value="supported">
              {t('pelago.modelFabric.models.toolSupportYes', 'Tools: Native supported')}
            </SelectItem>
            <SelectItem value="chat-only">
              {t('pelago.modelFabric.models.toolSupportNo', 'Tools: Chat only (no tools)')}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-3xs text-muted-foreground">
          {t(
            'pelago.modelFabric.models.contextHint',
            'Models at 32K or less automatically use shorter tool instructions to save space; local Ollama models sync their context size automatically.'
          )}
        </span>
        <Button type="button" size="xs" disabled={disabled} onClick={onApply}>
          {t('pelago.modelFabric.models.applyContext', 'Apply')}
        </Button>
      </div>
    </div>
  )
}
