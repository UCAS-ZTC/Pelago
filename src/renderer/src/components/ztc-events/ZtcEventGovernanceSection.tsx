// The settings of a rule most people leave as they are: which actions run, chained rules, and a pause between runs.
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { ZTC_EVENT_DEFAULT_COOLDOWN_MS } from '../../../../shared/ztc-events/ztc-event-types'
import { MoreSettings } from '../automations/MoreSettings'

export function ZtcEventGovernanceSection({
  matchMode,
  maxDepth,
  cooldownMs,
  onChange,
  children
}: {
  matchMode: 'all' | 'first'
  maxDepth: number
  cooldownMs: number
  onChange: (patch: { matchMode?: 'all' | 'first'; maxDepth?: number; cooldownMs?: number }) => void
  children?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const changed = [
    matchMode !== 'all',
    maxDepth !== 6,
    cooldownMs !== ZTC_EVENT_DEFAULT_COOLDOWN_MS
  ].filter(Boolean).length

  return (
    <div className="border-t border-border/60 pt-2">
      <MoreSettings changed={changed}>
        {children}
        <div className="@container">
          <div className="grid grid-cols-1 gap-2 @sm:grid-cols-3">
            <label className="flex flex-col gap-1">
              <span className="text-2xs font-medium text-muted-foreground">
                {t('ztc.events.editor.matchMode', 'With several actions')}
              </span>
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
                    {t('ztc.events.editor.matchAll', 'Do every one that fits')}
                  </SelectItem>
                  <SelectItem value="first">
                    {t('ztc.events.editor.matchFirst', 'Do only the first that fits')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-2xs font-medium text-muted-foreground">
                {t('ztc.events.editor.maxDepth', 'Max triggers in a row')}
              </span>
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
              <span className="text-3xs text-muted-foreground">
                {t(
                  'ztc.events.editor.maxDepthHint',
                  'Stops rules from triggering each other endlessly.'
                )}
              </span>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-2xs font-medium text-muted-foreground">
                {t('ztc.events.editor.cooldownSeconds', 'Seconds to wait before it runs again')}
              </span>
              <Input
                density="compact"
                type="number"
                min={0}
                value={String(cooldownMs / 1000)}
                onChange={(e) =>
                  onChange({ cooldownMs: Math.round(Math.max(0, Number(e.target.value) || 0) * 1000) })
                }
              />
              <span className="text-3xs text-muted-foreground">
                {t(
                  'ztc.events.editor.cooldownHint',
                  'If the same thing happens again in this time, it is recorded and nothing else is done. 0 means no wait.'
                )}
              </span>
            </label>
          </div>
        </div>
      </MoreSettings>
    </div>
  )
}
