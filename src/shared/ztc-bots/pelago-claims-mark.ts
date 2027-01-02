// The plain mark on a result that does not fit what Pelago saw: a file it names is not there, or nothing was done. It is a
// hint to look, never a verdict. Kept beside the result; the same words in the window, on the card and in a notice.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { MessageTranslate } from './pelago-message-translate'

/** A file that was handed in and does not fit the plain words of the order, or holds words that are no part of it. */
export type PelagoUnfitFile = {
  readonly name: string
  readonly what: 'length' | 'pages' | 'formulas' | 'slip' | 'note' | 'number' | 'pieces'
  /** What was counted, and the most the order allows. */
  readonly has?: number
  readonly wants?: number
  /** For a length. */
  readonly unit?: 'characters' | 'words'
  /** Of a formula that is off: where. */
  readonly cells?: string
  /** How the order says it; of a note, how it begins; of a formula, what is off; of an old number, where it stands; of
   *  missing pieces, what was asked for. */
  readonly words: string
}

export type PelagoClaimsMark = {
  /** Files it says it made or hands over, and that are not there. */
  readonly missing: readonly string[]
  /** Files it says it changed, and that are older than the task. */
  readonly untouched: readonly string[]
  /** none: no tool ran that could have done it; failed: all that could have failed. */
  readonly work: 'none' | 'failed' | null
  /** Connected tools the task asked for that were not there while it was done. */
  readonly toolsNotUsed: readonly string[]
  /** Only there when something does not fit. */
  readonly unfit?: readonly PelagoUnfitFile[]
}

const UnfitFileSchema = lazyZodSchema(() =>
  z.object({
    name: z.string(),
    what: z.enum(['length', 'pages', 'formulas', 'slip', 'note', 'number', 'pieces']),
    has: z.number().optional(),
    wants: z.number().optional(),
    unit: z.enum(['characters', 'words']).optional(),
    cells: z.string().optional(),
    words: z.string()
  })
)

/** As a chat row keeps it. */
export const PelagoClaimsMarkSchema = lazyZodSchema(() =>
  z.object({
    missing: z.array(z.string()),
    untouched: z.array(z.string()),
    work: z.enum(['none', 'failed']).nullable(),
    toolsNotUsed: z.array(z.string()),
    unfit: z.array(UnfitFileSchema).optional()
  })
)

/** Where a result keeps it; only the host writes it. */
export const CLAIMS_MARK_KEY = 'claimsMark'
/** Beside it while the employee looks at it once more. */
export const CLAIMS_ASKED_KEY = 'claimsAsked'

const MAX_NAMES = 8
const MAX_NAME = 160
/** Several formulas that are off stand in one line. */
const MAX_WORDS = 1_200

const namesOf = (raw: unknown): string[] =>
  Array.isArray(raw)
    ? raw
        .filter((name): name is string => typeof name === 'string' && name.trim() !== '')
        .slice(0, MAX_NAMES)
        .map((name) => name.slice(0, MAX_NAME))
    : []

function unfitOf(raw: unknown): PelagoUnfitFile[] {
  return (Array.isArray(raw) ? raw : []).slice(0, MAX_NAMES).flatMap((entry) => {
    const file = UnfitFileSchema.safeParse(entry)
    return file.success
      ? [{ ...file.data, name: file.data.name.slice(0, MAX_NAME), words: file.data.words.slice(0, MAX_WORDS) }]
      : []
  })
}

export function parseClaimsMark(raw: unknown): PelagoClaimsMark | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null
  }
  const given = raw as Partial<Record<keyof PelagoClaimsMark, unknown>>
  const unfit = unfitOf(given.unfit)
  const mark: PelagoClaimsMark = {
    missing: namesOf(given.missing),
    untouched: namesOf(given.untouched),
    work: given.work === 'none' || given.work === 'failed' ? given.work : null,
    toolsNotUsed: namesOf(given.toolsNotUsed),
    ...(unfit.length > 0 ? { unfit } : {})
  }
  return mark.missing.length + mark.untouched.length + mark.toolsNotUsed.length + unfit.length > 0 || mark.work ? mark : null
}

/** Reads it from a task's `resultJson`. */
export function claimsMarkOfResult(resultJson: string | null | undefined): PelagoClaimsMark | null {
  if (!resultJson?.includes(CLAIMS_MARK_KEY)) {
    return null
  }
  try {
    const result: unknown = JSON.parse(resultJson)
    return typeof result === 'object' && result !== null && CLAIMS_MARK_KEY in result
      ? parseClaimsMark(result[CLAIMS_MARK_KEY])
      : null
  } catch {
    return null
  }
}

/** One mark out of those of several pieces of work; null when none has one. */
export function joinClaimsMarks(marks: readonly (PelagoClaimsMark | null)[]): PelagoClaimsMark | null {
  const given = marks.filter((mark) => mark !== null)
  const all = (key: 'missing' | 'untouched' | 'toolsNotUsed'): string[] => [...new Set(given.flatMap((mark) => mark[key]))]
  return parseClaimsMark({
    missing: all('missing'),
    untouched: all('untouched'),
    toolsNotUsed: all('toolsNotUsed'),
    unfit: given.flatMap(({ unfit = [] }) => unfit),
    work: given.find(({ work }) => work === 'none')?.work ?? given.find(({ work }) => work)?.work ?? null
  })
}

function unfitWords(t: MessageTranslate, { name, what, has = 0, wants = 0, unit, cells = '', words }: PelagoUnfitFile): string {
  switch (what) {
    case 'length':
      return unit === 'words'
        ? t('pelago.claims.tooManyWords', '{{name}}: {{has}} words, at most {{wants}} asked for', { name, has, wants })
        : t('pelago.claims.tooLong', '{{name}}: {{has}} characters, at most {{wants}} asked for', { name, has, wants })
    case 'pages':
      return t('pelago.claims.tooManyPages', '{{name}}: {{has}} pages, at most {{wants}} asked for', { name, has, wants })
    case 'formulas':
      return t('pelago.claims.noFormulas', '{{name}}: formulas asked for, none in the table', { name })
    case 'slip':
      return t('pelago.claims.formulaSlip', '{{name}}: formulas to check, {{cells}}', { name, cells })
    case 'number':
      return t('pelago.claims.oldNumber', '{{name}}: still says "{{words}}", now {{wants}}', { name, words, wants })
    case 'pieces':
      return t('pelago.claims.piecesMissing', 'Asked for: {{words}}. Files so far: {{has}}', { words, has })
    case 'note':
      return t('pelago.claims.noteInFile', '{{name}}: contains a working note, "{{words}}"', { name, words })
  }
}

/** One short sentence for each thing that does not fit. */
export function claimsMarkWords(t: MessageTranslate, mark: PelagoClaimsMark): string[] {
  const names = (list: readonly string[]): { names: string } => ({
    names: list.join(t('pelago.claims.listSeparator', ', '))
  })
  return [
    ...(mark.missing.length > 0
      ? [t('pelago.claims.missing', 'Files in the report were not found: {{names}}', names(mark.missing))]
      : []),
    ...(mark.untouched.length > 0
      ? [t('pelago.claims.untouched', 'Not changed during the work: {{names}}', names(mark.untouched))]
      : []),
    ...(mark.toolsNotUsed.length > 0
      ? [t('pelago.claims.toolsNotUsed', '{{names}}: not connected during the work, not used', names(mark.toolsNotUsed))]
      : []),
    ...(mark.unfit ?? []).map((file) => unfitWords(t, file)),
    ...(mark.work === 'none'
      ? [t('pelago.claims.noWork', 'No record of work, please check')]
      : mark.work === 'failed'
        ? [t('pelago.claims.allFailed', 'No step of the work succeeded, please check')]
        : [])
  ]
}

type HostLocale = 'en' | 'zh' | 'zh-Hant'

/** For what the host writes itself. A test keeps them equal to the window's catalogs. */
export const CLAIMS_HOST_WORDS: Readonly<Record<'zh' | 'zh-Hant', Readonly<Record<string, string>>>> = {
  zh: {
    'pelago.claims.listSeparator': '、',
    'pelago.claims.missing': '未找到报告中的文件：{{names}}',
    'pelago.claims.untouched': '执行期间未改动：{{names}}',
    'pelago.claims.toolsNotUsed': '{{names}} 执行时未连接，未使用',
    'pelago.claims.tooLong': '{{name}}：{{has}} 字，要求不超过 {{wants}} 字',
    'pelago.claims.tooManyWords': '{{name}}：{{has}} 词，要求不超过 {{wants}} 词',
    'pelago.claims.tooManyPages': '{{name}}：{{has}} 页，要求不超过 {{wants}} 页',
    'pelago.claims.noFormulas': '{{name}}：要求使用公式，表格中没有公式',
    'pelago.claims.formulaSlip': '{{name}}：公式疑点 {{cells}}',
    'pelago.claims.oldNumber': '{{name}}：仍写“{{words}}”，现为 {{wants}}',
    'pelago.claims.piecesMissing': '要求{{words}}，目前文件 {{has}} 个',
    'pelago.claims.noteInFile': '{{name}}：文件中留有制作说明“{{words}}”',
    'pelago.claims.noWork': '无操作记录，请核对',
    'pelago.claims.allFailed': '操作均未成功，请核对'
  },
  'zh-Hant': {
    'pelago.claims.listSeparator': '、',
    'pelago.claims.missing': '未找到報告中的檔案：{{names}}',
    'pelago.claims.untouched': '執行期間未改動：{{names}}',
    'pelago.claims.toolsNotUsed': '{{names}} 執行時未連線，未使用',
    'pelago.claims.tooLong': '{{name}}：{{has}} 字，要求不超過 {{wants}} 字',
    'pelago.claims.tooManyWords': '{{name}}：{{has}} 詞，要求不超過 {{wants}} 詞',
    'pelago.claims.tooManyPages': '{{name}}：{{has}} 頁，要求不超過 {{wants}} 頁',
    'pelago.claims.noFormulas': '{{name}}：要求使用公式，表格中沒有公式',
    'pelago.claims.formulaSlip': '{{name}}：公式疑點 {{cells}}',
    'pelago.claims.oldNumber': '{{name}}：仍寫「{{words}}」，現為 {{wants}}',
    'pelago.claims.piecesMissing': '要求{{words}}，目前檔案 {{has}} 個',
    'pelago.claims.noteInFile': '{{name}}：檔案中留有製作說明「{{words}}」',
    'pelago.claims.noWork': '無操作記錄，請核對',
    'pelago.claims.allFailed': '操作均未成功，請核對'
  }
}

export function claimsMarkHostWords(mark: PelagoClaimsMark, locale: HostLocale): string[] {
  return claimsMarkWords((key, english, params) => {
    const words = locale === 'en' ? english : (CLAIMS_HOST_WORDS[locale][key] ?? english)
    return words.replace(/\{\{(\w+)\}\}/g, (_whole, name: string) => String(params?.[name] ?? ''))
  }, mark)
}

function unfitFact({ name, what, has = 0, wants = 0, unit, words }: PelagoUnfitFile): string {
  switch (what) {
    case 'length':
      return unit === 'words'
        ? `${name} has ${has} words without its title; the order says "${words}".`
        : `${name} has ${has} characters (punctuation counts, spaces do not, the title only if the order says so); the order says "${words}".`
    case 'pages':
      return `${name} has ${has} pages; the order says "${words}".`
    case 'formulas':
      return `${name} holds no formula, only typed-in numbers; the order says "${words}".`
    case 'number':
      return `${name} still says "${words}"; your owner said ${wants} last.`
    case 'pieces':
      return `Your owner asked for "${words}" to use; as files there are only ${has}: ${name}.`
    case 'slip':
      return `In ${name}, formulas seem off: ${words}.`
    case 'note':
      return `${name} holds a note about the work that is no part of the piece ("${words}"). Whoever uses the file gets it too; what is meant for whoever checks it belongs in the report.`
  }
}

/** The exact facts, for the employee and for whoever checks the work. */
export function claimsFacts(mark: PelagoClaimsMark): string[] {
  return [
    ...mark.missing.map((name) => `The report names ${name}; it does not exist.`),
    ...mark.untouched.map((name) => `The report says ${name} was changed; it was not touched since the task began.`),
    ...(mark.unfit ?? []).map(unfitFact),
    ...mark.toolsNotUsed.map((name) => `The connected tool ${name} was not there yet while the answer was made, and it was not used.`),
    ...(mark.work === 'none'
      ? ['No tool ran in this task that could have done what the report says.']
      : mark.work === 'failed'
        ? ['Every tool call in this task that could have done what the report says failed.']
        : [])
  ]
}
