// Facts that the owner himself gave need no source on a slide, and the company's own numbers never stand on one. What is
// not in his words still needs its source: naming his order as the source of it does not help.
import type {
  PelagoPresentationCitation,
  PelagoPresentationSlideSpec,
  PelagoPresentationSpec
} from '../../shared/pelago-presentations/pelago-presentation-types'

/** `D-e81991d4e84a459b`: a task, sheet, question or ticket. A short one that is all digits is somebody's own number. */
const INTERNAL_NUMBER = /\b(?:D|P|Q|A|T|SP)-(?:[0-9a-f]{16}|(?=\d*[a-f])(?:[0-9a-f]{12}|[0-9a-f]{8}))\b/i
const ORDER_LABEL =
  /\u4efb\u52a1\u5355|\u4efb\u52d9\u55ae|(?:\u6d3e\u5355|\u6d3e\u55ae|\u4efb\u52a1|\u4efb\u52d9)(?:\u8bf4\u660e|\u8aaa\u660e|\u8981\u6c42|\u5185\u5bb9|\u5167\u5bb9)|(?:\u8001\u677f|\u8001\u95c6|\u4e1a\u4e3b|\u696d\u4e3b)\u7684?(?:\u8981\u6c42|\u6307\u793a|\u4efb\u52a1|\u4efb\u52d9|\u4ea4\u4ee3|\u6d88\u606f|\u539f\u8bdd|\u539f\u8a71)|\bdelegation\b|\b(?:task|job|owner(?:['\u2019]s)?) (?:order|brief|request|message|instruction)s?\b/i
const FILE_NAME = /\.[a-z]{2,5}\b/i

/** Where a picture lies, and the old text of a change, are not what a reader sees. */
const UNSEEN = new Set(['path', 'add_picture', 'picture', 'replace_with', 'replace'])

export function internalNumberIn(value: unknown): string | null {
  const text = typeof value === 'string' ? value : JSON.stringify(value, (key, part: unknown) => (UNSEEN.has(key) ? undefined : part))
  return INTERNAL_NUMBER.exec(text ?? '')?.[0] ?? null
}

const citesTheOrder = ({ artifactId, url, sourceLabel }: PelagoPresentationCitation): boolean =>
  !artifactId && !url && (internalNumberIn(sourceLabel) !== null || (ORDER_LABEL.test(sourceLabel) && !FILE_NAME.test(sourceLabel)))

/** The deck without citations of the order: nobody outside knows it, and it is looked into directly. */
export function withoutOrderCitations(spec: PelagoPresentationSpec): PelagoPresentationSpec {
  return { ...spec, slides: spec.slides.map((slide) => ({ ...slide, citations: slide.citations.filter((one) => !citesTheOrder(one)) })) }
}

/** What of the deck a reader could see with a number of the company in it. */
export function internalNumberOn(spec: PelagoPresentationSpec): { slideId: string | null; number: string } | null {
  const { slides, ...deck } = spec
  const ofDeck = internalNumberIn(deck)
  if (ofDeck) {
    return { slideId: null, number: ofDeck }
  }
  for (const { id, ...shown } of slides) {
    const number = internalNumberIn(shown)
    if (number) {
      return { slideId: id, number }
    }
  }
  return null
}

const NUMBER = /\d+(?:,\d{3})*(?:\.\d+)?/g
const UNIT_BEHIND = /(\d)\s*[\u5e74\u6708\u65e5\u53f7\u865f\u65f6\u6642\u70b9\u9ede\u5206\u5143\u5757\u584a%\uff05]/g
const HAN_RUN = /[\u3400-\u9fff]+/g
const LATIN_WORD = /[a-z\u00e0-\u024f][a-z\u00e0-\u024f'\u2019-]+/g
/** They say nothing by themselves. */
const GLUE = /[\u7684\u548c\u4e0e\u8207\u53ca\u8ddf\u5e76\u4e26\u6216\u5728\u4e3a\u70ba\u662f\u4e86\u5171\u6bcf\u81f3\u5230]/
const STOP_WORDS = new Set('a an the of and or for to in on at is are with from by as it its our your we rmb cny yuan usd'.split(' '))

const HAN_DIGITS = '\u96f6\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d'
/** "一月十日" is "1月10日". */
const HAN_NUMBER = /([\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d]?)(\u5341?)([\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d]?)(?=[\u6708\u65e5\u53f7\u865f\u5143\u5757\u584a])/g
const digitsOf = (whole: string, tens: string, ten: string, ones: string): string =>
  whole === '' ? '' : ten === '' ? `${tens}${ones}`.replace(/./g, (sign) => `${HAN_DIGITS.indexOf(sign)}`) : `${(HAN_DIGITS.indexOf(tens || '\u4e00') * 10) + Math.max(0, HAN_DIGITS.indexOf(ones || '\u96f6'))}`

const plain = (text: string): string => text.normalize('NFKC').toLowerCase().replace(HAN_NUMBER, digitsOf)
const numbersIn = (text: string): number[] => [...text.matchAll(NUMBER)].map(([digits]) => Number(digits.replaceAll(',', '')))
const isYear = (value: number): boolean => Number.isInteger(value) && value >= 1900 && value < 2100
const pairsOf = (run: string): string[] => Array.from({ length: run.length - 1 }, (_, at) => run.slice(at, at + 2))

/** A test for one piece of text: whether the owner's words hold all its numbers and all its words. */
function inWordsOf(order: readonly string[]): (text: string, onlyNumbers?: boolean) => boolean {
  const said = plain(order.join('\n'))
  const numbers = new Set(numbersIn(said))
  const runs = said.match(HAN_RUN) ?? []
  const pairs = new Set(runs.flatMap(pairsOf))
  const signs = new Set(runs.flatMap((run) => [...run]))
  const words = new Set(said.match(LATIN_WORD) ?? [])
  return (text, onlyNumbers = false) => {
    const line = plain(text)
    const shown = numbersIn(line)
    const isDated = shown.some((value) => !isYear(value) && numbers.has(value))
    // "March 1" may become "March 1, 2027"; a year alone is a fact of its own.
    if (!shown.every((value) => numbers.has(value) || (isYear(value) && (isDated || onlyNumbers)))) {
      return false
    }
    return (
      onlyNumbers ||
      ((line.replace(UNIT_BEHIND, '$1 ').match(HAN_RUN) ?? [])
        .flatMap((run) => run.split(GLUE))
        .every((run) => (run.length === 1 ? signs.has(run) : pairsOf(run).every((pair) => pairs.has(pair)))) &&
        (line.match(LATIN_WORD) ?? []).every((word) => words.has(word) || STOP_WORDS.has(word)))
    )
  }
}

/** Headings only name what stands below them, so only their numbers count. */
const headingsOf = ({ title, leftColumn, rightColumn, table, chart }: PelagoPresentationSlideSpec): (string | undefined)[] => [
  title, leftColumn?.heading, rightColumn?.heading, chart?.title, chart?.valueAxisTitle, ...(table?.headers ?? [])
]

const factsOf = (slide: PelagoPresentationSlideSpec): (string | undefined)[] => [
  slide.subtitle,
  ...(slide.bullets ?? []),
  ...(slide.leftColumn?.bullets ?? []),
  ...(slide.rightColumn?.bullets ?? []),
  ...(slide.kpis ?? []).flatMap(({ label, value, delta, detail }) => [label, value, delta, detail]),
  ...(slide.chart ? [...slide.chart.categories, ...slide.chart.series.flatMap(({ name, values }) => [name, ...values.map(String)])] : []),
  ...(slide.table ? [...slide.table.rows.flat(), slide.table.caption] : []),
  ...(slide.timeline ?? []).flatMap(({ date, title, detail }) => [date, title, detail]),
  slide.quote?.text, slide.quote?.attribution, slide.quote?.role,
  slide.media?.caption
]

/** What of a slide the owner did not say himself, in the words of the slide. */
export function notInOwnersWords(slide: PelagoPresentationSlideSpec, order: readonly string[]): string[] {
  const isSaid = inWordsOf(order)
  const missing = [
    ...headingsOf(slide).filter((text) => text && !isSaid(text, true)),
    ...factsOf(slide).filter((text) => text && !isSaid(text))
  ]
  return missing.filter((text) => text !== undefined)
}
