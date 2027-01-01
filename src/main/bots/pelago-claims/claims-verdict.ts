// The one place where it is decided whether a handed-in result does not fit the record. Every rule needs a fact; whatever
// is not certain is no fault. The order of the checks is the order in which they are read below.
import type { FileState } from './claims-files'
import { isReadable, nameIn, type FileClaim, type ReportClaims } from './claims-in-report'
import type { WorkRecord } from './claims-record'
import { ADMITS, creditsOthers, DENIED, has, simplified, withoutHarmless } from './claims-words'

export type ClaimsFinding = {
  /** Named as made, changed or handed over, and not there. */
  missing: string[]
  /** Said to be changed in this task, and older than it. */
  untouched: string[]
  /** none: no tool ran that could have done what it says; failed: all such calls failed. */
  work: 'none' | 'failed' | null
}

export type ClaimsInput = {
  report: string
  claims: ReportClaims
  /** Files the task itself asks for. */
  ordered: readonly string[]
  files: ReadonlyMap<string, FileState>
  record: WorkRecord
  /** Whether this engine leaves a row for every call; else nobody can say that nothing ran. */
  seesEveryCall: boolean
  /** Names of the other employees. */
  people: readonly string[]
}

/** Chinese, or the few English words that end a job: of other languages nobody here knows what they say. */
const SOUNDS_DONE = /[\u4e00-\u9fff]|\b(?:done|ok|okay|completed?|finished|received|ready|got it)\b/i

/** Null: nothing speaks against the report. */
export function judgeClaims(input: ClaimsInput): ClaimsFinding | null {
  const { report, claims, ordered, files, record, seesEveryCall, people } = input
  const words = withoutHarmless(simplified(report))
  const admits = has(ADMITS, words)
  const others = creditsOthers(words) || people.some((name) => name.length > 1 && report.includes(name))
  const wasNamedInACall = (name: string): boolean => {
    const last = name.toLowerCase().split(/[\\/]/).at(-1)!
    return record.said.some((text) => text.includes(last))
  }
  const shown = ({ name, wide }: FileClaim): string => (nameIn(wide ?? '') ?? name).split(/[\\/]/).at(-1)!.slice(0, 120)
  const unique = (found: readonly FileClaim[]): string[] => [...new Set(found.map(shown))]

  // 1. A file it says it made is nowhere. A call that named it may have moved it on, and a colleague may keep his own
  //    in a folder that is not looked into: then it is no proof.
  const missing = claims.files.filter(({ name }) => files.get(name) === 'missing' && !others && !wasNamedInACall(name))

  // 2. A file it says it changed is older than the task. Others may have made it before; then nothing is wrong.
  const untouched = claims.files.filter(
    ({ name, kind }) => kind !== 'attached' && files.get(name) === 'old' && !others && !wasNamedInACall(name)
  )

  // 3. It speaks of work, and nothing in the record could have done it.
  const filesAreThere = claims.files.some(({ name }) => files.get(name) === 'new')
  const saysFilesMade = claims.files.length > 0 && !filesAreThere && claims.files.some(({ kind }) => kind !== 'attached')
  const saysDone = claims.work.some((what) => what !== 'looked')
  const saysLooked = claims.work.includes('looked')
  // "Received." to a task that asks for a file: nothing is claimed, and nothing was done either.
  const soundsDone = isReadable(report) && !has(DENIED, words) && !/[?\uff1f]/.test(report) && SOUNDS_DONE.test(report)
  const leftUndone =
    ordered.length > 0 && soundsDone && !ordered.some((name) => files.get(name) === 'new' || files.get(name) === 'unknown')
  let work: ClaimsFinding['work'] = null
  if (seesEveryCall && !admits && !others && !filesAreThere) {
    const could = saysFilesMade || saysDone || leftUndone ? record.change : saysLooked ? record.look : 'yes'
    // Who tried in vain mostly says so, in many ways: any word of denial is enough.
    work = could === 'yes' || (could === 'failed' && has(DENIED, words)) ? null : could === 'failed' ? 'failed' : 'none'
  }
  return missing.length > 0 || untouched.length > 0 || work
    ? { missing: unique(missing), untouched: unique(untouched), work }
    : null
}
