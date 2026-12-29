// What a step hands on when its answer comes from an employee's chat. Employees may close with a block of
// data about their work; the work itself is the answer, and it must not be lost behind that block.
import type { PelagoPipelineOutputMode } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { withoutResultBlock } from '../../../shared/ztc-events/ztc-result-block'
import { readableAnswer } from './pelago-pipeline-data-words'
import { parseJsonOrTextOutput } from './pelago-pipeline-step-prompt'

const SUMMARY_CHARS = 12_000
const TEXT_CHARS = 16_000

function asRecord(value: unknown): Record<string, unknown> | null {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a plain object by the checks before it.
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function outputOfChatAnswer(
  text: string,
  closingData: unknown,
  outputMode?: PelagoPipelineOutputMode
): Record<string, unknown> {
  const data = asRecord(closingData)
  if (!data) {
    return parseJsonOrTextOutput(text, outputMode)
  }
  const shown = withoutResultBlock(text).trim()
  // A reply that is nothing but the block comes back as it was.
  const answer = /`{3,}orca-result/i.test(shown) ? '' : shown
  if (outputMode === 'text' && answer) {
    return { ...data, summary: answer.slice(0, SUMMARY_CHARS), text: answer.slice(0, TEXT_CHARS) }
  }
  if (outputMode === 'json' && answer) {
    // The asked-for JSON is in the answer; what it says wins over the closing data.
    const { summary, text: plain, ...asked } = parseJsonOrTextOutput(answer, 'json')
    if (Object.keys(asked).length > 0) {
      return { ...data, ...asked, summary, ...(plain === undefined ? {} : { text: plain }) }
    }
  }
  return {
    ...data,
    summary:
      typeof data.summary === 'string' && data.summary.trim()
        ? data.summary
        : readableAnswer(text, data).slice(0, SUMMARY_CHARS)
  }
}
