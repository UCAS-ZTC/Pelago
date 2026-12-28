// Connection settings most people never need: how the key is sent, retries, prompt cache and LAN addresses.
import React, { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import {
  MODEL_FABRIC_AUTH_MODES,
  type ModelFabricAuthMode,
  type ModelFabricCacheAffinityMode,
  type ModelFabricProvider
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import type { ModelFabricCheck } from './pelago-model-fabric-check'
import {
  modelFabricAuthModeLabel,
  modelFabricLearnedHeaderLabel,
  parseModelFabricAuthMode
} from './pelago-model-fabric-labels'
import { PelagoModelFabricCacheAffinitySelect } from './PelagoModelFabricRoutingSelects'

/** The check notice sends the reader to a field in here. */
function pointsHere(check: ModelFabricCheck | null): boolean {
  return check?.issue === 'noKey' || check?.issue === 'privateAddress'
}

export function PelagoModelFabricEndpointAdvanced({
  provider,
  check,
  busy,
  authMode,
  cooldownSec,
  maxAttempts,
  cacheAffinity,
  allowPrivate,
  onAuthModeChange,
  onCooldownSecChange,
  onMaxAttemptsChange,
  onCacheAffinityChange,
  onAllowPrivateChange
}: {
  provider: ModelFabricProvider
  check: ModelFabricCheck | null
  busy: boolean
  authMode: ModelFabricAuthMode
  cooldownSec: string
  maxAttempts: string
  cacheAffinity: ModelFabricCacheAffinityMode | 'auto'
  allowPrivate: boolean
  onAuthModeChange: (next: ModelFabricAuthMode) => void
  onCooldownSecChange: (next: string) => void
  onMaxAttemptsChange: (next: string) => void
  onCacheAffinityChange: (next: ModelFabricCacheAffinityMode | 'auto') => void
  onAllowPrivateChange: (next: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(() => pointsHere(check))
  const [seenCheck, setSeenCheck] = useState(check)
  if (seenCheck !== check) {
    setSeenCheck(check)
    if (pointsHere(check)) {
      setOpen(true)
    }
  }
  return (
    <div className="rounded-lg border border-border">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger variant="summary">
          <span className="text-2xs">
            {t(
              'pelago.modelFabric.sheet.advanced',
              'Advanced: how the key is sent, retries and local network'
            )}
          </span>
          <ChevronDown
            className="size-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
            aria-hidden
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="space-y-3 border-t border-border px-2.5 py-2.5">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)_minmax(0,1fr)]">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1">
                  <Label htmlFor="pmf-sheet-auth" variant="settings">
                    {t('pelago.modelFabric.field.authMode', 'How the key is sent')}
                  </Label>
                  {provider.authHeaderMode === 'auto' && provider.learnedAuthHeader ? (
                    <Badge variant="secondary">
                      <span className="text-3xs">
                        {modelFabricLearnedHeaderLabel(provider.learnedAuthHeader)}
                      </span>
                    </Badge>
                  ) : null}
                </div>
                <Select
                  value={authMode}
                  disabled={busy}
                  onValueChange={(v) => {
                    const parsed = parseModelFabricAuthMode(v)
                    if (parsed) {
                      onAuthModeChange(parsed)
                    }
                  }}
                >
                  <SelectTrigger id="pmf-sheet-auth" size="xs" density="compact" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MODEL_FABRIC_AUTH_MODES.map((m) => (
                      <SelectItem key={m} value={m}>
                        {modelFabricAuthModeLabel(t, m)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0 space-y-1">
                <Label htmlFor="pmf-sheet-cd" variant="settings">
                  {t('pelago.modelFabric.field.cooldownSec', 'Pause after a failure (s)')}
                </Label>
                <Input
                  id="pmf-sheet-cd"
                  type="number"
                  variant="code"
                  min={1}
                  max={3600}
                  density="compact"
                  disabled={busy}
                  value={cooldownSec}
                  onChange={(e) => onCooldownSecChange(e.target.value)}
                />
              </div>
              <div className="min-w-0 space-y-1">
                <Label htmlFor="pmf-sheet-attempts" variant="settings">
                  {t('pelago.modelFabric.field.maxAttempts', 'Tries per request')}
                </Label>
                <Input
                  id="pmf-sheet-attempts"
                  type="number"
                  variant="code"
                  min={1}
                  max={32}
                  density="compact"
                  disabled={busy}
                  value={maxAttempts}
                  onChange={(e) => onMaxAttemptsChange(e.target.value)}
                />
              </div>
            </div>

            <PelagoModelFabricCacheAffinitySelect
              id="pmf-sheet-affinity"
              value={cacheAffinity}
              strategy={provider.keyStrategy ?? 'order'}
              disabled={busy}
              onChange={onCacheAffinityChange}
            />

            <div className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-background/60 px-2.5 py-2">
              <div className="min-w-0 space-y-0.5">
                <Label htmlFor="pmf-sheet-private" variant="control">
                  <span className="text-2xs font-medium text-foreground">
                    {t('pelago.modelFabric.field.allowPrivate', 'Allow addresses on the local network')}
                  </span>
                </Label>
                <p className="text-3xs text-muted-foreground">
                  {t(
                    'pelago.modelFabric.field.allowPrivateHint',
                    'Turn this on only if the AI service runs on another device in your own network.'
                  )}
                </p>
              </div>
              <Switch
                id="pmf-sheet-private"
                size="compact"
                checked={allowPrivate}
                disabled={busy}
                onCheckedChange={onAllowPrivateChange}
              />
            </div>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
