// Collapsible Department/Bot Model Toolbox & Budget override panel embedded in Inspectors and Bot Settings.
import React, { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, SlidersHorizontal } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import {
  pelagoRoutingModeLabel,
  pelagoTierLabel
} from '@/components/settings/bots/ztc-shared/pelago-model-registry-labels'
import type { ZtcSharedRuntimeTarget } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoModelPolicy } from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import { PelagoModelPolicyOverrideForm } from './PelagoModelPolicyOverrideForm'

function policyHasAnyOverride(policy: PelagoModelPolicy | null | undefined): boolean {
  if (!policy) {
    return false
  }
  return Boolean(
    policy.inheritParent !== undefined ||
    policy.routingMode ||
    policy.maxTier ||
    policy.externalMaxTier ||
    policy.allowedAgents !== undefined ||
    policy.quotaFailover !== undefined ||
    policy.escalateOnFailure !== undefined ||
    policy.smartCheckpoint !== undefined ||
    policy.budget ||
    policy.tierChains ||
    policy.specialtyChains ||
    policy.taskRules
  )
}

export function PelagoModelPolicyOverrideSection({
  scope,
  deptId,
  botId,
  initialPolicy,
  target,
  disabled,
  onSaved
}: {
  scope: 'department' | 'bot'
  deptId?: string
  botId?: string
  initialPolicy?: PelagoModelPolicy | null
  target?: ZtcSharedRuntimeTarget
  disabled?: boolean
  onSaved?: (next: PelagoModelPolicy | null) => void | Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(false)
  const propKey = `${scope}:${deptId ?? ''}:${botId ?? ''}:${JSON.stringify(initialPolicy ?? null)}`
  // Optimistically show just-saved policy while the 500ms debounced bot-catalog refresh completes.
  const [optimistic, setOptimistic] = useState<{
    baseKey: string
    policy: PelagoModelPolicy | null
  } | null>(null)
  const effectivePolicy =
    optimistic && optimistic.baseKey === propKey ? optimistic.policy : initialPolicy
  const hasOverride = policyHasAnyOverride(effectivePolicy)

  const summaryText = useMemo(() => {
    if (!hasOverride || !effectivePolicy) {
      return t('ztc.modelOverride.inheriting', 'Inheriting parent policy')
    }
    const parts: string[] = []
    if (effectivePolicy.routingMode) {
      parts.push(pelagoRoutingModeLabel(t, effectivePolicy.routingMode))
    }
    if (effectivePolicy.maxTier) {
      parts.push(`≤ ${pelagoTierLabel(t, effectivePolicy.maxTier)}`)
    }
    if (effectivePolicy.allowedAgents !== undefined) {
      parts.push(
        t('ztc.modelOverride.agentCount', '{{count}} providers', {
          count: effectivePolicy.allowedAgents.length
        })
      )
    }
    if (effectivePolicy.budget?.dailyHardUsd !== undefined) {
      parts.push(
        t('ztc.modelOverride.perDaySummary', '${{usd}}/d', {
          usd: effectivePolicy.budget.dailyHardUsd
        })
      )
    }
    return parts.join(' · ') || t('ztc.modelOverride.custom', 'Custom')
  }, [effectivePolicy, hasOverride, t])

  const syncKey = `${scope}:${deptId ?? ''}:${botId ?? ''}:${JSON.stringify(effectivePolicy ?? null)}`

  return (
    <div className="rounded-lg border border-border/80 bg-muted/15 px-3 py-2">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 rounded-sm text-left text-xs font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {expanded ? (
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          )}
          <SlidersHorizontal
            className="size-3.5 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <span className="truncate">{t('ztc.modelOverride.title', 'Model Toolbox & Budget')}</span>
        </span>
        <Badge variant={hasOverride ? 'secondary' : 'outline'}>
          <span className="max-w-36 truncate text-3xs" title={summaryText}>
            {summaryText}
          </span>
        </Badge>
      </button>
      {expanded ? (
        <PelagoModelPolicyOverrideForm
          key={syncKey}
          scope={scope}
          deptId={deptId}
          botId={botId}
          initialPolicy={effectivePolicy}
          hasOverride={hasOverride}
          target={target}
          disabled={disabled}
          onSaved={async (next) => {
            setOptimistic({ baseKey: propKey, policy: next })
            await onSaved?.(next)
          }}
        />
      ) : null}
    </div>
  )
}
