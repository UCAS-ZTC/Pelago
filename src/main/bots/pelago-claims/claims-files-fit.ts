// Compares the files that were handed in with what the order says in plain words. Whoever made them hears it in the
// answer to the report and can put it right at once; whoever checks them reads the same.
import type { PelagoUnfitFile } from '../../../shared/ztc-bots/pelago-claims-mark'
import type { TextMeasure } from '../../pelago-direct/pelago-direct-text-length'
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
const pagesOf = ({ docx, pptx }: PelagoDeliverableFileFact): number | undefined =>
  docx ? (docx.pagesSource === 'estimated' ? undefined : docx.pagesCount) : pptx?.slideCount

/** Only what does not fit, and only what nobody can read two ways. */
export function filesThatDoNotFit(order: OrderWords, facts: readonly PelagoDeliverableFileFact[]): PelagoUnfitFile[] {
  const namesWhere = (has: (fact: PelagoDeliverableFileFact) => unknown): string[] =>
    facts.filter((fact) => Boolean(has(fact))).map(({ name }) => name)
  const texts = namesWhere(({ text }) => text)
  const paged = namesWhere(({ docx, pptx }) => docx ?? pptx)
  const tables = namesWhere(({ xlsx }) => xlsx)
  const formulas = formulasAskedFor(order)
  return facts.flatMap((fact): PelagoUnfitFile[] => {
    const { name, text, xlsx } = fact
    const length = text ? lengthLimitFor(order, name, texts) : null
    const counted = text && length ? lengthOf(text, length) : 0
    const limit = paged.includes(name) ? pageLimitFor(order, name, paged) : null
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
      ...(text?.note && !wantsCountInFile(order) ? [{ name, what: 'note' as const, words: text.note }] : [])
    ]
  })
}
