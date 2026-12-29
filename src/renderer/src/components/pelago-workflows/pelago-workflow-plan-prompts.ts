// Reads what a person would want to know out of a step's full instruction: the task, how, what to mind and with
// what, without the blocks Pelago adds around them, and with words instead of placeholders.
import type { Translate } from '@/i18n/use-translate'
import { pipelineInputLabel } from '@/components/pelago-pipelines/pelago-pipeline-input-label'
import { SIMPLE_WORKFLOW_COPY } from '../../../../shared/ztc-bots/pelago-simple-workflow-copy'
import {
  PELAGO_WORKFLOW_TOOLS,
  type PelagoWorkflowTool
} from '../../../../shared/ztc-bots/pelago-workflow-plan'

const COPIES = Object.values(SIMPLE_WORKFLOW_COPY)

/** Each block Pelago writes into an instruction begins with one of these, whatever the language. */
const MARKS = COPIES.flatMap((copy) =>
  Object.entries(copy).flatMap(([key, value]: [string, unknown]) =>
    typeof value === 'string' && value && (key.endsWith('Heading') || key.startsWith('result'))
      ? [{ key, words: value }]
      : []
  )
)
const TOOL_NAMES = COPIES.flatMap((copy) => {
  const names: unknown = 'toolNames' in copy ? copy.toolNames : null
  return typeof names === 'object' && names !== null
    ? Object.entries(names).flatMap(([tool, words]: [string, unknown]) =>
        typeof words === 'string' ? [{ tool, words }] : []
      )
    : []
})
const MUST_USE_LEADS = COPIES.flatMap((copy) => {
  const say: unknown = 'mustUseLine' in copy ? copy.mustUseLine : null
  return typeof say === 'function' ? [String(say('')).trim()] : []
})
/** "shop (list_orders): the orders of the day", in either kind of brackets. */
const OWN_TOOL_LINE_RE =
  /^([^(\uff08:\uff1a]+?)\s*(?:[(\uff08][^)\uff09]*[)\uff09])?\s*[:\uff1a]\s*(.+)$/
const PLACEHOLDER_RE = /\{\{\s*([A-Za-z]+)(?:\.([^{}]*?))?\s*\}\}/g

function withoutPlaceholders(text: string, t: Translate): string {
  return text
    .replace(PLACEHOLDER_RE, (_whole, root: string, path: string | undefined) => {
      if (root === 'input' && path) {
        return `“${pipelineInputLabel(t, path)}”`
      }
      if (root === 'prev' || root === 'steps' || root === 'state') {
        return t('pelago.workflows.plan.earlierResult', '(the result so far)')
      }
      return root === 'workspace' ? t('pelago.workflows.plan.project', '(the project)') : ''
    })
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** The text before the first block, then each block under its mark. */
function blocksOf(prompt: string): { first: string; byKey: Map<string, string> } {
  const found = MARKS.flatMap((mark) => {
    const at = prompt.indexOf(mark.words)
    return at !== -1 ? [{ ...mark, at }] : []
  }).toSorted((a, b) => a.at - b.at)
  const byKey = new Map(
    found.map((mark, index) => [
      mark.key,
      prompt.slice(mark.at + mark.words.length, found[index + 1]?.at).trim()
    ])
  )
  return { first: prompt.slice(0, found[0]?.at), byKey }
}

const listOf = (block: string | undefined): string[] =>
  (block ?? '')
    .split('\n')
    .map((line) => line.replace(/^-\s*/, '').trim())
    .filter(Boolean)

export type PromptFacts = {
  task: string
  how: string | null
  cautions: string[]
  tools: PelagoWorkflowTool[]
  /** The owner's own: name and what for. */
  ownTools: { name: string; purpose: string }[]
}

export function factsOfPrompt(prompt: string, t: Translate): PromptFacts {
  const { first, byKey } = blocksOf(prompt)
  const how = withoutPlaceholders(byKey.get('howHeading') ?? '', t)
  const named = listOf(byKey.get('toolsHeading'))
  return {
    // With a block at the very start nothing is left to show, so the whole text is kept then.
    task: withoutPlaceholders(first.trim() ? first : prompt, t),
    how: how || null,
    cautions: listOf(byKey.get('cautionsHeading')),
    tools: PELAGO_WORKFLOW_TOOLS.filter((tool) =>
      TOOL_NAMES.some((entry) => entry.tool === tool && named.includes(entry.words))
    ),
    ownTools: named.flatMap((line) => {
      const own =
        TOOL_NAMES.some((entry) => entry.words === line) ||
        MUST_USE_LEADS.some((lead) => line.startsWith(lead))
          ? null
          : OWN_TOOL_LINE_RE.exec(line)
      return own ? [{ name: own[1] ?? '', purpose: own[2] ?? '' }] : []
    })
  }
}

/** What a reviewer checks by; the whole instruction when it was not written by Pelago. */
export function criteriaOfPrompt(prompt: string, t: Translate): string {
  for (const copy of COPIES) {
    const label = prompt.indexOf(copy.reviewCriteriaLabel)
    if (label !== -1) {
      const from = label + copy.reviewCriteriaLabel.length
      const rule = prompt.indexOf(copy.reviewJsonRule, from)
      const criteria = prompt.slice(from, rule !== -1 ? rule : undefined)
      return withoutPlaceholders(blocksOf(criteria).first || criteria, t)
    }
  }
  return withoutPlaceholders(prompt, t)
}
