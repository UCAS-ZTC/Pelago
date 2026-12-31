// Pure prompt rendering (preserving bounded multiline diffs/feedback safely fenced), model override lookup, and output scrubbing.
import type { BotAgent } from '../../../shared/bot-types'
import { BOT_ORCA_CLI } from '../bot-cli-command'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import { readableAnswer } from './pelago-pipeline-data-words'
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

function tryParseSafePlainObject(candidate: string): Record<string, unknown> | null {
  const trimmed = candidate.trim()
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      !hasForbiddenJsonKey(parsed)
    ) {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified plain JSON object.
      return parsed as Record<string, unknown>
    }
  } catch {
    // Not valid JSON.
  }
  return null
}

/** Extracts the last valid JSON object wrapped in a standard markdown code fence (```json ... ``` or ``` ... ```). */
function extractMarkdownJsonFence(rawText: string): Record<string, unknown> | null {
  const fenceRe = /```(?:json)?[ \t]*\r?\n([\s\S]*?)```/gi
  const matches: string[] = []
  for (const m of rawText.matchAll(fenceRe)) {
    if (m[1]) {
      matches.push(m[1])
    }
  }
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const obj = tryParseSafePlainObject(matches[i]!)
    if (obj) {
      return obj
    }
  }
  return null
}

/** Extracts a balanced top-level JSON object from prose-wrapped LLM output (respecting JSON string escapes). */
function extractBalancedJsonObject(rawText: string): Record<string, unknown> | null {
  if (rawText.length > 64_000) {
    return null
  }
  const candidates: string[] = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false
  for (let i = 0; i < rawText.length; i += 1) {
    const ch = rawText[i]!
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{') {
      if (depth === 0) {
        start = i
      }
      depth += 1
    } else if (ch === '}' && depth > 0) {
      depth -= 1
      if (depth === 0 && start >= 0) {
        candidates.push(rawText.slice(start, i + 1))
        start = -1
      }
    }
  }
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const obj = tryParseSafePlainObject(candidates[i]!)
    if (obj) {
      return obj
    }
  }
  return null
}

export function parseJsonOrTextOutput(
  rawText: string,
  outputMode?: 'text' | 'json' | 'verified_artifact'
): Record<string, unknown> {
  const toResult = (obj: Record<string, unknown>, fallbackText: string): Record<string, unknown> => ({
    ...obj,
    summary:
      typeof obj.summary === 'string' && obj.summary.trim()
        ? obj.summary
        : readableAnswer(fallbackText, obj).slice(0, 4_000)
  })
  const fenced = extractZtcStructuredResult(rawText)
  if (fenced && !hasForbiddenJsonKey(fenced)) {
    return toResult(fenced, rawText)
  }
  if (outputMode === 'text') {
    return { summary: rawText.slice(0, 12_000), text: rawText.slice(0, 16_000) }
  }
  const mdFence = extractMarkdownJsonFence(rawText)
  if (mdFence) {
    return toResult(mdFence, rawText)
  }
  const trimmed = rawText.trim()
  const direct = tryParseSafePlainObject(trimmed)
  if (direct) {
    return toResult(direct, trimmed)
  }
  const embedded = extractBalancedJsonObject(trimmed)
  if (embedded) {
    return toResult(embedded, trimmed)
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

/** A step that lacks something handed its question on as its result, and the next step worked with it. */
export function askInsteadOfGuessingNote(agent: BotAgent): string {
  const how =
    callsPelagoTools(agent)
      ? 'ask with the native `delegation_ask` tool (`question`)'
      : `run \`${BOT_ORCA_CLI} bot delegation ask --question "<your question>"\``
  return `[Pelago: this is one step of a workflow, and your final answer is its result. If something you need is missing (a number, a date, a choice), never hand in a question, a guess or a placeholder: ${how}, end your turn, and finish the step when the answer arrives in this chat.]`
}
