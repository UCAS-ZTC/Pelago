// Presentational secret-warning and dry-run import preview panels inside PelagoCompanySnapshotDialog.
import { useId } from 'react'
import { AlertTriangle, Info, ShieldAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import type {
  PelagoSnapshotImportMode,
  PelagoSnapshotSecretFinding
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import type { PelagoSnapshotPreviewSummary } from './pelago-company-snapshot-import'

const MAX_VISIBLE_FINDINGS = 12

export function PelagoSnapshotSecretWarningPanel({
  findings,
  onCancel,
  onRedactAndExport
}: {
  findings: readonly PelagoSnapshotSecretFinding[]
  onCancel: () => void
  onRedactAndExport: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const hiddenCount = Math.max(0, findings.length - MAX_VISIBLE_FINDINGS)
  return (
    <div className="space-y-2.5 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
      <div className="flex items-start gap-2 text-foreground">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
        <div className="space-y-0.5">
          <div className="font-semibold">
            {t(
              'pelago.snapshot.secretsBlockedTitle',
              'Export paused: {{count}} sensitive pattern(s) detected',
              { count: findings.length }
            )}
          </div>
          <p className="text-2xs text-muted-foreground">
            {t(
              'pelago.snapshot.secretsBlockedDesc',
              'API keys, webhook tokens, bearer tokens, private keys, credentialed URLs, or local home paths were found. Redact before downloading or cancel.'
            )}
          </p>
        </div>
      </div>
      <div className="scrollbar-sleek max-h-28 space-y-1 overflow-y-auto rounded border border-border/70 bg-background/80 p-2 font-mono text-3xs">
        {findings.slice(0, MAX_VISIBLE_FINDINGS).map((finding) => (
          <div
            key={`${finding.path}:${finding.kind}:${finding.offset}`}
            className="flex items-center justify-between gap-2"
          >
            <span className="truncate text-foreground">{finding.path}</span>
            <span className="shrink-0 text-muted-foreground">{finding.maskedPreview}</span>
          </div>
        ))}
        {hiddenCount > 0 ? (
          <div className="pt-0.5 font-sans text-3xs text-muted-foreground">
            {t('pelago.snapshot.moreFindings', '+{{count}} more finding(s) will also be redacted', {
              count: hiddenCount
            })}
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" size="xs" variant="ghost" onClick={onCancel}>
          {t('pelago.common.cancel', 'Cancel')}
        </Button>
        <Button type="button" size="xs" onClick={onRedactAndExport}>
          {t('pelago.snapshot.redactAndExportBtn', 'Redact & export')}
        </Button>
      </div>
    </div>
  )
}

export function PelagoSnapshotImportPreviewPanel({
  fileName,
  diff,
  secretFindings,
  importMode,
  includeShellRules,
  includePrivateNetwork,
  includeAutonomousPolicy = false,
  busy,
  onModeChange,
  onIncludeShellRulesChange,
  onIncludePrivateNetworkChange,
  onIncludeAutonomousPolicyChange
}: {
  fileName: string
  diff: PelagoSnapshotPreviewSummary
  secretFindings: readonly PelagoSnapshotSecretFinding[]
  importMode: PelagoSnapshotImportMode
  includeShellRules: boolean
  includePrivateNetwork: boolean
  includeAutonomousPolicy?: boolean
  busy: boolean
  onModeChange: (mode: PelagoSnapshotImportMode) => void
  onIncludeShellRulesChange: (checked: boolean) => void
  onIncludePrivateNetworkChange: (checked: boolean) => void
  onIncludeAutonomousPolicyChange?: (checked: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const shellCheckboxId = useId()
  const privateNetCheckboxId = useId()
  const autonomousCheckboxId = useId()
  return (
    <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="truncate font-semibold text-foreground">{fileName}</span>
        <div
          role="group"
          aria-label={t('pelago.snapshot.importModeAria', 'Snapshot import mode')}
          className="inline-flex gap-0.5 rounded-md border border-border bg-background p-0.5"
        >
          {(['merge', 'replace'] as const).map((mode) => (
            <Button
              key={mode}
              type="button"
              size="xs"
              variant={importMode === mode ? 'secondary' : 'ghost'}
              disabled={busy}
              aria-pressed={importMode === mode}
              onClick={() => onModeChange(mode)}
            >
              {mode === 'merge'
                ? t('pelago.snapshot.modeMerge', 'Merge (fill missing)')
                : t('pelago.snapshot.modeReplace', 'Replace (overwrite)')}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 text-2xs tabular-nums">
        <div className="rounded-md border border-border/70 bg-background/80 px-2.5 py-1.5">
          <div className="text-3xs text-muted-foreground">
            {t('pelago.snapshot.diffDepts', 'Departments')}
          </div>
          <div className="font-medium text-foreground">
            +{diff.departmentsToAdd} / ~{diff.departmentsToUpdate} / ={diff.departmentsToSkip}
          </div>
        </div>
        <div className="rounded-md border border-border/70 bg-background/80 px-2.5 py-1.5">
          <div className="text-3xs text-muted-foreground">
            {t('pelago.snapshot.diffRules', 'Event Rules')}
          </div>
          <div className="font-medium text-foreground">
            +{diff.rulesToAdd} / ~{diff.rulesToUpdate} / ={diff.rulesToSkip}
          </div>
        </div>
        <div className="rounded-md border border-border/70 bg-background/80 px-2.5 py-1.5">
          <div className="text-3xs text-muted-foreground">
            {t('pelago.snapshot.diffPipelines', 'SOP Pipelines')}
          </div>
          <div className="font-medium text-foreground">
            +{diff.pipelinesToAdd} / ~{diff.pipelinesToUpdate} / ={diff.pipelinesToSkip}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {diff.modelOverridesCount > 0 ? (
          <Badge variant="outline">
            {t('pelago.snapshot.diffOverrides', '{{count}} model override(s)', {
              count: diff.modelOverridesCount
            })}
          </Badge>
        ) : null}
        {diff.willUpdateGovernance ? (
          <Badge variant="secondary">
            {t('pelago.snapshot.diffGovernance', 'Governance settings')}
          </Badge>
        ) : null}
        {diff.willUpdateDefaults ? (
          <Badge variant="secondary">{t('pelago.snapshot.diffDefaults', 'Shared defaults')}</Badge>
        ) : null}
        {diff.willUpdateSoul ? <Badge variant="secondary">SOUL.md</Badge> : null}
        {diff.willUpdateMemory ? (
          <Badge variant="secondary">
            {diff.memoryFactsToAdd > 0 ? `MEMORY.md (+${diff.memoryFactsToAdd})` : 'MEMORY.md'}
          </Badge>
        ) : null}
        {diff.sharedTopicsToAdd > 0 || diff.sharedTopicsToUpdate > 0 ? (
          <Badge variant="outline">
            <span className="tabular-nums">
              {t('pelago.snapshot.diffTopics', 'Topics: +{{add}} / ~{{update}}', {
                add: diff.sharedTopicsToAdd,
                update: diff.sharedTopicsToUpdate
              })}
            </span>
          </Badge>
        ) : null}
        {diff.botsToAdd > 0 || diff.botsToUpdate > 0 ? (
          <Badge variant="outline">
            <span className="tabular-nums">
              {t('pelago.snapshot.diffEmployees', 'Employees: +{{add}} / ~{{update}}', {
                add: diff.botsToAdd,
                update: diff.botsToUpdate
              })}
            </span>
          </Badge>
        ) : null}
        {diff.willUpdateCompanyPolicy ? (
          <Badge variant="secondary">
            {t('pelago.snapshot.diffCompanyPolicy', 'Routing policy')}
          </Badge>
        ) : null}
        {diff.modelFabricProvidersToAdd > 0 || diff.modelFabricProvidersToUpdate > 0 ? (
          <Badge variant="outline">
            <span className="tabular-nums">
              {t('pelago.snapshot.diffProviders', 'Providers: +{{add}} / ~{{update}}', {
                add: diff.modelFabricProvidersToAdd,
                update: diff.modelFabricProvidersToUpdate
              })}
            </span>
          </Badge>
        ) : null}
        {diff.modelFabricRouteGroupsToAdd > 0 || diff.modelFabricRouteGroupsToUpdate > 0 ? (
          <Badge variant="outline">
            <span className="tabular-nums">
              {t('pelago.snapshot.diffRouteGroups', 'Route groups: +{{add}} / ~{{update}}', {
                add: diff.modelFabricRouteGroupsToAdd,
                update: diff.modelFabricRouteGroupsToUpdate
              })}
            </span>
          </Badge>
        ) : null}
        {diff.a2aPeersToAdd > 0 || diff.a2aPeersToUpdate > 0 ? (
          <Badge variant="outline">
            <span className="tabular-nums">
              {t('pelago.snapshot.diffA2aPeers', 'A2A Peers: +{{add}} / ~{{update}}', {
                add: diff.a2aPeersToAdd,
                update: diff.a2aPeersToUpdate
              })}
            </span>
          </Badge>
        ) : null}
        {diff.remoteAgentPipelineCount > 0 ? (
          <Badge variant="outline">
            <span className="tabular-nums">
              {t('pelago.snapshot.diffRemoteSteps', '{{count}} remote A2A pipeline(s)', {
                count: diff.remoteAgentPipelineCount
              })}
            </span>
          </Badge>
        ) : null}
        {diff.scheduledPipelineCount > 0 ? (
          <Badge variant="outline">
            <span className="tabular-nums">
              {t('pelago.snapshot.diffSchedulesDisarmed', '{{count}} schedule(s) (imported off)', {
                count: diff.scheduledPipelineCount
              })}
            </span>
          </Badge>
        ) : null}
      </div>

      {diff.modelFabricProvidersMissingKeys > 0 ? (
        <div
          role="alert"
          className="flex items-start gap-1.5 text-3xs text-[color-mix(in_srgb,var(--destructive)_82%,var(--foreground))]"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            {t(
              'pelago.snapshot.providersMissingKeysWarn',
              '{{count}} imported provider(s) require API keys after import (zero keys are stored in snapshots).',
              { count: diff.modelFabricProvidersMissingKeys }
            )}
          </span>
        </div>
      ) : null}

      {diff.modelFabricUnsupported ? (
        <div className="flex items-start gap-1.5 text-3xs text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            {t(
              'pelago.snapshot.providersLegacySkipHint',
              'Target host does not support Model Fabric yet — custom providers in this snapshot will be skipped.'
            )}
          </span>
        </div>
      ) : null}

      {diff.crossHostRuleCount > 0 ? (
        <div className="flex items-start gap-1.5 text-3xs text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            {t(
              'pelago.snapshot.crossHostRulesHint',
              '{{count}} event rule(s) reference specific employee or automation IDs — re-select targets after importing onto a different host.',
              { count: diff.crossHostRuleCount }
            )}
          </span>
        </div>
      ) : null}

      {diff.botsChiefOrSoulCount > 0 ? (
        <div
          role="alert"
          className="flex items-start gap-1.5 text-3xs text-[color-mix(in_srgb,var(--destructive)_82%,var(--foreground))]"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            {t(
              'pelago.snapshot.botsChiefOrSoulWarn',
              '{{count}} imported employee(s) assign a Chief role or custom SOUL instructions — verify this snapshot is from a trusted source.',
              { count: diff.botsChiefOrSoulCount }
            )}
          </span>
        </div>
      ) : null}

      {secretFindings.length > 0 ? (
        <div
          role="alert"
          className="flex items-center gap-1.5 text-3xs text-[color-mix(in_srgb,var(--destructive)_82%,var(--foreground))]"
        >
          <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
          <span>
            {t(
              'pelago.snapshot.incomingSecretsWarn',
              'Warning: incoming file contains {{count}} secret-like pattern(s). Verify before importing.',
              { count: secretFindings.length }
            )}
          </span>
        </div>
      ) : null}

      {diff.autonomousPolicyEscalation ? (
        <div className="space-y-2 rounded-md border border-destructive/40 bg-destructive/10 p-2">
          <div role="alert" className="flex items-start gap-1.5 text-3xs text-destructive">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              {t(
                'pelago.snapshot.autonomousPolicyWarn',
                'Warning: this snapshot weakens governance policy from {{from}} to {{to}} (employees can execute broader org & config changes without owner approval).',
                diff.autonomousPolicyEscalation
              )}
            </span>
          </div>
          <div className="flex items-start gap-2">
            <Checkbox
              id={autonomousCheckboxId}
              className="mt-0.5"
              checked={includeAutonomousPolicy}
              disabled={busy}
              onCheckedChange={(checked) => onIncludeAutonomousPolicyChange?.(checked === true)}
            />
            <Label htmlFor={autonomousCheckboxId} variant="control">
              <span className="text-2xs">
                {t(
                  'pelago.snapshot.includeAutonomousPolicy',
                  'Allow switching governance policy from {{from}} to {{to}} (skipped by default for safety)',
                  diff.autonomousPolicyEscalation
                )}
              </span>
            </Label>
          </div>
        </div>
      ) : null}

      {diff.shellCommandRuleCount + diff.shellGatePipelineCount > 0 ? (
        <div className="flex items-start gap-2 rounded-md border border-border bg-background/80 p-2">
          <Checkbox
            id={shellCheckboxId}
            className="mt-0.5"
            checked={includeShellRules}
            disabled={busy}
            onCheckedChange={(checked) => onIncludeShellRulesChange(checked === true)}
          />
          <Label htmlFor={shellCheckboxId} variant="control">
            <span className="text-2xs">
              {t(
                'pelago.snapshot.includeShellRulesAndPipelines',
                'Include {{count}} shell command rule(s) / shell-gate SOP pipeline(s) (skipped by default for safety)',
                { count: diff.shellCommandRuleCount + diff.shellGatePipelineCount }
              )}
            </span>
          </Label>
        </div>
      ) : null}

      {diff.modelFabricPrivateNetworkCount + diff.a2aPeersPrivateNetworkCount > 0 ? (
        <div className="flex items-start gap-2 rounded-md border border-border bg-background/80 p-2">
          <Checkbox
            id={privateNetCheckboxId}
            className="mt-0.5"
            checked={includePrivateNetwork}
            disabled={busy}
            onCheckedChange={(checked) => onIncludePrivateNetworkChange(checked === true)}
          />
          <Label htmlFor={privateNetCheckboxId} variant="control">
            <span className="text-2xs">
              {t(
                'pelago.snapshot.includePrivateNetworkAll',
                'Allow private LAN access for {{count}} imported provider(s) / A2A peer(s) (disabled by default for safety)',
                { count: diff.modelFabricPrivateNetworkCount + diff.a2aPeersPrivateNetworkCount }
              )}
            </span>
          </Label>
        </div>
      ) : null}
    </div>
  )
}
