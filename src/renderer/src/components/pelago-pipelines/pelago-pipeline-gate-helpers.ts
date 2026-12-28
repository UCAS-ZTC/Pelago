// Pure parsing, preset, and gate-kind switching helpers for PelagoPipelineGateFields.
import type { Translate } from '@/i18n/use-translate'
import type {
  PelagoPipelineGateSpec,
  PelagoPipelineGateStepNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'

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

export type PelagoGatePresetId =
  | 'grounding90'
  | 'zeroUngrounded'
  | 'score90'
  | 'okTrue'
  | 'approval'

export const parseGateKind = (raw: string): PelagoPipelineGateSpec['kind'] =>
  GATE_KINDS.find((k) => k === raw) ?? 'grounding'

export const parseGateOnFail = (raw: string): PelagoPipelineGateStepNode['onFail'] =>
  GATE_ON_FAIL_MODES.find((m) => m === raw) ?? 'pause'

export function parseBoundedTimeoutMs(raw: string, min: number, max: number): number | undefined {
  const trimmed = raw.trim()
  if (!trimmed) {
    return undefined
  }
  const num = Math.round(Number(trimmed))
  return Number.isFinite(num) ? Math.max(min, Math.min(max, num)) : undefined
}

export function parseInRangeTimeoutMs(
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

export function parseInRangeDecimal(
  raw: string,
  min: number,
  max: number
): { commit: true; value: number } | { commit: false } {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.endsWith('.') || trimmed === '-' || trimmed === '.') {
    return { commit: false }
  }
  const num = Number(trimmed)
  return Number.isFinite(num) && num >= min && num <= max
    ? { commit: true, value: num }
    : { commit: false }
}

export function parseBoundedDecimal(raw: string, min: number, max: number): number | undefined {
  const trimmed = raw.trim()
  if (!trimmed) {
    return undefined
  }
  const num = Number(trimmed)
  return Number.isFinite(num) ? Math.max(min, Math.min(max, num)) : undefined
}

export function parseInRangeInt(
  raw: string,
  min: number,
  max: number
): { commit: true; value: number } | { commit: false } {
  const trimmed = raw.trim()
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    return { commit: false }
  }
  const num = Number.parseInt(trimmed, 10)
  return Number.isSafeInteger(num) && num >= min && num <= max
    ? { commit: true, value: num }
    : { commit: false }
}

export function parseBoundedInt(raw: string, min: number, max: number): number | undefined {
  const trimmed = raw.trim()
  if (!trimmed) {
    return undefined
  }
  const num = Math.round(Number(trimmed))
  return Number.isFinite(num) ? Math.max(min, Math.min(max, num)) : undefined
}

const DEFAULT_GATE_TITLE_ENTRIES: readonly (readonly [string, string])[] = [
  ['pelago.pipelines.presetGrounding90', 'At least 90% of conclusions have a source'],
  ['pelago.pipelines.presetZeroUngrounded', 'Every conclusion has a source'],
  ['pelago.pipelines.presetScore90', 'Score of 90 or more'],
  ['pelago.pipelines.presetOkTrue', 'Result is OK (output.ok = true)'],
  ['pelago.pipelines.presetApproval', 'Founder Approval Gate'],
  ['pelago.pipelines.gateGrounding', 'Check sources'],
  ['pelago.pipelines.gateJsonPath', 'JSON / Schema Condition'],
  ['pelago.pipelines.gateShell', 'Shell Command Precheck'],
  ['pelago.pipelines.gateHumanApproval', 'Human Approval (Desktop + IM)']
]

export function defaultTitleForGateKind(kind: PelagoPipelineGateSpec['kind'], t: Translate): string {
  if (kind === 'grounding') {
    return t('pelago.pipelines.presetGrounding90', 'At least 90% of conclusions have a source')
  }
  if (kind === 'json_path') {
    return t('pelago.pipelines.presetOkTrue', 'Result is OK (output.ok = true)')
  }
  if (kind === 'shell') {
    return t('pelago.pipelines.gateShell', 'Shell Command Precheck')
  }
  return t('pelago.pipelines.presetApproval', 'Founder Approval Gate')
}

export function isDefaultGateTitle(title: string, t: Translate): boolean {
  const trimmed = title.trim()
  if (!trimmed) {
    return true
  }
  for (const [key, fallback] of DEFAULT_GATE_TITLE_ENTRIES) {
    if (trimmed === fallback || trimmed === t(key, fallback)) {
      return true
    }
  }
  return false
}

export function buildGatePresetNode(
  node: PelagoPipelineGateStepNode,
  preset: PelagoGatePresetId,
  insideLoop: boolean,
  t: Translate
): PelagoPipelineGateStepNode {
  if (preset === 'grounding90') {
    return {
      ...node,
      title: t('pelago.pipelines.presetGrounding90', 'At least 90% of conclusions have a source'),
      gate: { kind: 'grounding', minGroundingRate: 0.9, requireSchemaValid: true },
      onFail: insideLoop ? 'loop_continue' : 'pause'
    }
  }
  if (preset === 'zeroUngrounded') {
    return {
      ...node,
      title: t('pelago.pipelines.presetZeroUngrounded', 'Every conclusion has a source'),
      gate: {
        kind: 'grounding',
        minGroundingRate: 1,
        maxUngroundedCount: 0,
        requireSchemaValid: true,
        requiredVerdict: 'verified'
      },
      onFail: insideLoop ? 'loop_continue' : 'fail'
    }
  }
  if (preset === 'score90') {
    return {
      ...node,
      title: t('pelago.pipelines.presetScore90', 'Score of 90 or more'),
      gate: { kind: 'json_path', condition: { path: 'output.score', op: '>=', value: 90 } },
      onFail: insideLoop ? 'loop_continue' : 'fail'
    }
  }
  if (preset === 'okTrue') {
    return {
      ...node,
      title: t('pelago.pipelines.presetOkTrue', 'Result is OK (output.ok = true)'),
      gate: { kind: 'json_path', condition: { path: 'output.ok', op: '=', value: true } },
      onFail: insideLoop ? 'loop_continue' : 'fail'
    }
  }
  return {
    ...node,
    title: t('pelago.pipelines.presetApproval', 'Founder Approval Gate'),
    gate: {
      kind: 'human_approval',
      title: t('pelago.pipelines.approvalTitleDefault', 'Approve before continuing'),
      promptTemplate: '{{prev.summary}}'
    },
    onFail: 'pause'
  }
}

export function buildSwitchedGateNode(
  node: PelagoPipelineGateStepNode,
  kind: PelagoPipelineGateSpec['kind'],
  t: Translate
): PelagoPipelineGateStepNode {
  const nextTitle = isDefaultGateTitle(node.title, t)
    ? defaultTitleForGateKind(kind, t)
    : node.title
  if (kind === 'grounding') {
    return {
      ...node,
      title: nextTitle,
      gate: { kind: 'grounding', minGroundingRate: 0.9, requireSchemaValid: true }
    }
  }
  if (kind === 'json_path') {
    return {
      ...node,
      title: nextTitle,
      gate: { kind: 'json_path', condition: { path: 'output.ok', op: '=', value: true } }
    }
  }
  if (kind === 'shell') {
    return {
      ...node,
      title: nextTitle,
      gate: { kind: 'shell', command: 'echo ok', expectedExitCode: 0 }
    }
  }
  return {
    ...node,
    title: nextTitle,
    gate: {
      kind: 'human_approval',
      title: t('pelago.pipelines.approvalSignoffDefault', 'Owner sign-off'),
      promptTemplate: '{{prev.summary}}'
    },
    onFail: 'pause'
  }
}
