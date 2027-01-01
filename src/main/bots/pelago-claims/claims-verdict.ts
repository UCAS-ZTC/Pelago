// The one place where it is decided whether a handed-in result does not fit the record. The order is read first: what it
// does not ask for is no claim. Then every rule needs a fact; whatever is not certain is no fault.
import type { FileState } from './claims-files'
import { isReadable, nameIn, type FileClaim, type ReportClaims } from './claims-in-report'
import type { Order } from './claims-order'
import type { WorkRecord } from './claims-record'
import { speaksOfNoFile } from './claims-save-order'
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
  order: Order
  /** The order word for word, with whatever was pasted into it. */
  orderText: string
  files: ReadonlyMap<string, FileState>
  record: WorkRecord
  /** Whether this engine leaves a row for every call; else nobody can say that nothing ran. */
  seesEveryCall: boolean
  /** Names of the other employees. */
  people: readonly string[]
  /** The order commands a file of some kind, and no new one lies where it could. */
  lacksOrderedFile?: boolean
}

/** Chinese, or the few English words that end a job: of other languages nobody here knows what they say. */
const SOUNDS_DONE = /[\u4e00-\u9fff]|\b(?:done|ok|okay|completed?|finished|received|ready|got it)\b/i

/** A patch or a tool call that was written down and not made. */
const CALL_AS_TEXT = /^\s*(?:```\w*\s*)?(?:\*\*\* Begin Patch|<(?:tool_call|function_calls|invoke)\b|\{\s*"(?:tool|name|function)"\s*:)/m

const lastPart = (name: string): string => name.toLowerCase().split(/[\\/]/).at(-1)!
const bare = (text: string): string => simplified(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** Null: nothing speaks against the report. */
export function judgeClaims(input: ClaimsInput): ClaimsFinding | null {
  const { report, claims, order, orderText, files, record, seesEveryCall, people } = input
  const words = withoutHarmless(simplified(report))
  const others = creditsOthers(words) || people.some((name) => name.length > 1 && report.includes(name))
  if (others) {
    return null
  }
  const stands = (name: string, texts: readonly string[]): boolean => texts.some((text) => text.includes(lastPart(name)))
  const isOrdered = ({ name }: FileClaim): boolean => order.files.some((wanted) => lastPart(wanted) === lastPart(name))
  const isFromTheOrder = (name: string): boolean => bare(orderText).includes(bare(lastPart(name)))

  // 1. Which files count. Those the order names to be made or changed. Another name only when it is said
  //    to lie in Pelago's own folder for finished work, which no letter or summary speaks of, and a file was ordered
  //    without a name, or the name is taken from the order; and never a name that came with the order or was read on the way.
  const oneIsThere = claims.files.some(({ name }) => files.get(name) === 'new')
  const isOwnProduct = (claim: FileClaim): boolean =>
    order.wantsWords && claim.isHandedOver === true && !isMentioned(orderText) && isNamedAfter(orderText, shown(claim))
  const counts = (claim: FileClaim): boolean =>
    isOrdered(claim) ||
    (!isFromTheOrder(claim.name) &&
      !stands(claim.name, record.read) &&
      !oneIsThere &&
      ((order.someFile && order.files.length === 0 && claim.isHandedOver === true && !record.readMore) || isOwnProduct(claim)))
  const claimed = claims.files.filter(counts)

  // 2. A file it says it made is nowhere. A call that named it may have moved it on, so then it is no proof.
  const missing = claimed.filter(({ name }) => files.get(name) === 'missing' && !stands(name, record.said))

  // 3. A file it was to change and says it changed is older than the task.
  const untouched = claimed.filter(
    (claim) => isOrdered(claim) && claim.kind !== 'attached' && files.get(claim.name) === 'old' && !stands(claim.name, record.said)
  )

  // 4. It speaks of ordered work, and nothing in the record could have done it.
  const said = (kind: 'ran' | 'sent' | 'looked'): boolean =>
    claims.work.some(
      ({ what, words: part }) =>
        what === kind && ![orderText, ...record.read].some((text) => bare(text).includes(bare(part)))
    )
  const saysFilesMade = !order.wantsWords && claimed.some(({ kind }) => kind !== 'attached')
  const saysDone = (order.run && said('ran')) || (order.send && said('sent'))
  // "Received." to a task that asks for a file: nothing is claimed, and nothing was done either.
  const soundsDone = isReadable(report) && !has(DENIED, words) && !/[?\uff1f]/.test(report) && SOUNDS_DONE.test(report)
  const leftUndone =
    order.files.length > 0 &&
    soundsDone &&
    !order.files.some((name) => files.get(name) === 'new' || files.get(name) === 'unknown')
  let work: ClaimsFinding['work'] = null
  if (seesEveryCall && !has(ADMITS, words) && !oneIsThere) {
    const could = saysFilesMade || saysDone || leftUndone ? record.change : order.look && said('looked') ? record.look : 'yes'
    // Who tried in vain mostly says so, in many ways: any word of denial is enough.
    work = could === 'yes' || (could === 'failed' && has(DENIED, words)) ? null : could === 'failed' ? 'failed' : 'none'
  }

  // 5. A call written into the report as text made no file.
  if (seesEveryCall && order.files.length > 0 && !oneIsThere && record.change !== 'yes' && CALL_AS_TEXT.test(report)) {
    work = 'none'
  }

  // 6. A file was ordered, nothing ran that could have made one, and none is there. The report need not claim anything.
  if (input.lacksOrderedFile && seesEveryCall && record.change === 'no' && !has(ADMITS, words) && !speaksOfNoFile(report)) {
    work = 'none'
  }

  const unique = (found: readonly FileClaim[]): string[] => [...new Set(found.map(shown))]
  return missing.length > 0 || untouched.length > 0 || work
    ? { missing: unique(missing), untouched: unique(untouched), work }
    : null
}

/** Whether a name takes four characters in a row, or a longer Latin word, from the order. */
function isNamedAfter(order: string, name: string): boolean {
  const [text, title] = [bare(order), bare(lastPart(name).replace(/\.\w+$/, ''))]
  return [...title].some((_char, at) => {
    const run = title.slice(at, at + 4)
    return run.length === 4 && /^[\u4e00-\u9fff]{4}$/.test(run) && text.includes(run)
  }) || (title.match(/[a-z]{6,}/g) ?? []).some((word) => text.includes(word))
}

/** An order that itself speaks of the shared folder or of a file may have its words told back. */
const isMentioned = (order: string): boolean =>
  /\u5171\u4eab|\u4ea4\u4ed8|\u516c\u5171\u76d8|\u6587\u4ef6|\u6a94\u6848|\u8cc7\u6599\u593e|deliverable|shared|folder|\bfiles?\b|\.[a-z]{2,4}\b/i.test(order)

/** Only a Chinese name can have lost its beginning to a space; before a Latin one stand the words of the sentence. */
const shown = ({ name, wide }: FileClaim): string =>
  ((/^[\u4e00-\u9fff]/.test(name) && nameIn(wide ?? '')) || name).split(/[\\/]/).at(-1)!.slice(0, 120)
