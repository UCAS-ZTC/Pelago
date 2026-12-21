// Agent Step editor fields: employee selector, output mode, conditional extractConfig, tier pills & prompt chips.
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import {
  PELAGO_ROUTABLE_TIERS,
  type PelagoRoutableTier
} from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import {
  PELAGO_PIPELINE_OUTPUT_MODES,
  PELAGO_PIPELINE_PERSONA_MODES,
  PELAGO_PIPELINE_STEP_MODES,
  type PelagoPipelineAgentStepNode,
  type PelagoPipelineOutputMode,
  type PelagoPipelinePersonaMode,
  type PelagoPipelineStepExecutionMode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  pelagoTierActiveClass,
  pelagoTierLabel
} from '../settings/bots/ztc-shared/pelago-model-registry-labels'
import { PelagoPipelineSinksEditor } from './PelagoPipelineSinksEditor'

const PROMPT_CHIPS = [
  '{{input.topic}}',
  '{{prev.summary}}',
  '{{prev.artifactId}}',
  '{{loop.feedback}}',
  '{{workspace.path}}',
  '{{workspace.branch}}'
] as const

function parseOutputMode(raw: string): PelagoPipelineOutputMode {
  return PELAGO_PIPELINE_OUTPUT_MODES.find((m) => m === raw) ?? 'text'
}

function parseExecutionMode(raw: string): PelagoPipelineStepExecutionMode {
  return PELAGO_PIPELINE_STEP_MODES.find((m) => m === raw) ?? 'auto'
}

function parsePersonaMode(raw: string): PelagoPipelinePersonaMode {
  return PELAGO_PIPELINE_PERSONA_MODES.find((m) => m === raw) ?? 'inherit'
}

export function PelagoPipelineAgentStepFields({
  node,
  bots,
  onChange
}: {
  node: PelagoPipelineAgentStepNode
  bots: readonly Bot[]
  onChange: (next: PelagoPipelineAgentStepNode) => void
}): React.JSX.Element {
  const t = useTranslate()

  const handleOutputModeChange = (raw: string) => {
    const mode = parseOutputMode(raw)
    if (mode === 'verified_artifact') {
      onChange({
        ...node,
        outputMode: mode,
        extractConfig: node.extractConfig ?? {
          textTemplate: '{{input.sourceText}}',
          filePathTemplate: '{{input.filePath}}',
          classes: ['finding', 'metric'],
          groundingPolicy: 'annotate',
          passes: 1
        }
      })
      return
    }
    const { extractConfig: _dropped, ...rest } = node
    onChange({ ...rest, outputMode: mode })
  }

  return (
    <>
      <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
        <Select
          value={node.botTarget}
          onValueChange={(botTarget) => onChange({ ...node, botTarget })}
        >
          <SelectTrigger size="sm" density="compact" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="$chief">
              {t('pelago.pipelines.targetChief', '$chief (Chief of Staff)')}
            </SelectItem>
            <SelectItem value="$manager">
              {t('pelago.pipelines.targetManager', '$manager (Manager)')}
            </SelectItem>
            {bots.map((bot) => (
              <SelectItem key={bot.id} value={bot.id}>
                {bot.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={node.outputMode ?? 'text'} onValueChange={handleOutputModeChange}>
          <SelectTrigger size="sm" density="compact" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="text">{t('pelago.pipelines.outText', 'Output: Text')}</SelectItem>
            <SelectItem value="json">
              {t('pelago.pipelines.outJson', 'Output: Structured JSON')}
            </SelectItem>
            <SelectItem value="verified_artifact">
              {t('pelago.pipelines.outArtifact', 'Output: VerifiedArtifact (extract_grounded)')}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Select
            value={node.executionMode ?? 'auto'}
            onValueChange={(val) => onChange({ ...node, executionMode: parseExecutionMode(val) })}
          >
            <SelectTrigger size="sm" density="compact" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">
                {t('pelago.pipelines.execAuto', 'Execution: Auto')}
              </SelectItem>
              <SelectItem value="direct_http">
                {t('pelago.pipelines.execDirectHttp', 'Execution: Direct HTTP (Eval & A2A)')}
              </SelectItem>
              <SelectItem value="delegation">
                {t('pelago.pipelines.execDelegation', 'Execution: Tool Delegation')}
              </SelectItem>
              <SelectItem value="headless">
                {t('pelago.pipelines.execHeadless', 'Execution: Headless Subrun')}
              </SelectItem>
            </SelectContent>
          </Select>
          <p className="text-3xs text-muted-foreground">
            {node.executionMode === 'direct_http'
              ? t(
                  'pelago.pipelines.execDirectHttpHint',
                  'Model Routing Center HTTP — eligible for Sandbox Eval and read-only A2A (when stateless & no sinks/shell gates).'
                )
              : t(
                  'pelago.pipelines.execAutoHint',
                  'Select Direct HTTP for zero-side-effect Sandbox Eval, or Tool Delegation to edit code in the bound workspace.'
                )}
          </p>
        </div>

        <div className="flex flex-col gap-1">
          <Select
            value={node.personaMode ?? 'inherit'}
            onValueChange={(val) => onChange({ ...node, personaMode: parsePersonaMode(val) })}
          >
            <SelectTrigger
              size="sm"
              density="compact"
              className="w-full"
              aria-label={t('pelago.pipelines.personaModeLabel', 'Employee Persona & Memory')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="inherit">
                {t('pelago.pipelines.personaInherit', 'Persona: Inherit Soul & Dept Memory')}
              </SelectItem>
              <SelectItem value="stateless">
                {t('pelago.pipelines.personaStateless', 'Persona: Stateless Pure Task (A2A Safe)')}
              </SelectItem>
            </SelectContent>
          </Select>
          <p className="text-3xs text-muted-foreground">
            {node.personaMode === 'stateless'
              ? t(
                  'pelago.pipelines.personaStatelessHint',
                  'Zero private soul or memory injected — safe for external/cross-instance skills.'
                )
              : t(
                  'pelago.pipelines.personaInheritHint',
                  'Injects employee SOUL, company charter & department memory on local owner runs.'
                )}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="shrink-0 text-3xs text-muted-foreground">
            {t('pelago.pipelines.outputKeyLabel', 'Output Key (state):')}
          </span>
          <Input
            variant="code"
            density="compact"
            className="min-w-36 flex-1"
            aria-label={t('pelago.pipelines.outputKeyLabel', 'Output Key (state):')}
            value={node.outputKey ?? ''}
            placeholder={t('pelago.pipelines.outputKeyPlaceholder', 'e.g. summary_report -> {{state.summary_report}}')}
            onChange={(e) => {
              const cleaned = e.target.value.trim()
              onChange({ ...node, outputKey: cleaned || undefined })
            }}
          />
          {node.outputKey ? (
            <span className="max-w-full truncate rounded border border-border/70 bg-muted/30 px-1.5 py-0.5 font-mono text-3xs text-muted-foreground">
              {`{{state.${node.outputKey}}}`}
            </span>
          ) : null}
        </div>
        {node.outputKey && !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(node.outputKey) ? (
          <p role="alert" className="text-3xs text-destructive">
            {t(
              'pelago.pipelines.outputKeyInvalid',
              'Use letters, digits, or underscores starting with a letter/underscore.'
            )}
          </p>
        ) : null}
      </div>

      {node.outputMode === 'verified_artifact' ? (
        <div className="grid grid-cols-1 gap-2 rounded-lg border border-dashed border-border bg-muted/20 p-2 @md:grid-cols-2">
          <Input
            variant="code"
            density="compact"
            value={node.extractConfig?.filePathTemplate ?? ''}
            placeholder={t(
              'pelago.pipelines.extractFilePathPlaceholder',
              'Source file template (e.g. {{input.filePath}})'
            )}
            onChange={(e) =>
              onChange({
                ...node,
                extractConfig: {
                  ...node.extractConfig,
                  filePathTemplate: e.target.value || undefined
                }
              })
            }
          />
          <Input
            variant="code"
            density="compact"
            value={node.extractConfig?.textTemplate ?? ''}
            placeholder={t(
              'pelago.pipelines.extractTextPlaceholder',
              'Or source text template (e.g. {{input.sourceText}})'
            )}
            onChange={(e) =>
              onChange({
                ...node,
                extractConfig: {
                  ...node.extractConfig,
                  textTemplate: e.target.value || undefined
                }
              })
            }
          />
        </div>
      ) : null}

      {/* Model Tier Override pill strip */}
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-1 text-3xs text-muted-foreground">
          {t('pelago.pipelines.tierOverride', 'Model Tier:')}
        </span>
        <button
          type="button"
          aria-pressed={!node.tier}
          onClick={() => onChange({ ...node, tier: undefined })}
          className={cn(
            'rounded-md border px-2 py-0.5 text-3xs transition-colors',
            !node.tier
              ? 'border-primary/40 bg-primary/10 font-medium text-primary'
              : 'border-border text-muted-foreground hover:text-foreground'
          )}
        >
          {t('pelago.pipelines.tierInherit', 'Inherit')}
        </button>
        {PELAGO_ROUTABLE_TIERS.map((tier: PelagoRoutableTier) => (
          <button
            key={tier}
            type="button"
            aria-pressed={node.tier === tier}
            onClick={() => onChange({ ...node, tier })}
            className={cn(
              'rounded-md border px-2 py-0.5 text-3xs transition-colors',
              node.tier === tier
                ? pelagoTierActiveClass(tier)
                : 'border-border text-muted-foreground hover:text-foreground'
            )}
          >
            {pelagoTierLabel(t, tier)}
          </button>
        ))}
      </div>

      {/* Explicit Pinned Model Spec (e.g. saved by Model-Swap Eval Apply) */}
      <div className="flex items-center gap-1.5">
        <span className="shrink-0 text-3xs text-muted-foreground">
          {t('pelago.pipelines.modelSpecLabel', 'Pinned Model:')}
        </span>
        <Input
          variant="code"
          density="compact"
          className="flex-1"
          aria-label={t('pelago.pipelines.modelSpecLabel', 'Pinned Model:')}
          value={node.modelSpec ?? ''}
          placeholder={t(
            'pelago.pipelines.modelSpecPlaceholder',
            'Auto via tier (or provider@model, e.g. openai@gpt-5-mini)'
          )}
          onBlur={(e) => {
            const trimmed = e.target.value.trim()
            if (trimmed !== (node.modelSpec ?? '')) {
              onChange({ ...node, modelSpec: trimmed || undefined })
            }
          }}
          onChange={(e) => {
            const raw = e.target.value
            onChange({ ...node, modelSpec: raw.trim() ? raw : undefined })
          }}
        />
        {node.modelSpec ? (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={t('pelago.pipelines.clearModelSpec', 'Clear pinned model')}
            onClick={() => onChange({ ...node, modelSpec: undefined })}
          >
            <X className="size-3" aria-hidden />
          </Button>
        ) : null}
      </div>

      <label className="flex w-fit cursor-pointer items-center gap-2 text-3xs text-muted-foreground">
        <Switch
          checked={node.retryable === true}
          onCheckedChange={(checked) => onChange({ ...node, retryable: checked ? true : undefined })}
          aria-label={t('pelago.pipelines.stepRetryableLabel', 'Retry once on transient error')}
        />
        <span>
          {t(
            'pelago.pipelines.stepRetryableLabel',
            'Auto-retry once on transient network/rate-limit error (retryable)'
          )}
        </span>
      </label>

      <Textarea
        rows={2}
        value={node.promptTemplate}
        onChange={(e) => onChange({ ...node, promptTemplate: e.target.value })}
        placeholder={t('pelago.pipelines.promptPlaceholder', 'Step instructions...')}
      />
      <div className="flex flex-wrap items-center gap-1">
        {PROMPT_CHIPS.map((chip) => (
          <button
            key={chip}
            type="button"
            onClick={() =>
              onChange({
                ...node,
                promptTemplate: `${node.promptTemplate}${node.promptTemplate.endsWith(' ') ? '' : ' '}${chip}`
              })
            }
            className="rounded border border-border/70 bg-muted/30 px-1.5 py-0.5 font-mono text-3xs text-muted-foreground hover:border-primary/40 hover:text-foreground"
          >
            {chip}
          </button>
        ))}
      </div>

      <PelagoPipelineSinksEditor
        sinks={node.sinks ?? []}
        onChange={(sinks) => onChange({ ...node, sinks: sinks.length > 0 ? sinks : undefined })}
      />
    </>
  )
}
