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
import { MoreSettings } from '../automations/MoreSettings'
import { PelagoPipelineSinksEditor } from './PelagoPipelineSinksEditor'

/** What the instruction can quote, by the name people know it. */
const PROMPT_CHIPS = [
  { token: '{{prev.summary}}', key: 'pelago.pipelines.varPrevious', fallback: 'result of the step before' },
  { token: '{{input.topic}}', key: 'pelago.pipelines.varTopic', fallback: 'topic you enter at the start' },
  { token: '{{loop.feedback}}', key: 'pelago.pipelines.varFeedback', fallback: 'what the check found' },
  { token: '{{workspace.path}}', key: 'pelago.pipelines.varFolder', fallback: 'project folder' }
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
  idEditor,
  onChange
}: {
  node: PelagoPipelineAgentStepNode
  bots: readonly Bot[]
  /** Its number for references, shown with the settings most people never touch. */
  idEditor?: React.ReactNode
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

  const changed = [
    (node.outputMode ?? 'text') !== 'text',
    (node.executionMode ?? 'auto') !== 'auto',
    (node.personaMode ?? 'inherit') !== 'inherit',
    Boolean(node.outputKey),
    Boolean(node.tier),
    Boolean(node.modelSpec),
    node.retryable === true
  ].filter(Boolean).length

  return (
    <>
      <Select
        value={node.botTarget}
        onValueChange={(botTarget) => onChange({ ...node, botTarget })}
      >
        <SelectTrigger
          size="sm"
          density="compact"
          className="w-full"
          aria-label={t('pelago.pipelines.whoDoesIt', 'Who does this step')}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="$chief">
            {t('pelago.pipelines.targetChief', 'Chief of Staff')}
          </SelectItem>
          <SelectItem value="$manager">
            {t('pelago.pipelines.targetManager', 'Direct manager')}
          </SelectItem>
          {bots.map((bot) => (
            <SelectItem key={bot.id} value={bot.id}>
              {bot.paused
                ? t('ztc.events.editor.route.pausedBot', '{{name}} (paused)', { name: bot.name })
                : bot.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Textarea
        rows={2}
        value={node.promptTemplate}
        onChange={(e) => onChange({ ...node, promptTemplate: e.target.value })}
        placeholder={t('pelago.pipelines.promptPlaceholder', 'Tell the employee what to do in this step')}
      />
      <MoreSettings label={t('pelago.pipelines.quoteDetail', 'Quote a detail in your words')}>
        <div className="flex flex-wrap items-center gap-1">
          {PROMPT_CHIPS.map(({ token, key, fallback }) => (
            <Button
              key={token}
              type="button"
              size="xs"
              variant="outline"
              title={token}
              onClick={() =>
                onChange({
                  ...node,
                  promptTemplate: `${node.promptTemplate}${node.promptTemplate.endsWith(' ') ? '' : ' '}${token}`
                })
              }
            >
              {t(key, fallback)}
            </Button>
          ))}
        </div>
      </MoreSettings>

      <PelagoPipelineSinksEditor
        sinks={node.sinks ?? []}
        onChange={(sinks) => onChange({ ...node, sinks: sinks.length > 0 ? sinks : undefined })}
      />

      <MoreSettings changed={changed}>
        {idEditor}
        <Select value={node.outputMode ?? 'text'} onValueChange={handleOutputModeChange}>
          <SelectTrigger size="sm" density="compact" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="text">{t('pelago.pipelines.outText', 'Result: text')}</SelectItem>
            <SelectItem value="json">
              {t('pelago.pipelines.outJson', 'Result: structured data (JSON)')}
            </SelectItem>
            <SelectItem value="verified_artifact">
              {t('pelago.pipelines.outArtifact', 'Result: text with sources')}
            </SelectItem>
          </SelectContent>
        </Select>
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
                  {t('pelago.pipelines.execAuto', 'How it works: choose for me')}
                </SelectItem>
                <SelectItem value="direct_http">
                  {t('pelago.pipelines.execDirectHttp', 'How it works: answer only, no tools')}
                </SelectItem>
                <SelectItem value="delegation">
                  {t('pelago.pipelines.execDelegation', 'How it works: as a task, with tools')}
                </SelectItem>
                <SelectItem value="headless">
                  {t('pelago.pipelines.execHeadless', 'How it works: in the background')}
                </SelectItem>
              </SelectContent>
            </Select>
            <p className="text-3xs text-muted-foreground">
              {node.executionMode === 'direct_http'
                ? t(
                    'pelago.pipelines.execDirectHttpHint',
                    'Needed to compare models on old runs, or to offer the workflow to other teams.'
                  )
                : t(
                    'pelago.pipelines.execAutoHint',
                    'Pelago picks what fits the step.'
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
                aria-label={t('pelago.pipelines.personaModeLabel', 'Role and memory')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="inherit">
                  {t('pelago.pipelines.personaInherit', 'With the employee’s role and memory')}
                </SelectItem>
                <SelectItem value="stateless">
                  {t('pelago.pipelines.personaStateless', 'Without role or memory')}
                </SelectItem>
              </SelectContent>
            </Select>
            <p className="text-3xs text-muted-foreground">
              {node.personaMode === 'stateless'
                ? t(
                    'pelago.pipelines.personaStatelessHint',
                    'Nothing about your company is used. Suitable for work offered to others.'
                  )
                : t(
                    'pelago.pipelines.personaInheritHint',
                    'The employee works with its own role, the company rules and its department’s memory.'
                  )}
            </p>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="shrink-0 text-3xs text-muted-foreground">
              {t('pelago.pipelines.outputKeyLabel', 'Keep the result under a name (optional):')}
            </span>
            <Input
              variant="code"
              density="compact"
              className="min-w-36 flex-1"
              aria-label={t('pelago.pipelines.outputKeyLabel', 'Keep the result under a name (optional):')}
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
            {t('pelago.pipelines.tierOverride', 'Model:')}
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
            {t('pelago.pipelines.tierInherit', 'As usual for this employee')}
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
            {t('pelago.pipelines.modelSpecLabel', 'Always use this model:')}
          </span>
          <Input
            variant="code"
            density="compact"
            className="flex-1"
            aria-label={t('pelago.pipelines.modelSpecLabel', 'Always use this model:')}
            value={node.modelSpec ?? ''}
            placeholder={t(
              'pelago.pipelines.modelSpecPlaceholder',
              'Leave empty to choose automatically, or enter provider@model'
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
            aria-label={t('pelago.pipelines.stepRetryableLabel', 'Try once more if the network or the AI service fails')}
          />
          <span>
            {t(
              'pelago.pipelines.stepRetryableLabel',
              'Try once more if the network or the AI service fails'
            )}
          </span>
        </label>
      </MoreSettings>
    </>
  )
}
