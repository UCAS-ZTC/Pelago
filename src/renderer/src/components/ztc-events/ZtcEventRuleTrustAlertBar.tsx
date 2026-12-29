// Form-level summary & 1-click remediation alert for tool-capable SOP pipeline event routes.
import { AlertTriangle, ShieldCheck, Wand2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  analyzePipelineSecurityScope,
  pipelineScopeRequiresTrustedLocalTools
} from '../../../../shared/ztc-bots/pelago-pipeline-security-scope'
import {
  classifyEventTypesTrust,
  type ZtcEventRoute
} from '../../../../shared/ztc-events/ztc-event-types'

export type EventFormTrustSummary = {
  missingOptInCount: number
  needsTopicMigration: boolean
  toolCapableRouteCount: number
}

export function summarizeEventFormPipelineTrust(
  eventTypes: readonly string[],
  routes: readonly ZtcEventRoute[],
  pipelines: readonly PelagoPipelineDefinition[] | undefined
): EventFormTrustSummary {
  if (!pipelines || pipelines.length === 0) {
    return { missingOptInCount: 0, needsTopicMigration: false, toolCapableRouteCount: 0 }
  }
  const trust = classifyEventTypesTrust(eventTypes)
  let toolCapableRouteCount = 0
  let missingOptInCount = 0
  for (const route of routes) {
    if (route.action.kind !== 'run_pipeline') {
      continue
    }
    const targetId = route.action.pipelineId.trim()
    const def = pipelines.find((p) => p.pipelineId === targetId)
    if (!def) {
      continue
    }
    const scope = analyzePipelineSecurityScope(pipelines, def.rootNode, def.pipelineId)
    if (!pipelineScopeRequiresTrustedLocalTools(scope)) {
      continue
    }
    toolCapableRouteCount += 1
    if (route.action.allowTrustedTools !== true) {
      missingOptInCount += 1
    }
  }
  if (toolCapableRouteCount === 0) {
    return { missingOptInCount: 0, needsTopicMigration: false, toolCapableRouteCount: 0 }
  }
  const canEnableTrusted = trust.anyTrusted || trust.migratableBareTopics.length > 0
  return {
    missingOptInCount: canEnableTrusted ? missingOptInCount : 0,
    needsTopicMigration: trust.migratableBareTopics.length > 0,
    toolCapableRouteCount
  }
}

export function applyTrustedOptInToToolRoutes(
  routes: readonly ZtcEventRoute[],
  pipelines: readonly PelagoPipelineDefinition[] | undefined
): ZtcEventRoute[] {
  if (!pipelines) {
    return [...routes]
  }
  return routes.map((route) => {
    if (route.action.kind !== 'run_pipeline' || route.action.allowTrustedTools === true) {
      return route
    }
    const targetId = route.action.pipelineId.trim()
    const def = pipelines.find((p) => p.pipelineId === targetId)
    if (!def) {
      return route
    }
    const scope = analyzePipelineSecurityScope(pipelines, def.rootNode, def.pipelineId)
    return pipelineScopeRequiresTrustedLocalTools(scope)
      ? { ...route, action: { ...route.action, allowTrustedTools: true } }
      : route
  })
}

export function ZtcEventRuleTrustAlertBar({
  summary,
  onEnableAllTrusted,
  onMigrateAndEnableAll
}: {
  summary: EventFormTrustSummary
  onEnableAllTrusted: () => void
  onMigrateAndEnableAll: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const showCombined = summary.needsTopicMigration && summary.missingOptInCount > 0
  const showMissingOnly = !summary.needsTopicMigration && summary.missingOptInCount > 0
  const showMigrateOnly = summary.needsTopicMigration && summary.missingOptInCount === 0
  if (!showCombined && !showMissingOnly && !showMigrateOnly) {
    return null
  }
  return (
    <div
      role="alert"
      data-pelago-event-form-trust-alert=""
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-3 py-2 text-2xs text-foreground"
    >
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <AlertTriangle className="size-3.5 shrink-0 text-status-warning-text" aria-hidden />
        <span>
          {showCombined
            ? t(
                'ztc.events.editor.trustGuard.formCombinedAlert',
                '{{count}} workflows in this rule need your permission and another event name before the rule can start them.',
                { count: summary.missingOptInCount }
              )
            : showMigrateOnly
              ? t(
                  'ztc.events.editor.trustGuard.formMigrateAlert',
                  '{{count}} workflows in this rule can\'t be started by this event name. The name of an event from a program on this computer must begin with local.webhook.',
                  { count: summary.toolCapableRouteCount }
                )
              : t(
                  'ztc.events.editor.trustGuard.formSummaryAlert',
                  '{{count}} workflows in this rule need your permission before the rule can start them.',
                  { count: summary.missingOptInCount }
                )}
        </span>
      </span>
      {showCombined || showMigrateOnly ? (
        <Button
          type="button"
          size="xs"
          variant="secondary"
          data-pelago-event-form-fix-all=""
          onClick={onMigrateAndEnableAll}
        >
          <Wand2 className="size-3" aria-hidden />
          <span>
            {showCombined
              ? t(
                  'ztc.events.editor.trustGuard.migrateAndEnableAllBtn',
                  'Change the name and allow'
                )
              : t(
                  'ztc.events.editor.trustGuard.migrateTopicsBtn',
                  'Use a name for programs on this computer (local.webhook.…)'
                )}
          </span>
        </Button>
      ) : (
        <Button
          type="button"
          size="xs"
          variant="secondary"
          data-pelago-event-form-fix-all=""
          onClick={onEnableAllTrusted}
        >
          <ShieldCheck className="size-3" aria-hidden />
          <span>
            {t('ztc.events.editor.trustGuard.enableAllBtn', 'Allow all')}
          </span>
        </Button>
      )}
    </div>
  )
}
