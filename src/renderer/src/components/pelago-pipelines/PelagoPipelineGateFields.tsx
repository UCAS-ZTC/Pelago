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
import { useTranslate } from '@/i18n/use-translate'
import type {
  PelagoPipelineGateSpec,
  PelagoPipelineGateStepNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineJsonPathGateFields } from './PelagoPipelineJsonPathGateFields'

const GATE_KINDS: readonly PelagoPipelineGateSpec['kind'][] = [
  'grounding',
  'json_path',
  'shell',
  'human_approval'
]
const GATE_ON_FAIL_MODES: readonly PelagoPipelineGateStepNode['onFail'][] = [
  'fail',
  'pause',
  'loop_continue'
]

const parseGateKind = (raw: string): PelagoPipelineGateSpec['kind'] =>
  GATE_KINDS.find((k) => k === raw) ?? 'grounding'
const parseOnFail = (raw: string): PelagoPipelineGateStepNode['onFail'] =>
  GATE_ON_FAIL_MODES.find((m) => m === raw) ?? 'pause'

function parseBoundedTimeoutMs(raw: string, min: number, max: number): number | undefined {
  const trimmed = raw.trim()
  if (!trimmed) {
    return undefined
  }
  const num = Math.round(Number(trimmed))
  return Number.isFinite(num) ? Math.max(min, Math.min(max, num)) : undefined
}

function parseInRangeTimeoutMs(
  raw: string,
  min: number,
  max: number
): { commit: boolean; value: number | undefined } {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { commit: true, value: undefined }
  }
  const num = Math.round(Number(trimmed))
  return Number.isFinite(num) && num >= min && num <= max
    ? { commit: true, value: num }
    : { commit: false, value: undefined }
}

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
  const [timeoutDraft, setTimeoutDraft] = useState<{ key: string; value: string } | null>(null)
  const timeoutDraftKey = `${node.id}:${gate.kind}`
  const activeTimeoutDraft = timeoutDraft?.key === timeoutDraftKey ? timeoutDraft.value : null

  const handleTimeoutChange = (raw: string, min: number, max: number) => {
    if (gate.kind !== 'shell' && gate.kind !== 'human_approval') {
      return
    }
    setTimeoutDraft({ key: timeoutDraftKey, value: raw })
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

  const applyPreset = (
    preset: 'grounding90' | 'zeroUngrounded' | 'score90' | 'okTrue' | 'approval'
  ) => {
    setTimeoutDraft(null)
    if (preset === 'grounding90') {
      onChange({
        ...node,
        title: t('pelago.pipelines.presetGrounding90', '0-Token Grounding >= 90%'),
        gate: { kind: 'grounding', minGroundingRate: 0.9, requireSchemaValid: true },
        onFail: insideLoop ? 'loop_continue' : 'pause'
      })
    } else if (preset === 'zeroUngrounded') {
      onChange({
        ...node,
        title: t('pelago.pipelines.presetZeroUngrounded', '0-Token Zero Ungrounded Claims'),
        gate: {
          kind: 'grounding',
          minGroundingRate: 1,
          maxUngroundedCount: 0,
          requireSchemaValid: true,
          requiredVerdict: 'verified'
        },
        onFail: insideLoop ? 'loop_continue' : 'fail'
      })
    } else if (preset === 'score90') {
      onChange({
        ...node,
        title: t('pelago.pipelines.presetScore90', '0-Token Score >= 90'),
        gate: { kind: 'json_path', condition: { path: 'output.score', op: '>=', value: 90 } },
        onFail: insideLoop ? 'loop_continue' : 'fail'
      })
    } else if (preset === 'okTrue') {
      onChange({
        ...node,
        title: t('pelago.pipelines.presetOkTrue', '0-Token output.ok = true'),
        gate: { kind: 'json_path', condition: { path: 'output.ok', op: '=', value: true } },
        onFail: insideLoop ? 'loop_continue' : 'fail'
      })
    } else {
      onChange({
        ...node,
        title: t('pelago.pipelines.presetApproval', 'Founder Approval Gate'),
        gate: {
          kind: 'human_approval',
          title: t('pelago.pipelines.approvalTitleDefault', 'Approve before continuing'),
          promptTemplate: '{{prev.summary}}'
        },
        onFail: 'pause'
      })
    }
  }

  const switchGateKind = (kind: PelagoPipelineGateSpec['kind']) => {
    setTimeoutDraft(null)
    if (kind === 'grounding') {
      onChange({ ...node, gate: { kind: 'grounding', minGroundingRate: 0.9, requireSchemaValid: true } })
    } else if (kind === 'json_path') {
      onChange({ ...node, gate: { kind: 'json_path', condition: { path: 'output.ok', op: '=', value: true } } })
    } else if (kind === 'shell') {
      onChange({ ...node, gate: { kind: 'shell', command: 'echo ok', expectedExitCode: 0 } })
    } else {
      onChange({
        ...node,
        gate: {
          kind: 'human_approval',
          title: t('pelago.pipelines.approvalSignoffDefault', 'Owner sign-off'),
          promptTemplate: '{{prev.summary}}'
        },
        onFail: 'pause'
      })
    }
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-dashed border-primary/40 bg-muted/20 p-2.5">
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

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
            onValueChange={(val) => onChange({ ...node, onFail: parseOnFail(val) })}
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
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={gate.minGroundingRate ?? 0.9}
              onChange={(e) =>
                onChange({
                  ...node,
                  gate: {
                    ...gate,
                    minGroundingRate: Math.max(0, Math.min(1, Number(e.target.value) || 0))
                  }
                })
              }
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-3xs text-muted-foreground">
              {t('pelago.pipelines.maxUngrounded', 'Max Ungrounded Claims')}
            </span>
            <Input
              density="compact"
              type="number"
              min={0}
              max={500}
              value={gate.maxUngroundedCount ?? 0}
              onChange={(e) =>
                onChange({
                  ...node,
                  gate: {
                    ...gate,
                    maxUngroundedCount: Math.max(0, Math.round(Number(e.target.value) || 0))
                  }
                })
              }
            />
          </label>
        </div>
      ) : gate.kind === 'json_path' ? (
        <PelagoPipelineJsonPathGateFields key={node.id} node={node} gate={gate} onChange={onChange} />
      ) : gate.kind === 'shell' ? (
        <div className="flex flex-col gap-2">
          <Input
            variant="code"
            density="compact"
            aria-label={t('pelago.pipelines.shellCommandLabel', 'Shell command')}
            value={gate.command}
            placeholder="pnpm test --run"
            onChange={(e) => onChange({ ...node, gate: { ...gate, command: e.target.value } })}
          />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
          <p className="text-3xs text-muted-foreground">
            {t(
              'pelago.pipelines.shellGateGovernanceNote',
              'Shell gates require Owner approval under Governance Mode A and stay disabled on snapshot import by default.'
            )}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_11rem]">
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
              onChange={(e) =>
                onChange({
                  ...node,
                  gate: { ...gate, promptTemplate: e.target.value || undefined }
                })
              }
            />
          </label>
        </div>
      )}
    </div>
  )
}
