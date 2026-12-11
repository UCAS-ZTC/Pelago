// Agent Step editor fields: employee selector, output mode, conditional extractConfig, tier pills & prompt chips.
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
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
  type PelagoPipelineAgentStepNode,
  type PelagoPipelineOutputMode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  pelagoTierActiveClass,
  pelagoTierLabel
} from '../settings/bots/ztc-shared/pelago-model-registry-labels'

const PROMPT_CHIPS = [
  '{{input.topic}}',
  '{{prev.summary}}',
  '{{prev.artifactId}}',
  '{{loop.feedback}}'
] as const

function parseOutputMode(raw: string): PelagoPipelineOutputMode {
  return PELAGO_PIPELINE_OUTPUT_MODES.find((m) => m === raw) ?? 'text'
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
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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

      {node.outputMode === 'verified_artifact' ? (
        <div className="grid grid-cols-1 gap-2 rounded-lg border border-dashed border-border bg-muted/20 p-2 sm:grid-cols-2">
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
    </>
  )
}
