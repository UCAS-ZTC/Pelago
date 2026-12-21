// Pure prompt rendering (preserving bounded multiline diffs/feedback safely fenced), model override lookup, and output scrubbing.
import { fenceQuotedText } from '../../../shared/quoted-text-fence'
import type { PelagoPipelineModelOverride } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { extractZtcStructuredResult } from '../../../shared/ztc-events/ztc-event-matcher'
import {
  hasForbiddenJsonKey,
  resolveSafeJsonTemplateValue
} from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'

const LOOP_FEEDBACK_PLACEHOLDER_RE = /\{\{\s*loop\.feedback\b/
const MAX_PIPELINE_VAR_CHARS = 6_000
const INVISIBLE_BIDI_RE = /[\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u206f\ufeff]/g
const UNSAFE_CTRL_RE = /(?!\n|\r|\t)\p{Cc}/gu

/** Formats one interpolated pipeline template variable: short single-line values stay inline, while multiline or long values (>200 chars, e.g. git diffs) are preserved up to 6,000 chars inside a quoted fence. */
export function formatPipelineTemplateValue(raw: string, maxChars = MAX_PIPELINE_VAR_CHARS): string {
  const cleaned = raw.replace(INVISIBLE_BIDI_RE, '').replace(UNSAFE_CTRL_RE, ' ')
  if (!cleaned.trim()) {
    return ''
  }
  const bounded =
    cleaned.length > maxChars ? `${cleaned.slice(0, maxChars)}\n...(truncated)` : cleaned
  if (bounded.includes('\n') || bounded.includes('\r') || bounded.length > 200) {
    return fenceQuotedText(bounded)
  }
  return bounded.trim()
}

/** Renders a pipeline step template preserving multiline diffs, summaries, and JSON arrays safely. */
export function renderBoundedPipelineTemplate(
  template: string,
  evalRoot: Record<string, unknown>,
  nowMs?: number
): string {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, expr: string) => {
    const raw = resolveSafeJsonTemplateValue(expr.trim(), evalRoot, nowMs)
    return raw ? formatPipelineTemplateValue(raw) : ''
  })
}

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
  const basePrompt = renderBoundedPipelineTemplate(promptTemplate, evalRoot)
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
  return `${basePrompt}\n\n[Previous Iteration Rework Feedback]\n${formatPipelineTemplateValue(feedback, 2_000)}${extra}`
}
