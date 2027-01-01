// The one place that knows where a chat line carries the report of a workflow run, and in what shape.
import type { NativeChatTextBlock } from '../../../../shared/native-chat/native-chat-types'
import { parseClaimsMark, type PelagoClaimsMark } from '../../../../shared/ztc-bots/pelago-claims-mark'
import type { CountedTool } from '@/components/pelago-workflows/pelago-workflow-tool-use'

/** Written by the host from the record of the run; no employee has a hand in it. */
export type WorkflowRunReport = {
  runId: string
  name: string
  outcome: 'completed' | 'failed' | 'canceled'
  /** A trial of a plan, not the workflow itself. */
  trial: boolean
  result: string | null
  /** Why it did not finish, in the words of the engine. */
  problem: string | null
  /** Full paths. */
  files: string[]
  toolsUsed: CountedTool[]
  claimsMark?: PelagoClaimsMark | null
}

const OUTCOMES = ['completed', 'failed', 'canceled'] as const

const isText = (value: unknown): value is string => typeof value === 'string'
const textOrNull = (value: unknown): string | null =>
  isText(value) && value.trim() ? value.trim() : null

function isCountedTool(value: unknown): value is CountedTool {
  return (
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    isText(value.name) &&
    'calls' in value &&
    typeof value.calls === 'number' &&
    'failed' in value &&
    typeof value.failed === 'number'
  )
}

/** Null for a line without one, which then shows its own words. */
export function workflowReportOf(block: NativeChatTextBlock): WorkflowRunReport | null {
  const carried: unknown = 'workflowReport' in block ? block.workflowReport : null
  if (typeof carried !== 'object' || carried === null) {
    return null
  }
  const facts = new Map<string, unknown>(Object.entries(carried))
  const runId = textOrNull(facts.get('runId'))
  const outcome = OUTCOMES.find((entry) => entry === facts.get('outcome'))
  if (!runId || !outcome) {
    return null
  }
  const files = facts.get('files')
  const tools = facts.get('toolsUsed')
  return {
    runId,
    outcome,
    name: textOrNull(facts.get('name')) ?? '',
    trial: facts.get('trial') === true,
    result: textOrNull(facts.get('result')),
    problem: textOrNull(facts.get('problem')),
    files: Array.isArray(files) ? files.filter(isText) : [],
    toolsUsed: Array.isArray(tools) ? tools.filter(isCountedTool) : [],
    claimsMark: parseClaimsMark(facts.get('claimsMark'))
  }
}
