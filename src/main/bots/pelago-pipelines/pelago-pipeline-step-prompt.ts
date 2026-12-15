// Pure prompt rendering (with loop-feedback auto-injection), model override lookup, and output scrubbing for SOP steps.
import type { PelagoPipelineModelOverride } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { extractZtcStructuredResult } from '../../../shared/ztc-events/ztc-event-matcher'
import {
  hasForbiddenJsonKey,
  renderSafePromptFromContext
} from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'

const LOOP_FEEDBACK_PLACEHOLDER_RE = /\{\{\s*loop\.feedback\b/

export function resolveModelOverrideForStep(
  overrides: readonly PelagoPipelineModelOverride[],
  nodeId: string,
  botId: string
): PelagoPipelineModelOverride | null {
  return (
    overrides.find((o) => o.targetKind === 'step' && o.targetId === nodeId) ??
    overrides.find((o) => o.targetKind === 'bot' && o.targetId === botId) ??
    overrides.find((o) => o.targetKind === 'all') ??
    null
  )
}

export function scrubStructuredValue(
  value: unknown,
  secrets: readonly string[],
  depth = 8
): unknown {
  if (depth < 0) {
    return null
  }
  if (typeof value === 'string') {
    return scrubDirectToolText(value, secrets)
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubStructuredValue(item, secrets, depth - 1))
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
        out[k] = scrubStructuredValue(v, secrets, depth - 1)
      }
    }
    return out
  }
  return value
}

export function parseJsonOrTextOutput(rawText: string): Record<string, unknown> {
  const fenced = extractZtcStructuredResult(rawText)
  if (fenced && !hasForbiddenJsonKey(fenced)) {
    return {
      ...fenced,
      summary: typeof fenced.summary === 'string' ? fenced.summary : rawText.slice(0, 2_000)
    }
  }
  const trimmed = rawText.trim()
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        !hasForbiddenJsonKey(parsed)
      ) {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified plain JSON object.
        const obj = parsed as Record<string, unknown>
        return {
          ...obj,
          summary: typeof obj.summary === 'string' ? obj.summary : trimmed.slice(0, 2_000)
        }
      }
    } catch {
      // Plain text response.
    }
  }
  return { summary: rawText, text: rawText }
}

/** Renders an agent step prompt and auto-injects non-empty loop feedback unless already referenced. */
export function renderPipelineStepPrompt(
  promptTemplate: string,
  evalRoot: Record<string, unknown>
): string {
  const basePrompt = renderSafePromptFromContext(promptTemplate, evalRoot)
  if (LOOP_FEEDBACK_PLACEHOLDER_RE.test(promptTemplate)) {
    return basePrompt
  }
  const loopObj =
    evalRoot.loop && typeof evalRoot.loop === 'object' && !Array.isArray(evalRoot.loop)
      ? (evalRoot.loop as Record<string, unknown>)
      : null
  const feedback = typeof loopObj?.feedback === 'string' ? loopObj.feedback.trim() : ''
  if (!feedback) {
    return basePrompt
  }
  const ungrounded = Array.isArray(loopObj?.ungroundedTexts)
    ? loopObj.ungroundedTexts.filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
    : []
  const extra =
    ungrounded.length > 0 && !feedback.includes(ungrounded[0]!)
      ? `\nUngrounded claims to fix: ${ungrounded.slice(0, 8).join(' | ')}`
      : ''
  return `${basePrompt}\n\n[Previous Iteration Rework Feedback]\n${feedback}${extra}`
}
