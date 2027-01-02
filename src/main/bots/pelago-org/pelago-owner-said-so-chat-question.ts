// A question that the employee asked in plain text, for the answer that the owner typed right below it. What stands
// between the two, or in the list of files itself, must leave no doubt which files "the second one" means.
// ASCII only, for the server bundle.
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { isRootAgentJournalItem } from '../../../shared/agent-session/journal/agent-session-journal-producer'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { stripQuotedAndCodeBlocks } from './pelago-owner-said-so-clauses'
import { extractQuestionCandidateFiles } from './pelago-owner-said-so-options'

const NUMBERED_RE = /^\s*(\d{1,2})[.)\u3001\uff0e]\s*(.*)$/
const BULLET_RE = /^\s*[-*\u2022]\s+(.*)$/
const TABLE_ROW_RE = /^\s*\|(.*)\|\s*$/

/** As the owner saw it: a link is its text, and the signs of the layout are not there. */
const asShown = (text: string): string =>
  text.replace(/\[([^\]\n]+)\]\([^)\n]*\)/g, '$1').replace(/\*\*|__(?=\S)|`/g, '')

/** The file with which each line of a list begins; null when one begins with something else. */
function filesAtStart(lines: readonly string[]): string[] | null {
  const files = lines.map((line) => {
    const [file] = extractQuestionCandidateFiles(line)
    return file !== undefined && /^[\s"'\u201c\u300c\u300a]*$/.test(line.slice(0, line.indexOf(file))) ? file : null
  })
  return files.every((file) => file !== null) && new Set(files).size === files.length ? files : null
}

/** The rows of a table below its head, as `[number, rest]`. */
function tableRows(lines: readonly string[]): string[][] {
  const rows = lines.flatMap((line) => TABLE_ROW_RE.exec(line)?.[1] ?? [])
  const line = rows.findIndex((row) => /^[\s|:-]+$/.test(row))
  return line === -1 ? [] : rows.slice(line + 1).map((row) => row.split('|').map((cell) => cell.trim()))
}

/** The message with its list of files in front, in the order of the numbers in it. Null when a number could mean
 *  something else than the file at that place. */
export function readAsQuestion(written: string): string | null {
  const text = asShown(stripQuotedAndCodeBlocks(written))
  const lines = text.split(/\r?\n/)
  const numbered = lines.map((line) => NUMBERED_RE.exec(line)).filter((found) => found !== null)
  const bullets = lines.flatMap((line) => BULLET_RE.exec(line)?.[1] ?? [])
  const rows = tableRows(lines)
  const lists: string[][] = []
  if (numbered.length > 0) {
    lists.push(numbered.every(([, number], at) => Number(number) === at + 1) ? numbered.map(([, , rest]) => rest!) : [''])
  }
  if (rows.length > 0) {
    const hasNumbers = rows.every(([first]) => /^\d+$/.test(first ?? ''))
    lists.push(hasNumbers && rows.some(([first], at) => Number(first) !== at + 1) ? [''] : rows.map((cells) => cells[hasNumbers ? 1 : 0] ?? ''))
  }
  if (bullets.length > 0 && filesAtStart(bullets)) {
    lists.push(bullets)
  }
  if (lists.length > 1) {
    return null
  }
  const files = lists[0] ? filesAtStart(lists[0]) : []
  return files === null ? null : files.length > 0 ? `${files.join('\u3001')}\n${text}` : text
}

const textOf = (item: AgentJournalRenderItem): string =>
  item.body.kind === 'message'
    ? item.body.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
    : ''

/** What the employee said last before `answer`, as a question; null when anybody else, or the host with news of
 *  something else, spoke in between, or when that turn did not come to its end. */
export function questionBefore(items: readonly AgentJournalRenderItem[], answer: AgentJournalRenderItem): string | null {
  for (let at = items.indexOf(answer) - 1; at >= 0; at -= 1) {
    const item = items[at]!
    const { body } = item
    if (!isRootAgentJournalItem(item) || (body.kind === 'message' && body.role === 'reasoning')) {
      continue
    }
    if (body.kind === 'status' && body.presentation !== 'turn-notice') {
      return null
    }
    if (body.kind === 'question') {
      return null
    }
    if (body.kind !== 'message') {
      continue
    }
    const turnItemId = item.turnScope?.kind === 'turn' ? item.turnScope.turnItemId : null
    const turn = items.find((one) => one.itemId === turnItemId)
    const ended = turn && readAgentJournalTurn(turn.body)
    return body.role === 'assistant' && !body.from && body.origin === undefined && ended?.state === 'completed' && ended.outcome !== 'failure'
      ? readAsQuestion(textOf(item))
      : null
  }
  return null
}
