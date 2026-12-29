import { useRef } from 'react'
import { AlertTriangle } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { isBotToolsOffAgent } from '../../../../../../../shared/bots/pelago-bot-agent-capabilities'

export type PelagoHarnessSwitchScope = 'session' | 'default'

export function PelagoBotToolsOffWarning({
  agent,
  label
}: {
  agent: string
  label: string
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!isBotToolsOffAgent(agent)) {
    return null
  }
  return (
    <div
      role="note"
      className="mx-2.5 mt-1.5 flex items-start gap-1.5 rounded-md border border-border bg-muted/50 px-2 py-1.5 text-2xs leading-snug text-[var(--status-warning-text)]"
    >
      <AlertTriangle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span>
        {t(
          'ztc.modelSwitch.botToolsOffWarning',
          '{{agent}} does not support loading external MCP tools per session; some employee tools are temporarily unavailable.',
          { agent: label }
        )}
      </span>
    </div>
  )
}

const SCOPE_ORDER: readonly PelagoHarnessSwitchScope[] = ['session', 'default']

export function PelagoBotSwitchScopeToggle({
  scope,
  disabled,
  onChange
}: {
  scope: PelagoHarnessSwitchScope
  disabled?: boolean
  onChange: (scope: PelagoHarnessSwitchScope) => void
}): React.JSX.Element {
  const t = useTranslate()
  const refs = useRef<Record<PelagoHarnessSwitchScope, HTMLButtonElement | null>>({
    session: null,
    default: null
  })
  const labels: Record<PelagoHarnessSwitchScope, string> = {
    session: t('ztc.modelSwitch.scopeSession', 'This chat only'),
    default: t('ztc.modelSwitch.scopeDefault', 'Set as default')
  }
  const moveSelection = (current: PelagoHarnessSwitchScope, delta: number): void => {
    const idx = SCOPE_ORDER.indexOf(current)
    const next = SCOPE_ORDER[(idx + delta + SCOPE_ORDER.length) % SCOPE_ORDER.length]
    onChange(next)
    refs.current[next]?.focus()
  }
  return (
    <div
      role="radiogroup"
      aria-label={t('ztc.modelSwitch.scopeLabel', 'Switch scope')}
      className="inline-flex items-center rounded-md border border-border bg-muted/40 p-0.5 text-2xs"
    >
      {SCOPE_ORDER.map((value) => {
        const active = scope === value
        return (
          <button
            key={value}
            ref={(el) => {
              refs.current[value] = el
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                event.preventDefault()
                event.stopPropagation()
                moveSelection(value, 1)
              } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                event.preventDefault()
                event.stopPropagation()
                moveSelection(value, -1)
              }
            }}
            className={cn(
              'rounded px-1.5 py-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active
                ? 'bg-background font-medium text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {labels[value]}
          </button>
        )
      })}
    </div>
  )
}
