// Compares the files that were handed in with what the order says in plain words. Whoever made them hears it in the
// answer to the report and can put it right at once; whoever checks them reads the same.
import { CLAIMS_MARK_KEY, parseClaimsMark, type PelagoUnfitFile } from '../../../shared/ztc-bots/pelago-claims-mark'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { TextMeasure } from '../../pelago-direct/pelago-direct-text-length'
import { parseDelegationResultObject } from '../pelago-org/pelago-delegation-deliverables'
import { parseDeliverableChecksLedger } from '../pelago-org/pelago-deliverable-checks-ledger'
import type { PelagoDeliverableFileFact } from '../pelago-org/pelago-deliverable-file-facts'
import {
  formulasAskedFor,
  lengthLimitFor,
  pageLimitFor,
  wantsCountInFile,
  type LengthLimit,
  type OrderWords
} from './claims-order-limits'

/** The one count that decides, in the unit of the order. */
export const lengthOf = (text: TextMeasure, { unit, withTitle }: Pick<LengthLimit, 'unit' | 'withTitle'>): number =>
  unit === 'words' ? text.words : text.characters + (withTitle ? text.titleCharacters : 0)

/** Exact pages only: an estimate may be wrong by one. */
const pagesOf = ({ docx, pptx, pdfPages }: PelagoDeliverableFileFact): number | undefined =>
  docx ? (docx.pagesSource === 'estimated' ? undefined : docx.pagesCount) : (pptx?.slideCount ?? pdfPages)

/** Only what does not fit, and only what nobody can read two ways. */
export function filesThatDoNotFit(
  /** One order, or what the owner said one after the other, newest first: the newest word on a thing counts. */
  said: OrderWords | readonly OrderWords[],
  facts: readonly PelagoDeliverableFileFact[]
): PelagoUnfitFile[] {
  const orders = 'body' in said ? [said] : said
  const newest = <Limit>(read: (order: OrderWords) => Limit | null): Limit | null => {
    for (const order of orders) {
      const limit = read(order)
      if (limit !== null) {
        return limit
      }
    }
    return null
  }
  /** A file called `notice.txt` is known by its title. */
  const nameOf = ({ name, text }: PelagoDeliverableFileFact): string =>
    /\p{Script=Han}/u.test(name) ? name : `${name} ${text?.title ?? ''}`.trim()
  const namesWhere = (has: (fact: PelagoDeliverableFileFact) => unknown): string[] =>
    facts.filter((fact) => Boolean(has(fact))).map(nameOf)
  const texts = namesWhere(({ text }) => text)
  const paged = namesWhere(({ docx, pptx, pdfPages }) => docx ?? pptx ?? pdfPages)
  const tables = namesWhere(({ xlsx }) => xlsx)
  const formulas = newest(formulasAskedFor)
  return facts.flatMap((fact): PelagoUnfitFile[] => {
    const { name, text, xlsx } = fact
    const known = nameOf(fact)
    const length = text ? newest((order) => lengthLimitFor(order, known, texts)) : null
    const counted = text && length ? lengthOf(text, length) : 0
    const limit = paged.includes(known) ? newest((order) => pageLimitFor(order, known, paged)) : null
    const pages = pagesOf(fact)
    return [
      ...(length && counted > length.atMost
        ? [{ name, what: 'length' as const, unit: length.unit, has: counted, wants: length.atMost, words: length.words }]
        : []),
      ...(limit && pages !== undefined && pages > limit.atMost
        ? [{ name, what: 'pages' as const, has: pages, wants: limit.atMost, words: limit.words }]
        : []),
      ...(xlsx && formulas && tables.length === 1 && xlsx.formulaCount === 0
        ? [{ name, what: 'formulas' as const, words: formulas }]
        : []),
      ...(xlsx?.slips?.length
        ? [{ name, what: 'slip' as const, cells: xlsx.slips.map(({ cells }) => cells).join(', '), words: xlsx.slips.map(({ words }) => words).join('; ') }]
        : []),
      ...(text?.note && !orders.some(wantsCountInFile) ? [{ name, what: 'note' as const, words: text.note }] : [])
    ]
  })
}

/** The result once some of its files were put right: what did not fit in them is looked at again. */
export function withUnfitFiles(
  record: PelagoDelegationRecord,
  changed: readonly PelagoDeliverableFileFact[]
): string {
  const { [CLAIMS_MARK_KEY]: before, ...result } = parseDelegationResultObject(record.resultJson)
  const now = new Map(changed.map((fact) => [fact.path, fact]))
  const facts = (parseDeliverableChecksLedger(record.resultJson)?.fileFacts ?? []).map((fact) => now.get(fact.path) ?? fact)
  const mark = parseClaimsMark({ ...parseClaimsMark(before), unfit: filesThatDoNotFit(record, facts) })
  return JSON.stringify(mark ? { ...result, [CLAIMS_MARK_KEY]: mark } : result)
}
