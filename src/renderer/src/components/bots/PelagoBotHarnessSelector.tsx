// Collapsible Execution Harness selector for PelagoBotModelFabricPicker (4x4 full-bridge matrix).
import React, { useId } from 'react'
import { ChevronDown, ChevronRight, Cpu } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DESTRUCTIVE_TEXT_CLASS } from '@/components/settings/bots/ztc-shared/pelago-model-fabric-labels'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { cn } from '@/lib/class-names'
import type { BotAgent } from '../../../../shared/bot-types'
import {
  getHarnessByokCapability,
  isHarnessCompatibleWithProtocol
} from '../../../../shared/model-fabric/model-fabric-harness-capabilities'
import type { ModelFabricProtocol } from '../../../../shared/model-fabric/model-fabric-schemas'

export function PelagoBotHarnessSelector({
  agent,
  protocol,
  candidates,
  open,
  disabled,
  onToggleOpen,
  onSelect
}: {
  agent: BotAgent
  protocol: ModelFabricProtocol
  candidates: readonly BotAgent[]
  open: boolean
  disabled?: boolean
  onToggleOpen: () => void
  onSelect: (next: BotAgent) => void
}): React.JSX.Element {
  const t = useTranslate()
  const listId = useId()
  const currentCompatible = isHarnessCompatibleWithProtocol(agent, protocol)
  return (
    <div className="space-y-1.5 border-t border-border/60 pt-1.5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={onToggleOpen}
        className="flex w-full items-center justify-between gap-2 rounded-sm text-left text-3xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 items-center gap-1">
          {open ? (
            <ChevronDown className="size-3 shrink-0" aria-hidden />
          ) : (
            <ChevronRight className="size-3 shrink-0" aria-hidden />
          )}
          <Cpu className="size-3 shrink-0" aria-hidden />
          <span className="truncate">
            {t('pelago.modelFabric.picker.harnessTitle', 'Run with')}
          </span>
        </span>
        <span
          className={cn('shrink-0', currentCompatible ? 'text-foreground' : DESTRUCTIVE_TEXT_CLASS)}
        >
          {getAgentLabel(agent)}
          {!currentCompatible
            ? ` · ${t('pelago.modelFabric.picker.incompatibleShort', 'incompatible')}`
            : ''}
        </span>
      </button>
      {!currentCompatible ? (
        <p role="alert" className={cn('text-3xs', DESTRUCTIVE_TEXT_CLASS)}>
          {t(
            'pelago.modelFabric.picker.nativeOnlyNote',
            'This program can only use its own built-in models and cannot use Model Routing Center. Choose Pelago Direct, Claude, Codex, or Antigravity below.'
          )}
        </p>
      ) : null}
      {open ? (
        <div id={listId} className="flex flex-wrap gap-1 pt-0.5">
          {candidates.map((candidate) => {
            const cap = getHarnessByokCapability(candidate)
            const ok = isHarnessCompatibleWithProtocol(candidate, protocol)
            const suffix =
              cap.byokMode === 'native-only'
                ? t('pelago.modelFabric.picker.nativeOnly', 'Built-in models only')
                : null
            return (
              <Button
                key={candidate}
                type="button"
                size="xs"
                variant={candidate === agent ? 'secondary' : 'outline'}
                disabled={Boolean(disabled) || !ok}
                onClick={() => onSelect(candidate)}
              >
                <span className="inline-flex items-center gap-1 text-3xs">
                  <span>{getAgentLabel(candidate)}</span>
                  {suffix ? <span className="text-muted-foreground">({suffix})</span> : null}
                </span>
              </Button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
