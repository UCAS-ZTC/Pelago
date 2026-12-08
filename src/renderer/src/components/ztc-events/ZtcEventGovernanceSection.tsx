// Collapsible governance settings (Match Mode, Max Chain Depth, Cooldown) for ZtcEventRuleEditorDialog.
import { ChevronDown } from 'lucide-react'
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
import { cn } from '@/lib/class-names'

export function ZtcEventGovernanceSection({
  expanded,
  onToggle,
  matchMode,
  maxDepth,
  cooldownMs,
  onChange
}: {
  expanded: boolean
  onToggle: () => void
  matchMode: 'all' | 'first'
  maxDepth: number
  cooldownMs: number
  onChange: (patch: { matchMode?: 'all' | 'first'; maxDepth?: number; cooldownMs?: number }) => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div className="flex flex-col gap-2 border-t border-border/60 pt-2">
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className="self-start"
        aria-expanded={expanded}
        onClick={onToggle}
      >
        <ChevronDown className={cn('size-3.5 transition-transform', expanded && 'rotate-180')} />
        <span>
          {t(
            'ztc.events.editor.advancedToggle',
            'Advanced Governance (Match Mode / Depth / Cooldown)'
          )}
        </span>
      </Button>

      {expanded ? (
        <div className="@container">
          <div className="grid grid-cols-1 gap-2 @sm:grid-cols-3">
            <div className="flex flex-col gap-1">
              <label className="text-2xs font-medium text-muted-foreground">
                {t('ztc.events.editor.matchMode', 'Match Mode')}
              </label>
              <Select
                value={matchMode}
                onValueChange={(value) =>
                  onChange({ matchMode: value === 'first' ? 'first' : 'all' })
                }
              >
                <SelectTrigger size="xs" density="compact" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {t('ztc.events.editor.matchAll', 'Run all matching routes')}
                  </SelectItem>
                  <SelectItem value="first">
                    {t('ztc.events.editor.matchFirst', 'Stop after first match')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-2xs font-medium text-muted-foreground">
                {t('ztc.events.editor.maxDepth', 'Max Chain Depth')}
              </label>
              <Input
                density="compact"
                type="number"
                min={1}
                max={12}
                value={String(maxDepth)}
                onChange={(e) =>
                  onChange({ maxDepth: Math.max(1, Math.min(12, Number(e.target.value) || 6)) })
                }
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-2xs font-medium text-muted-foreground">
                {t('ztc.events.editor.cooldownMs', 'Cooldown (ms)')}
              </label>
              <Input
                density="compact"
                type="number"
                min={0}
                value={String(cooldownMs)}
                onChange={(e) => onChange({ cooldownMs: Math.max(0, Number(e.target.value) || 0) })}
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
