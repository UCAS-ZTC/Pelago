// The plain mark on a result that does not fit what Pelago saw: a file it names is not there, or nothing was done. It is a
// hint to look, never a verdict. Kept beside the result; the same words in the window, on the card and in a notice.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { MessageTranslate } from './pelago-message-translate'

export type PelagoClaimsMark = {
  /** Files it says it made or hands over, and that are not there. */
  readonly missing: readonly string[]
  /** Files it says it changed, and that are older than the task. */
  readonly untouched: readonly string[]
  /** none: no tool ran that could have done it; failed: all that could have failed. */
  readonly work: 'none' | 'failed' | null
  /** Connected tools the task asked for that were not there while it was done. */
  readonly toolsNotUsed: readonly string[]
}

/** As a chat row keeps it. */
export const PelagoClaimsMarkSchema = lazyZodSchema(() =>
  z.object({
    missing: z.array(z.string()),
    untouched: z.array(z.string()),
    work: z.enum(['none', 'failed']).nullable(),
    toolsNotUsed: z.array(z.string())
  })
)

/** Where a result keeps it; only the host writes it. */
export const CLAIMS_MARK_KEY = 'claimsMark'
/** Beside it while the employee looks at it once more. */
export const CLAIMS_ASKED_KEY = 'claimsAsked'

const MAX_NAMES = 8
const MAX_NAME = 160

const namesOf = (raw: unknown): string[] =>
  Array.isArray(raw)
    ? raw
        .filter((name): name is string => typeof name === 'string' && name.trim() !== '')
        .slice(0, MAX_NAMES)
        .map((name) => name.slice(0, MAX_NAME))
    : []

export function parseClaimsMark(raw: unknown): PelagoClaimsMark | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null
  }
  const given = raw as Partial<Record<keyof PelagoClaimsMark, unknown>>
  const mark: PelagoClaimsMark = {
    missing: namesOf(given.missing),
    untouched: namesOf(given.untouched),
    work: given.work === 'none' || given.work === 'failed' ? given.work : null,
    toolsNotUsed: namesOf(given.toolsNotUsed)
  }
  return mark.missing.length + mark.untouched.length + mark.toolsNotUsed.length > 0 || mark.work ? mark : null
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
    work: given.find(({ work }) => work === 'none')?.work ?? given.find(({ work }) => work)?.work ?? null
  })
}

/** One short sentence for each thing that does not fit. */
export function claimsMarkWords(t: MessageTranslate, mark: PelagoClaimsMark): string[] {
  const names = (list: readonly string[]): { names: string } => ({
    names: list.join(t('pelago.claims.listSeparator', ', '))
  })
  return [
    ...(mark.missing.length > 0
      ? [t('pelago.claims.missing', 'Could not find the file it names: {{names}}', names(mark.missing))]
      : []),
    ...(mark.untouched.length > 0
      ? [t('pelago.claims.untouched', 'This file was not changed during the task: {{names}}', names(mark.untouched))]
      : []),
    ...(mark.toolsNotUsed.length > 0
      ? [t('pelago.claims.toolsNotUsed', '{{names}} was not connected at the time and was not used', names(mark.toolsNotUsed))]
      : []),
    ...(mark.work === 'none'
      ? [t('pelago.claims.noWork', 'There is no record of any actual work this time. Please check')]
      : mark.work === 'failed'
        ? [t('pelago.claims.allFailed', 'None of the steps it tried worked this time. Please check')]
        : [])
  ]
}

type HostLocale = 'en' | 'zh' | 'zh-Hant'

/** For what the host writes itself. A test keeps them equal to the window's catalogs. */
export const CLAIMS_HOST_WORDS: Readonly<Record<'zh' | 'zh-Hant', Readonly<Record<string, string>>>> = {
  zh: {
    'pelago.claims.listSeparator': '、',
    'pelago.claims.missing': '没有找到它说的文件：{{names}}',
    'pelago.claims.untouched': '这个文件在这次任务里没有改动过：{{names}}',
    'pelago.claims.toolsNotUsed': '{{names}} 当时还没连上，这次没有用到',
    'pelago.claims.noWork': '这次没有实际操作的记录，请核对',
    'pelago.claims.allFailed': '这次试过的操作都没有成功，请核对'
  },
  'zh-Hant': {
    'pelago.claims.listSeparator': '、',
    'pelago.claims.missing': '沒有找到它說的檔案：{{names}}',
    'pelago.claims.untouched': '這個檔案在這次任務裡沒有改動過：{{names}}',
    'pelago.claims.toolsNotUsed': '{{names}} 當時還沒連上，這次沒有用到',
    'pelago.claims.noWork': '這次沒有實際操作的紀錄，請核對',
    'pelago.claims.allFailed': '這次試過的操作都沒有成功，請核對'
  }
}

export function claimsMarkHostWords(mark: PelagoClaimsMark, locale: HostLocale): string[] {
  return claimsMarkWords((key, english, params) => {
    const words = locale === 'en' ? english : (CLAIMS_HOST_WORDS[locale][key] ?? english)
    return words.replace(/\{\{(\w+)\}\}/g, (_whole, name: string) => String(params?.[name] ?? ''))
  }, mark)
}

/** The exact facts, for the employee and for whoever checks the work. */
export function claimsFacts(mark: PelagoClaimsMark): string[] {
  return [
    ...mark.missing.map((name) => `The report names ${name}; it does not exist.`),
    ...mark.untouched.map((name) => `The report says ${name} was changed; it was not touched since the task began.`),
    ...mark.toolsNotUsed.map((name) => `The connected tool ${name} was not there yet while the answer was made, and it was not used.`),
    ...(mark.work === 'none'
      ? ['No tool ran in this task that could have done what the report says.']
      : mark.work === 'failed'
        ? ['Every tool call in this task that could have done what the report says failed.']
        : [])
  ]
}
