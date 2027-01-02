// What a department.memory.set proposal stores: the added fact alone, or a whole text with the file
// state it was written against, so an approval that comes later never undoes what others saved.
import { parseBotMemoryFacts } from '../../../shared/bot-memory-lines'
import { getDiskBaselineSignature } from '../../../shared/file-write/disk-baseline-signature'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { readPelagoDepartmentMemory } from './pelago-department-memory'

/** The most characters one added fact may have; approval refuses longer ones. */
export const DEPARTMENT_MEMORY_APPEND_MAX_CHARS = 2_000

const LIST_LINE = /^[-*]\s/

export type DepartmentMemoryEdit = { text: string; expectedSignature?: string }
/** Takes one line out. `fact` is the line as it stands in the file; `text` repeats it for whoever shows the sheet. */
export type DepartmentMemoryForget = { op: 'forget'; fact: string; text: string }

/** Turns a proposed MEMORY.md text into what approval will apply. */
export async function departmentMemoryProposalPayload(
  deptId: string,
  proposed: DepartmentMemoryEdit | DepartmentMemoryForget
): Promise<Record<string, unknown>> {
  if ('op' in proposed) {
    return { deptId, ...proposed }
  }
  const current = await readPelagoDepartmentMemory(deptId)
  const signature = getDiskBaselineSignature(current)
  if (proposed.expectedSignature !== undefined && proposed.expectedSignature !== signature) {
    throw new InvalidArgumentError(
      'Department MEMORY.md changed since it was read. Read it again, then send the update again.'
    )
  }
  const fact = addedDepartmentFact(current, proposed.text)
  return fact
    ? {
        deptId,
        op: 'append',
        text: fact.text,
        ...(fact.source ? { sourceLabel: fact.source } : {})
      }
    : { deptId, text: proposed.text, expectedSignature: signature }
}

/** The one fact `next` adds to `current` at its end or on top of its list; null for any other edit. */
function addedDepartmentFact(
  current: string,
  next: string
): { text: string; source: string | null } | null {
  const rows = (text: string): string[] =>
    text.split(/\r?\n/).flatMap((line) => (line.trim() === '' ? [] : [line.trimEnd()]))
  const [before, after] = [rows(current), rows(next)]
  if (after.length !== before.length + 1) {
    return null
  }
  const differs = before.findIndex((line, index) => line !== after[index])
  const at = differs === -1 ? before.length : differs
  const onTopOfList =
    LIST_LINE.test(after[at]) && at === before.findIndex((line) => LIST_LINE.test(line))
  if (
    (at !== before.length && !onTopOfList) ||
    before.slice(at).some((line, index) => line !== after[at + 1 + index]) ||
    /^\s/.test(after[at])
  ) {
    return null
  }
  // Read from the whole text, where a line inside a code fence is no fact.
  const nextLines = next.split(/\r?\n/)
  const fact = parseBotMemoryFacts(next).find(
    ({ line }) => nextLines[line].trimEnd() === after[at]
  )
  return fact && fact.text.length <= DEPARTMENT_MEMORY_APPEND_MAX_CHARS ? fact : null
}

/** Whether a line of the file already states this fact, whatever its date and source. */
export function departmentMemoryStates(text: string, fact: string): boolean {
  const wanted = fact.trim().toLowerCase()
  return parseBotMemoryFacts(text).some(
    (known) => known.text.replace(/^\[\d{4}-\d{2}-\d{2}\]\s*/, '').trim().toLowerCase() === wanted
  )
}
