import { ArrowRight, ChevronDown, FileCode2, Sparkles } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { AgentVariantIcon } from '@/components/agent/icons/AgentVariantIcon'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { isTuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent-config'
import { formatCompactModelLabel } from '../../../../../../shared/agent-session/journal/pelago-message-attribution'
import type { NativeChatNoticeLook } from '../../../../../../shared/native-chat/transcript/notices/native-chat-notice'

export type HarnessSwitchedLook = Extract<NativeChatNoticeLook, { kind: 'harness-switched' }>

export function hasHarnessSwitchDetails(look: HarnessSwitchedLook): boolean {
  return Boolean(
    look.fromModel ||
    look.toModel ||
    look.routingReason ||
    look.routingSource ||
    look.tier ||
    look.handoffMode ||
    look.handoffMessageCount !== undefined ||
    look.handoffChars !== undefined ||
    look.handoffPreview ||
    (look.handoffModifiedFiles && look.handoffModifiedFiles.length > 0)
  )
}

function isBotAnchorFile(path: string): boolean {
  const normalized = path.replaceAll('\\', '/').toUpperCase()
  return (
    normalized === 'MEMORY.MD' ||
    normalized.endsWith('/MEMORY.MD') ||
    normalized === 'SOUL.MD' ||
    normalized.endsWith('/SOUL.MD')
  )
}

export function useHarnessSwitchLabels() {
  const t = useTranslate()
  const handoffModeLabel = (mode: HarnessSwitchedLook['handoffMode']): string | null => {
    switch (mode) {
      case 'delta':
        return t('ztc.modelSwitch.handoffMode.delta', 'Delta resume')
      case 'excerpt':
        return t('ztc.modelSwitch.handoffMode.excerpt', 'Excerpt')
      case 'checkpoint':
        return t('ztc.modelSwitch.handoffMode.checkpoint', 'Smart summary')
      // The same program in a fresh conversation: no switch, and no row that would name it.
      case 'folded':
      case undefined:
        return null
    }
  }
  const routingSourceLabel = (source: HarnessSwitchedLook['routingSource']): string | null => {
    switch (source) {
      case 'user':
        return t('ztc.modelSwitch.source.user', 'Manual')
      case 'bot-self':
        return t('ztc.modelSwitch.source.botSelf', 'Self-routed')
      case 'policy':
        return t('ztc.modelSwitch.source.policy', 'Policy')
      case 'auto-route':
        return t('pelago.finops.source.autoRoute', 'Auto-routed')
      case 'escalation':
        return t('pelago.finops.source.escalation', 'Auto-escalated')
      case 'failover':
        return t('ztc.modelSwitch.source.failover', 'Failover')
      case 'fallback':
        return t('ztc.modelSwitch.source.fallback', 'Fallback')
      case undefined:
        return null
    }
  }
  const tierLabel = (tier: HarnessSwitchedLook['tier']): string | null => {
    switch (tier) {
      case 'economy':
        return t('ztc.modelSwitch.tier.economy', 'Economy')
      case 'balanced':
        return t('ztc.modelSwitch.tier.balanced', 'Balanced')
      case 'frontier':
        return t('ztc.modelSwitch.tier.frontier', 'Frontier')
      case undefined:
        return null
    }
  }
  return { t, handoffModeLabel, routingSourceLabel, tierLabel }
}

function AgentChip({
  agent,
  model,
  strong
}: {
  agent: string
  model?: string
  strong?: boolean
}): React.JSX.Element {
  const label = structuredAgentLabel(agent)
  const compactModel = model ? formatCompactModelLabel(model) : null
  return (
    <span
      className={
        strong
          ? 'inline-flex min-w-0 items-center gap-1 font-medium text-chat-foreground'
          : 'inline-flex min-w-0 items-center gap-1'
      }
    >
      {isTuiAgent(agent) ? (
        <span className="shrink-0">
          <AgentVariantIcon agent={agent} size={12} />
        </span>
      ) : null}
      <span className="truncate">{label}</span>
      {compactModel ? (
        <span className="max-w-30 truncate font-normal text-chat-foreground-faint">
          ({compactModel})
        </span>
      ) : null}
    </span>
  )
}

export function PelagoHarnessSwitchDetailsPopover({
  look,
  ariaLabel
}: {
  look: HarnessSwitchedLook
  ariaLabel: string
}): React.JSX.Element {
  const { t, handoffModeLabel, routingSourceLabel, tierLabel } = useHarnessSwitchLabels()
  const modeText = handoffModeLabel(look.handoffMode)
  const sourceText = routingSourceLabel(look.routingSource)
  const tierText = tierLabel(look.tier)
  const showInlineSource = look.routingSource && look.routingSource !== 'user' && sourceText
  const fullAriaLabel = [
    ariaLabel,
    look.toModel ? formatCompactModelLabel(look.toModel) : null,
    modeText,
    showInlineSource ? sourceText : null,
    tierText
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={fullAriaLabel}
          data-native-chat-harness-switched="true"
          className="inline-flex max-w-[80%] flex-wrap items-center justify-center gap-1.5 rounded-full border border-transparent px-2 py-0.5 text-xs text-chat-foreground-faint transition-colors hover:border-border hover:bg-foreground/10 hover:text-chat-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <AgentChip agent={look.fromAgent} model={look.fromModel} />
          <ArrowRight aria-hidden="true" className="size-3 shrink-0 opacity-60" />
          <AgentChip agent={look.toAgent} model={look.toModel} strong />
          {modeText ? (
            <span className="shrink-0 rounded bg-foreground/5 px-1.5 py-px text-3xs font-medium text-chat-foreground-faint">
              {modeText}
            </span>
          ) : null}
          {showInlineSource ? (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-foreground/5 px-1.5 py-px text-3xs font-medium text-chat-foreground-faint">
              <Sparkles aria-hidden="true" className="size-2.5 shrink-0" />
              {sourceText}
            </span>
          ) : null}
          {tierText ? (
            <span className="shrink-0 rounded border border-border px-1 py-px text-3xs text-chat-foreground-faint">
              {tierText}
            </span>
          ) : null}
          <ChevronDown aria-hidden="true" className="size-3 shrink-0 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="center"
        sideOffset={6}
        collisionPadding={8}
        className="w-80 max-w-(--radix-popover-content-available-width)"
      >
        <div className="space-y-2.5 p-3 text-left">
          <div className="space-y-1">
            <div className="text-xs font-medium text-foreground">
              {t('ztc.modelSwitch.detailsTitle', 'Context handoff details')}
            </div>
            <div className="flex flex-wrap items-center gap-1 text-2xs text-muted-foreground">
              <span className="font-medium text-foreground">
                {structuredAgentLabel(look.fromAgent)}
              </span>
              {look.fromModel ? (
                <span className="break-all font-mono">({look.fromModel})</span>
              ) : null}
              <ArrowRight aria-hidden="true" className="size-3 shrink-0" />
              <span className="font-medium text-foreground">
                {structuredAgentLabel(look.toAgent)}
              </span>
              {look.toModel ? <span className="break-all font-mono">({look.toModel})</span> : null}
            </div>
          </div>

          {sourceText || modeText || tierText || look.handoffMessageCount !== undefined ? (
            <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
              {modeText ? (
                <span className="rounded bg-muted px-1.5 py-0.5 text-foreground">{modeText}</span>
              ) : null}
              {sourceText ? (
                <span className="rounded bg-muted px-1.5 py-0.5">{sourceText}</span>
              ) : null}
              {tierText ? (
                <span className="rounded border border-border px-1.5 py-0.5">{tierText}</span>
              ) : null}
              {look.handoffMessageCount !== undefined ? (
                <span>
                  {t('ztc.modelSwitch.handoffStats', '{{count}} messages · {{chars}} chars', {
                    count: look.handoffMessageCount,
                    chars: look.handoffChars ?? 0
                  })}
                </span>
              ) : null}
            </div>
          ) : null}

          {look.routingReason ? (
            <div className="space-y-0.5">
              <div className="text-2xs font-medium text-muted-foreground">
                {t('ztc.modelSwitch.reasonLabel', 'Routing reason')}
              </div>
              <p className="break-words rounded-md bg-muted/50 px-2 py-1.5 text-xs text-foreground">
                {look.routingReason}
              </p>
            </div>
          ) : null}

          {look.handoffModifiedFiles && look.handoffModifiedFiles.length > 0 ? (
            <div className="space-y-1">
              <div className="flex items-center gap-1 text-2xs font-medium text-muted-foreground">
                <FileCode2 aria-hidden="true" className="size-3 shrink-0" />
                <span>
                  {t('ztc.modelSwitch.modifiedFilesLabel', 'Modified files ({{count}})', {
                    count: look.handoffModifiedFiles.length
                  })}
                </span>
              </div>
              <ul className="scrollbar-sleek max-h-24 space-y-0.5 overflow-y-auto rounded-md border border-border bg-muted/30 p-1.5 font-mono text-2xs text-foreground">
                {look.handoffModifiedFiles.map((filePath) => (
                  <li key={filePath} className="flex items-center justify-between gap-1.5">
                    <span className="truncate" title={filePath}>
                      {filePath}
                    </span>
                    {isBotAnchorFile(filePath) ? (
                      <span className="shrink-0 rounded bg-muted px-1 font-sans text-3xs text-muted-foreground">
                        {t('ztc.modelSwitch.anchorTag', 'Memory')}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {look.handoffPreview ? (
            <div className="space-y-1">
              <div className="text-2xs font-medium text-muted-foreground">
                {t('ztc.modelSwitch.previewLabel', 'Carried context preview (redacted)')}
              </div>
              <pre className="scrollbar-sleek max-h-44 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border bg-muted/40 p-2 font-mono text-2xs leading-relaxed text-foreground">
                {look.handoffPreview}
              </pre>
            </div>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  )
}
