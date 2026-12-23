// Real-time foolproof capability & trusted-trigger guard banner for `run_pipeline` event routes.
import { AlertTriangle, ShieldAlert, ShieldCheck, Wand2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  analyzePipelineSecurityScope,
  pipelineScopeRequiresTrustedLocalTools
} from '../../../../shared/ztc-bots/pelago-pipeline-security-scope'
import { classifyEventTypesTrust } from '../../../../shared/ztc-events/ztc-event-types'

export function ZtcEventPipelineTrustGuardBanner({
  selectedPipeline,
  rawPipelineId = '',
  pipelinesLoaded = false,
  allPipelines,
  eventTypes,
  allowTrustedTools,
  onEnableTrustedTools,
  onMigrateBareTopics
}: {
  selectedPipeline: PelagoPipelineDefinition | null
  rawPipelineId?: string
  pipelinesLoaded?: boolean
  allPipelines: readonly PelagoPipelineDefinition[]
  eventTypes: readonly string[]
  allowTrustedTools: boolean
  onEnableTrustedTools: () => void
  onMigrateBareTopics?: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const trust = classifyEventTypesTrust(eventTypes)

  const renderNoTrustedTriggerNotice = () => (
    <div
      role="status"
      data-pelago-event-trust-warning="no-trusted-trigger"
      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2.5 py-2 text-3xs text-foreground"
    >
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-status-warning-text" aria-hidden />
        <p className="leading-snug">
          {t(
            'ztc.events.editor.trustGuard.noTrustedTrigger',
            'Trusted local tools is enabled, but none of the selected triggers are trusted local owner events (local.git.changed, local.pr.checks_finished, local.webhook.*, automation.*, card.action).'
          )}
        </p>
      </div>
      {trust.migratableBareTopics.length > 0 && onMigrateBareTopics ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          data-pelago-event-fix-migrate-topics=""
          onClick={onMigrateBareTopics}
        >
          <Wand2 className="size-3" aria-hidden />
          <span>
            {t('ztc.events.editor.trustGuard.migrateTopicsBtn', 'Use local.webhook.* namespace')}
          </span>
        </Button>
      ) : null}
    </div>
  )

  if (!selectedPipeline) {
    const unknownId = pipelinesLoaded && rawPipelineId.trim().length > 0
    if (!unknownId && !(allowTrustedTools && !trust.anyTrusted)) {
      return null
    }
    return (
      <div className="flex flex-col gap-1.5">
        {unknownId ? (
          <div
            role="status"
            data-pelago-event-trust-warning="unknown-pipeline"
            className="flex items-start gap-2 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2.5 py-2 text-3xs text-foreground"
          >
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-status-warning-text" aria-hidden />
            <p className="leading-snug">
              {t(
                'ztc.events.editor.trustGuard.unknownPipelineId',
                'Pipeline "{{id}}" was not found on this host — tool permission requirements cannot be verified until it is deployed.',
                { id: rawPipelineId.trim() }
              )}
            </p>
          </div>
        ) : null}
        {allowTrustedTools && !trust.anyTrusted ? renderNoTrustedTriggerNotice() : null}
      </div>
    )
  }

  const scope = analyzePipelineSecurityScope(
    allPipelines,
    selectedPipeline.rootNode,
    selectedPipeline.pipelineId
  )
  const needsTrusted = pipelineScopeRequiresTrustedLocalTools(scope)
  if (!needsTrusted) {
    return allowTrustedTools && !trust.anyTrusted ? renderNoTrustedTriggerNotice() : null
  }

  const capLabels: string[] = []
  if (scope.hasToolCapableAgentStep) {
    capLabels.push(t('ztc.events.editor.trustGuard.capTools', 'tool-enabled employee steps'))
  }
  if (scope.hasShell) {
    capLabels.push(t('ztc.events.editor.trustGuard.capShell', 'command quality gates'))
  }
  if (scope.hasFileExtraction) {
    capLabels.push(t('ztc.events.editor.trustGuard.capFiles', 'local document extraction'))
  }
  if (scope.hasRemote) {
    capLabels.push(t('ztc.events.editor.trustGuard.capRemote', 'cross-team A2A calls'))
  }
  if (scope.unresolvedChildIds.length > 0) {
    capLabels.push(
      t('ztc.events.editor.trustGuard.capUnresolvedChild', 'unresolved sub-pipeline ({{ids}})', {
        ids: scope.unresolvedChildIds.join(', ')
      })
    )
  }
  const capabilitiesText = capLabels.join(' / ')

  const showMissingOptIn = !allowTrustedTools && trust.anyTrusted
  const showUntrustedTriggers = trust.untrustedPatterns.length > 0
  if (!showMissingOptIn && !showUntrustedTriggers) {
    return null
  }

  return (
    <div className="flex flex-col gap-1.5">
      {showMissingOptIn ? (
        <div
          role="alert"
          data-pelago-event-trust-warning="missing-opt-in"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2.5 py-2 text-3xs text-foreground"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-status-warning-text" aria-hidden />
            <p className="leading-snug">
              {t(
                'ztc.events.editor.trustGuard.missingOptIn',
                'This pipeline uses {{capabilities}}, which will be blocked at runtime unless you enable "Allow trusted local owner events to run tool-enabled steps".',
                { capabilities: capabilitiesText }
              )}
            </p>
          </div>
          <Button
            type="button"
            size="xs"
            variant="secondary"
            data-pelago-event-fix-enable-trusted=""
            onClick={onEnableTrustedTools}
          >
            <ShieldCheck className="size-3" aria-hidden />
            <span>
              {t('ztc.events.editor.trustGuard.enableNowBtn', 'Enable trusted local tools')}
            </span>
          </Button>
        </div>
      ) : null}

      {showUntrustedTriggers ? (
        <div
          role="alert"
          data-pelago-event-trust-warning="untrusted-triggers"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2.5 py-2 text-3xs text-foreground"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-status-warning-text" aria-hidden />
            <p className="leading-snug">
              {t(
                'ztc.events.editor.trustGuard.untrustedTriggers',
                'Trigger(s) {{triggers}} are not trusted local owner events, so {{capabilities}} will be blocked when they fire. Use local.webhook.<topic> for local scripts.',
                {
                  triggers: trust.untrustedPatterns.join(', '),
                  capabilities: capabilitiesText
                }
              )}
            </p>
          </div>
          {trust.migratableBareTopics.length > 0 && onMigrateBareTopics ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              data-pelago-event-fix-migrate-topics=""
              onClick={onMigrateBareTopics}
            >
              <Wand2 className="size-3" aria-hidden />
              <span>
                {t(
                  'ztc.events.editor.trustGuard.migrateTopicsBtn',
                  'Use local.webhook.* namespace'
                )}
              </span>
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
