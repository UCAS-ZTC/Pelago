// Shared empty-answer guard for all employee engines (Antigravity/ACP, Codex, Pelago Direct) and
// downstream turn consumers. A normal turn completion with zero visible prose after the last tool
// call must never silently succeed unless a legitimate non-text result or silent wake owns it.

export const EMPTY_ANSWER_ERROR_PREFIX = 'reasoning_only_empty_response:'
export const MAX_EMPTY_ANSWER_RETRIES = 1
export const EMPTY_ANSWER_HUMAN_EN = 'Only thought about it this time, without writing an answer.'

export const EMPTY_ANSWER_CONTINUATION_PROMPT =
  'Your previous turn finished without writing any visible reply to the user. If the requested work is already done, write only the final answer or conclusion directly without redoing completed steps or re-running completed tool calls. Otherwise, finish and reply clearly.'

// Whitespace plus zero-width / bidi / format characters that render nothing visible to a person.
const INVISIBLE_ANSWER_CHARS_RE =
  /(?:[\s\u00AD\u061C\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]|\u034F|\u200D)+/gu

export function stripInvisibleAnswerChars(text: string): string {
  return text.replace(INVISIBLE_ANSWER_CHARS_RE, '')
}

export function hasVisibleAnswerText(text: string | null | undefined): boolean {
  return typeof text === 'string' && stripInvisibleAnswerChars(text).length > 0
}

export function buildEmptyAnswerErrorText(hasReasoning: boolean): string {
  return hasReasoning
    ? `${EMPTY_ANSWER_ERROR_PREFIX} Completed with reasoning only and no visible answer.`
    : `${EMPTY_ANSWER_ERROR_PREFIX} Completed without producing a visible answer.`
}

export function isEmptyAnswerErrorText(text: string | null | undefined): boolean {
  return typeof text === 'string' && /^reasoning_only_empty_response:/i.test(text.trim())
}

/** Strips the internal empty-answer prefix into plain human copy for downstream records and notices. */
export function humanizeEmptyAnswerError(text: string): string {
  return isEmptyAnswerErrorText(text) ? EMPTY_ANSWER_HUMAN_EN : text
}

const NON_TEXT_RESULT_TOOL_NAMES: ReadonlySet<string> = new Set([
  'ask_user_question',
  'ask_question',
  'request_user_input',
  'request_user_input_async',
  'dashboard_card_upsert',
  'dashboard_card_patch',
  'bot_card_upsert',
  'bot_card_patch',
  'im_send_file',
  'send_file',
  'generate_image',
  'image_generation'
])

const SHELL_TOOL_NAMES: ReadonlySet<string> = new Set([
  'run_shell',
  'execute',
  'shell',
  'bash',
  'command_execution',
  'commandexecution'
])

const SHELL_NON_TEXT_DELIVERY_RE =
  /(?:^|[\s;&|()])(?:(?:pelago|orca)\s+)?(?:bot\s+card\s+(?:upsert|patch)\b|bot\s+(?:reply|send)\b[^\n]*--file\b|im\s+send\b[^\n]*--file\b)/i

function bareToolName(toolName: string): string {
  const trimmed = toolName.trim().toLowerCase()
  const afterMcp = trimmed.split('__').at(-1) ?? trimmed
  return afterMcp.split('/').at(-1) ?? afterMcp
}

/** True when a tool call itself delivers a non-text result (question card, board card, file, image). */
export function isNonTextResultToolCall(
  toolName: string | null | undefined,
  commandText?: string | null
): boolean {
  if (typeof toolName === 'string' && toolName.trim().length > 0) {
    const bare = bareToolName(toolName)
    if (NON_TEXT_RESULT_TOOL_NAMES.has(bare)) {
      return true
    }
    if (SHELL_TOOL_NAMES.has(bare) && typeof commandText === 'string' && commandText.length > 0) {
      return SHELL_NON_TEXT_DELIVERY_RE.test(commandText)
    }
  }
  return (
    typeof commandText === 'string' &&
    commandText.length > 0 &&
    SHELL_NON_TEXT_DELIVERY_RE.test(commandText)
  )
}

export type EmptyAnswerCheckInput = {
  /** Turn ended normally (e.g. end_turn / completed). */
  normalCompletion: boolean
  /** Visible assistant prose appeared after the last tool call. */
  hasVisibleTextAfterLastTool: boolean
  /** Reasoning or thought output appeared in the turn. */
  hasReasoning?: boolean
  /** User stopped, interrupted, or steered the turn short. */
  stoppedOrInterrupted?: boolean
  /** Refusal continuation already owns or ran on this turn; never stack a second continuation. */
  refusalContinuationHandled?: boolean
  /** Background commands or subagents are still running and will wake the engine later. */
  hasLiveBackgroundWork?: boolean
  /** Turn ended with a non-text result (question card, approval card, image, file, or board card). */
  endedWithNonTextResult?: boolean
  /** Existing failure notice (quota, sign-in, rate-limit, provider error) already marked this turn. */
  hasExistingFailure?: boolean
  /** Internal slash command such as /compact, /help, /pipeline. */
  isInternalCommand?: boolean
  /** Context compaction turn. */
  isCompaction?: boolean
  /** Silent-allowed system wake such as look-around or memory tidy-up (reply-only). */
  isSilentWake?: boolean
  /** Number of empty-answer nudges already attempted in this turn. */
  retriesUsed: number
  /** Whether this engine/dialect allows an automatic in-turn nudge. */
  allowAutoNudge: boolean
}

export type EmptyAnswerDecision =
  | { action: 'ok' }
  | { action: 'nudge'; prompt: string }
  | { action: 'fail'; errorText: string }

/** Single shared verdict for empty-answer detection across all employee engines. */
export function evaluateEmptyAnswer(input: EmptyAnswerCheckInput): EmptyAnswerDecision {
  if (
    !input.normalCompletion ||
    input.hasVisibleTextAfterLastTool ||
    input.stoppedOrInterrupted ||
    input.hasLiveBackgroundWork ||
    input.endedWithNonTextResult ||
    input.hasExistingFailure ||
    input.isInternalCommand ||
    input.isCompaction ||
    input.isSilentWake
  ) {
    return { action: 'ok' }
  }
  // A refusal continuation already spent this turn's single in-turn nudge; never stack a second one.
  if (
    input.allowAutoNudge &&
    !input.refusalContinuationHandled &&
    input.retriesUsed < MAX_EMPTY_ANSWER_RETRIES
  ) {
    return { action: 'nudge', prompt: EMPTY_ANSWER_CONTINUATION_PROMPT }
  }
  return {
    action: 'fail',
    errorText: buildEmptyAnswerErrorText(input.hasReasoning === true)
  }
}

function readToolCallCommandText(input: unknown): string | undefined {
  if (!input || typeof input !== 'object') {
    return undefined
  }
  const rec = input as Record<string, unknown>
  for (const key of ['command', 'CommandLine', 'command_line', 'commandLine']) {
    const val = rec[key]
    if (typeof val === 'string' && val.trim().length > 0) {
      return val
    }
    if (Array.isArray(val)) {
      const joined = val.filter((part): part is string => typeof part === 'string').join(' ').trim()
      if (joined.length > 0) {
        return joined
      }
    }
  }
  return undefined
}

type JournalTurnInspectItem = {
  agentId?: string | null
  turnScope?: { kind: string; turnItemId?: string }
  body: {
    kind: string
    role?: string
    name?: string
    input?: unknown
    resolution?: { state?: string; selectedOptionId?: string | null }
    blocks?: readonly { type: string; text?: string; name?: string; input?: unknown }[]
  }
}

/** Inspects persisted journal rows belonging to one turn using the same empty-answer criteria. */
export function inspectJournalTurnEmptyAnswer(
  items: readonly JournalTurnInspectItem[],
  turnItemId: string
): {
  hasVisibleTextAfterLastTool: boolean
  endedWithNonTextResult: boolean
  hasReasoning: boolean
} {
  let hasVisibleTextAfterLastTool = false
  let endedWithNonTextResult = false
  let hasReasoning = false
  for (const item of items) {
    if (
      item.agentId ||
      item.turnScope?.kind !== 'turn' ||
      item.turnScope.turnItemId !== turnItemId
    ) {
      continue
    }
    const { body } = item
    if (body.kind === 'question') {
      endedWithNonTextResult = true
      continue
    }
    if (body.kind === 'approval') {
      // Only an approval card still waiting for a decision counts as a non-text outcome.
      if (body.resolution === undefined || body.resolution.state === 'pending') {
        endedWithNonTextResult = true
      }
      continue
    }
    if (body.kind === 'tool-call') {
      const isNonText = isNonTextResultToolCall(body.name, readToolCallCommandText(body.input))
      hasVisibleTextAfterLastTool = false
      endedWithNonTextResult = isNonText
      continue
    }
    if (body.kind !== 'message' || !Array.isArray(body.blocks)) {
      continue
    }
    if (body.role === 'reasoning') {
      if (body.blocks.some((b) => b.type === 'text' && hasVisibleAnswerText(b.text))) {
        hasReasoning = true
      }
      continue
    }
    if (body.role === 'assistant') {
      for (const block of body.blocks) {
        if (block.type === 'tool-call') {
          hasVisibleTextAfterLastTool = false
          endedWithNonTextResult = isNonTextResultToolCall(
            block.name,
            readToolCallCommandText(block.input)
          )
        } else if (block.type === 'image-ref') {
          endedWithNonTextResult = true
        } else if (block.type === 'text' && hasVisibleAnswerText(block.text)) {
          hasVisibleTextAfterLastTool = true
        }
      }
    }
  }
  return { hasVisibleTextAfterLastTool, endedWithNonTextResult, hasReasoning }
}
