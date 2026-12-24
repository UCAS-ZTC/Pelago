// 0-Token Quality Gate field editor with quick threshold presets (`grounding`, `json_path`, `shell`, `human_approval`).
import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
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
import { useTranslate } from '@/i18n/use-translate'
import type {
  PelagoPipelineGateSpec,
  PelagoPipelineGateStepNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineJsonPathGateFields } from './PelagoPipelineJsonPathGateFields'
import {
  buildGatePresetNode,
  buildSwitchedGateNode,
  parseBoundedDecimal,
  parseBoundedInt,
  parseBoundedTimeoutMs,
  parseGateKind,
  parseGateOnFail,
  parseInRangeDecimal,
  parseInRangeInt,
  parseInRangeTimeoutMs,
  type PelagoGatePresetId
} from './pelago-pipeline-gate-helpers'

type ScopedDraft = { key: string; value: string } | null

export function PelagoPipelineGateFields({
  node,
  insideLoop,
  onChange
}: {
  node: PelagoPipelineGateStepNode
  insideLoop: boolean
  onChange: (next: PelagoPipelineGateStepNode) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { gate } = node
  const [timeoutDraft, setTimeoutDraft] = useState<ScopedDraft>(null)
  const [minRateDraft, setMinRateDraft] = useState<ScopedDraft>(null)
  const [maxUngroundedDraft, setMaxUngroundedDraft] = useState<ScopedDraft>(null)
  const draftKey = `${node.id}:${gate.kind}`
  const activeTimeoutDraft = timeoutDraft?.key === draftKey ? timeoutDraft.value : null
  const activeMinRateDraft = minRateDraft?.key === draftKey ? minRateDraft.value : null
  const activeMaxUngroundedDraft =
    maxUngroundedDraft?.key === draftKey ? maxUngroundedDraft.value : null

  const clearDrafts = () => {
    setTimeoutDraft(null)
    setMinRateDraft(null)
    setMaxUngroundedDraft(null)
  }

  const handleTimeoutChange = (raw: string, min: number, max: number) => {
    if (gate.kind !== 'shell' && gate.kind !== 'human_approval') {
      return
    }
    setTimeoutDraft({ key: draftKey, value: raw })
    const parsed = parseInRangeTimeoutMs(raw, min, max)
    if (parsed.commit) {
      onChange({ ...node, gate: { ...gate, timeoutMs: parsed.value } })
    }
  }

  const handleTimeoutBlur = (min: number, max: number) => {
    if ((gate.kind !== 'shell' && gate.kind !== 'human_approval') || activeTimeoutDraft === null) {
      return
    }
    const clamped = parseBoundedTimeoutMs(activeTimeoutDraft, min, max)
    setTimeoutDraft(null)
    if (clamped !== gate.timeoutMs) {
      onChange({ ...node, gate: { ...gate, timeoutMs: clamped } })
    }
  }

  const handleMinRateChange = (raw: string) => {
    if (gate.kind !== 'grounding') {
      return
    }
    setMinRateDraft({ key: draftKey, value: raw })
    const parsed = parseInRangeDecimal(raw, 0, 1)
    if (parsed.commit) {
      onChange({ ...node, gate: { ...gate, minGroundingRate: parsed.value } })
    }
  }

  const handleMinRateBlur = () => {
    if (gate.kind !== 'grounding' || activeMinRateDraft === null) {
      return
    }
    const clamped = parseBoundedDecimal(activeMinRateDraft, 0, 1)
    setMinRateDraft(null)
    if (clamped !== undefined && clamped !== gate.minGroundingRate) {
      onChange({ ...node, gate: { ...gate, minGroundingRate: clamped } })
    }
  }

  const handleMaxUngroundedChange = (raw: string) => {
    if (gate.kind !== 'grounding') {
      return
    }
    setMaxUngroundedDraft({ key: draftKey, value: raw })
    const parsed = parseInRangeInt(raw, 0, 500)
    if (parsed.commit) {
      onChange({ ...node, gate: { ...gate, maxUngroundedCount: parsed.value } })
    }
  }

  const handleMaxUngroundedBlur = () => {
    if (gate.kind !== 'grounding' || activeMaxUngroundedDraft === null) {
      return
    }
    const clamped = parseBoundedInt(activeMaxUngroundedDraft, 0, 500)
    setMaxUngroundedDraft(null)
    if (clamped !== undefined && clamped !== gate.maxUngroundedCount) {
      onChange({ ...node, gate: { ...gate, maxUngroundedCount: clamped } })
    }
  }

  const applyPreset = (preset: PelagoGatePresetId) => {
    clearDrafts()
    onChange(buildGatePresetNode(node, preset, insideLoop, t))
  }

  const switchGateKind = (kind: PelagoPipelineGateSpec['kind']) => {
    clearDrafts()
    onChange(buildSwitchedGateNode(node, kind, t))
  }

  return (
    <div className="@container flex flex-col gap-2.5 rounded-lg border border-dashed border-primary/40 bg-muted/20 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <ShieldCheck className="size-3.5 text-primary" aria-hidden />
          <Badge variant="secondary">
            <span>{t('pelago.pipelines.zeroTokenGateBadge', '0-Token Gate')}</span>
          </Badge>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button size="xs" variant="ghost" onClick={() => applyPreset('grounding90')}>
            {t('pelago.pipelines.quickGrounding90', 'Grounding >= 90%')}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => applyPreset('zeroUngrounded')}>
            {t('pelago.pipelines.quickZeroUngrounded', '0 Ungrounded')}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => applyPreset('score90')}>
            {t('pelago.pipelines.quickScore90', 'Score >= 90')}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => applyPreset('approval')}>
            {t('pelago.pipelines.quickApproval', 'Human Approval')}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-3xs font-medium text-muted-foreground">
            {t('pelago.pipelines.gateKindLabel', 'Gate Type')}
          </span>
          <Select value={gate.kind} onValueChange={(val) => switchGateKind(parseGateKind(val))}>
            <SelectTrigger size="sm" density="compact" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="grounding">
                {t('pelago.pipelines.gateGrounding', 'Source Grounding (VerifiedArtifact)')}
              </SelectItem>
              <SelectItem value="json_path">
                {t('pelago.pipelines.gateJsonPath', 'JSON / Schema Condition')}
              </SelectItem>
              <SelectItem value="human_approval">
                {t('pelago.pipelines.gateHumanApproval', 'Human Approval (Desktop + IM)')}
              </SelectItem>
              <SelectItem value="shell">
                {t('pelago.pipelines.gateShell', 'Shell Command Precheck')}
              </SelectItem>
            </SelectContent>
          </Select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-3xs font-medium text-muted-foreground">
            {t('pelago.pipelines.gateOnFailLabel', 'On Fail')}
          </span>
          <Select
            value={node.onFail}
            onValueChange={(val) => onChange({ ...node, onFail: parseGateOnFail(val) })}
          >
            <SelectTrigger size="sm" density="compact" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {insideLoop || node.onFail === 'loop_continue' ? (
                <SelectItem value="loop_continue">
                  {t('pelago.pipelines.onFailLoop', 'Loop Back (Maker-Checker Rework)')}
                </SelectItem>
              ) : null}
              <SelectItem value="pause">
                {t('pelago.pipelines.onFailPause', 'Pause & Escalate (input-required)')}
              </SelectItem>
              <SelectItem value="fail">
                {t('pelago.pipelines.onFailStop', 'Stop & Fail Run')}
              </SelectItem>
            </SelectContent>
          </Select>
        </label>
      </div>

      {gate.kind === 'grounding' ? (
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-3xs text-muted-foreground">
              {t('pelago.pipelines.minGroundingRate', 'Min Grounding Rate (0–1)')}
            </span>
            <Input
              density="compact"
              type="text"
              inputMode="decimal"
              value={activeMinRateDraft ?? String(gate.minGroundingRate ?? 0.9)}
              placeholder="0.9"
              onChange={(e) => handleMinRateChange(e.target.value)}
              onBlur={handleMinRateBlur}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-3xs text-muted-foreground">
              {t('pelago.pipelines.maxUngrounded', 'Max Ungrounded Claims')}
            </span>
            <Input
              density="compact"
              type="text"
              inputMode="numeric"
              value={activeMaxUngroundedDraft ?? String(gate.maxUngroundedCount ?? 0)}
              placeholder="0"
              onChange={(e) => handleMaxUngroundedChange(e.target.value)}
              onBlur={handleMaxUngroundedBlur}
            />
          </label>
        </div>
      ) : gate.kind === 'json_path' ? (
        <PelagoPipelineJsonPathGateFields key={node.id} node={node} gate={gate} onChange={onChange} />
      ) : gate.kind === 'shell' ? (
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-3xs text-muted-foreground">
                {t('pelago.pipelines.shellCommandModeLabel', 'Command Mode')}
              </span>
              <Select
                value={gate.commandMode ?? 'literal'}
                onValueChange={(val) => {
                  const mode = val === 'auto_test' ? 'auto_test' : 'literal'
                  onChange({
                    ...node,
                    gate: {
                      ...gate,
                      commandMode: mode,
                      command:
                        mode === 'auto_test'
                          ? gate.command.trim() || 'auto'
                          : gate.command === 'auto'
                            ? ''
                            : gate.command,
                      ...(mode === 'auto_test'
                        ? { commandOverrideInputKey: gate.commandOverrideInputKey || 'testCommand' }
                        : { commandOverrideInputKey: undefined })
                    }
                  })
                }}
              >
                <SelectTrigger size="sm" density="compact">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="literal">
                    {t('pelago.pipelines.shellModeLiteral', 'Custom literal command')}
                  </SelectItem>
                  <SelectItem value="auto_test">
                    {t('pelago.pipelines.shellModeAutoTest', 'Auto-detect project test runner')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </label>
            {gate.commandMode === 'auto_test' ? (
              <label className="flex flex-col gap-1">
                <span className="text-3xs text-muted-foreground">
                  {t('pelago.pipelines.shellOverrideKeyLabel', 'Run-time override input key')}
                </span>
                <Input
                  variant="code"
                  density="compact"
                  value={gate.commandOverrideInputKey ?? ''}
                  placeholder="testCommand"
                  onChange={(e) =>
                    onChange({
                      ...node,
                      gate: {
                        ...gate,
                        commandOverrideInputKey: e.target.value || undefined
                      }
                    })
                  }
                  onBlur={(e) => {
                    const cleaned = e.target.value.trim().replace(/[^A-Za-z0-9_-]/g, '')
                    onChange({
                      ...node,
                      gate: {
                        ...gate,
                        commandOverrideInputKey: cleaned || undefined
                      }
                    })
                  }}
                />
              </label>
            ) : (
              <label className="flex flex-col gap-1">
                <span className="text-3xs text-muted-foreground">
                  {t('pelago.pipelines.shellCommandLabel', 'Shell command')}
                </span>
                <Input
                  variant="code"
                  density="compact"
                  aria-label={t('pelago.pipelines.shellCommandLabel', 'Shell command')}
                  value={gate.command}
                  placeholder="pnpm test --run"
                  onChange={(e) => onChange({ ...node, gate: { ...gate, command: e.target.value } })}
                />
              </label>
            )}
          </div>
          {gate.commandMode === 'auto_test' ? (
            <p className="text-3xs text-muted-foreground">
              {t(
                'pelago.pipelines.shellAutoTestHint',
                'Automatically detects Node, Python, Go, Rust, Maven, Gradle, or Make test commands in the bound workspace unless overridden at run time.'
              )}
            </p>
          ) : null}
          <div className="grid grid-cols-1 gap-2 @md:grid-cols-3">
            <label className="flex flex-col gap-1">
              <span className="text-3xs text-muted-foreground">
                {t('pelago.pipelines.shellCwdLabel', 'Working Subfolder (optional)')}
              </span>
              <Input
                variant="code"
                density="compact"
                value={gate.cwd ?? ''}
                placeholder="packages/app"
                onChange={(e) =>
                  onChange({
                    ...node,
                    gate: { ...gate, cwd: e.target.value.trim() || undefined }
                  })
                }
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-3xs text-muted-foreground">
                {t('pelago.pipelines.shellExpectedExitCodeLabel', 'Expected Exit Code (0–255)')}
              </span>
              <Input
                density="compact"
                type="number"
                min={0}
                max={255}
                value={gate.expectedExitCode ?? 0}
                onChange={(e) => {
                  const parsed = Math.max(0, Math.min(255, Math.round(Number(e.target.value) || 0)))
                  onChange({ ...node, gate: { ...gate, expectedExitCode: parsed } })
                }}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-3xs text-muted-foreground">
                {t('pelago.pipelines.shellTimeoutLabel', 'Timeout (ms, 500–120000)')}
              </span>
              <Input
                density="compact"
                type="number"
                min={500}
                max={120_000}
                step={500}
                value={activeTimeoutDraft ?? gate.timeoutMs ?? ''}
                placeholder="30000"
                onChange={(e) => handleTimeoutChange(e.target.value, 500, 120_000)}
                onBlur={() => handleTimeoutBlur(500, 120_000)}
              />
            </label>
          </div>
          <label className="flex w-fit cursor-pointer items-center gap-2 text-3xs text-muted-foreground">
            <Switch
              checked={gate.captureJsonStdout === true}
              onCheckedChange={(checked) =>
                onChange({
                  ...node,
                  gate: { ...gate, captureJsonStdout: checked ? true : undefined }
                })
              }
              aria-label={t(
                'pelago.pipelines.shellCaptureJsonLabel',
                '0-Token capture JSON from stdout'
              )}
            />
            <span>
              {t(
                'pelago.pipelines.shellCaptureJsonLabel',
                '0-Token capture JSON from stdout (reference fields via {{steps.<id>.<field>}})'
              )}
            </span>
          </label>
          {gate.captureJsonStdout ? (
            <p className="min-w-0 break-words [overflow-wrap:anywhere] rounded border border-border/60 bg-muted/25 px-2 py-1 font-mono text-3xs text-muted-foreground">
              {t(
                'pelago.pipelines.shellCaptureJsonExample',
                'Example: node -e "console.log(JSON.stringify({ok:true,count:3}))" → {{ref}}',
                { ref: `{{steps.${node.id}.count}}` }
              )}
            </p>
          ) : null}
          <p className="text-3xs text-muted-foreground">
            {t(
              'pelago.pipelines.shellGateGovernanceNote',
              'Shell gates require Owner approval under Governance Mode A and stay disabled on snapshot import by default.'
            )}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-1 gap-2 @md:grid-cols-[minmax(0,1fr)_11rem]">
            <label className="flex flex-col gap-1">
              <span className="text-3xs text-muted-foreground">
                {t('pelago.pipelines.approvalTitleLabel', 'Approval Title')}
              </span>
              <Input
                density="compact"
                value={gate.title}
                placeholder={t(
                  'pelago.pipelines.approvalTitlePlaceholder',
                  'Approval prompt title'
                )}
                onChange={(e) => onChange({ ...node, gate: { ...gate, title: e.target.value } })}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-3xs text-muted-foreground">
                {t('pelago.pipelines.approvalTimeoutLabel', 'Auto-Timeout (ms, optional)')}
              </span>
              <Input
                density="compact"
                type="number"
                min={5_000}
                max={7 * 24 * 60 * 60_000}
                step={60_000}
                value={activeTimeoutDraft ?? gate.timeoutMs ?? ''}
                placeholder="3600000 (1h)"
                onChange={(e) => handleTimeoutChange(e.target.value, 5_000, 7 * 24 * 60 * 60_000)}
                onBlur={() => handleTimeoutBlur(5_000, 7 * 24 * 60 * 60_000)}
              />
            </label>
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-3xs text-muted-foreground">
              {t('pelago.pipelines.approvalPromptLabel', 'Prompt Summary Template (optional)')}
            </span>
            <Input
              variant="code"
              density="compact"
              value={gate.promptTemplate ?? ''}
              placeholder="{{prev.summary}}"
              onChange={(e) => onChange({ ...node, gate: { ...gate, promptTemplate: e.target.value || undefined } })}
            />
          </label>
        </div>
      )}
      {node.onFail === 'loop_continue' ? (
        <label className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t('pelago.pipelines.gateFeedbackTemplateLabel', 'Rework Feedback Template (optional)')}
          </span>
          <Input
            variant="code"
            density="compact"
            value={node.feedbackTemplate ?? ''}
            placeholder="{{steps.qa-review.summary}}"
            onChange={(e) => onChange({ ...node, feedbackTemplate: e.target.value || undefined })}
          />
        </label>
      ) : null}
    </div>
  )
}
