// A question card that offers files: which file each choice stands for, and which ones the answer lets go.
// ASCII only, for the server bundle.
import { filesLetGoBy } from './pelago-owner-said-so-choice'
import type { OwnerSaidSoDestinationTarget } from './pelago-owner-said-so-rules'

const QUESTION_CANDIDATE_FILE_RE =
  /(?:[A-Za-z0-9_\u4e00-\u9fff.-]+[\\/])*[A-Za-z0-9_\u4e00-\u9fff-]+\.[A-Za-z0-9]{2,8}/g

function normalizeCandidateKey(raw: string): string {
  return raw.trim().replaceAll('\\', '/').replace(/^\.\//, '').toLowerCase()
}

export function extractQuestionCandidateFiles(questionContext: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const match of questionContext.matchAll(QUESTION_CANDIDATE_FILE_RE)) {
    const raw = match[0]!.trim()
    const key = normalizeCandidateKey(raw)
    if (!key || seen.has(key)) {
      continue
    }
    seen.add(key)
    out.push(raw)
  }
  return out
}

export function candidateMatchesTarget(candidate: string, target: OwnerSaidSoDestinationTarget): boolean {
  const candNorm = normalizeCandidateKey(candidate)
  const targetNorm = normalizeCandidateKey(target.primary)
  if (candNorm === targetNorm || targetNorm.endsWith(`/${candNorm}`)) {
    return true
  }
  if (!candNorm.includes('/') && target.fileName) {
    return candNorm === target.fileName.trim().toLowerCase()
  }
  return false
}

/** Words by which a choice says what becomes of its file. */
const SAYS_WHAT_TO_DO_RE =
  /[\u5220\u522a\u7559\u6e05\u5f03\u4e22\u4e1f\u6254]|\b(?:delete|remove|drop|discard|keep|retain)\b/i
/** `1`, `1.`, `(1)` in front of a choice. */
const OPTION_NUMBER_RE = /^[(\uff08]?(\d{1,2})(?:[.\u3001:\uff1a)\uff09]|(?=[\s\u3000]))[\s\u3000]*/
/** What stands behind the name: ` - half price on Monday`. */
const OPTION_REMARK_RE = /\s+[-\u2013\u2014|]+\s.*$|\s*\u2014.*$/s

/** The choice is the name itself, in quotes or not, and at most a remark behind it. */
function startsWithFile(option: string, file: string): boolean {
  const rest = option.replace(OPTION_NUMBER_RE, '').replace(/^["'`\u201c\u300c\u300a]+/, '')
  return rest.startsWith(file) && !/^[\w\u4e00-\u9fff.]/.test(rest.slice(file.length))
}

export type NamedOptions = { files: string[]; withoutEnding: boolean }

/** One file per choice, in the order shown; null when the choices are about something else or numbered otherwise. */
export function filesOfOptions(options: readonly string[]): NamedOptions | 'misnumbered' | null {
  if (options.length < 2) {
    return null
  }
  // "delete a.txt" is a choice about what to do, not a name to keep or not.
  if (options.some((option) => SAYS_WHAT_TO_DO_RE.test(option))) {
    return null
  }
  const numbers = options.map((option) => OPTION_NUMBER_RE.exec(option)?.[1])
  if (numbers.some((number, at) => number !== undefined && Number(number) !== at + 1)) {
    return 'misnumbered'
  }
  const named = options.map((option) => extractQuestionCandidateFiles(option))
  const full = named.every((files, at) => files.length === 1 && startsWithFile(options[at]!, files[0]!))
  if (!full && named.some((files) => files.length > 0)) {
    return null
  }
  const files = full
    ? named.map(([file]) => file!)
    : options.map((option) => option.replace(OPTION_NUMBER_RE, '').replace(OPTION_REMARK_RE, '').trim())
  return files.every(Boolean) && new Set(files.map(normalizeCandidateKey)).size === files.length
    ? { files, withoutEnding: !full }
    : null
}

const withoutEnding = (name: string): string => name.replace(/\.[A-Za-z0-9]{1,8}$/, '')

/** The choices that were ticked, by the names of their files; what was typed stays as it is. */
function tickedFiles(answer: string, options: readonly string[], files: readonly string[]): string {
  const places = answer
    .split('\n')
    .map((line) => options.findIndex((option) => option === line.trim() || option.startsWith(`${line.trim()} \u2014 `)))
  return places.includes(-1) ? answer : places.map((place) => files[place]!).join(', ')
}

export function optionsLetGo(
  answer: string,
  questionContext: string,
  options: readonly string[],
  named: NamedOptions,
  targets: readonly OwnerSaidSoDestinationTarget[]
): boolean {
  const gone = filesLetGoBy(tickedFiles(answer, options, named.files), named.files, questionContext) ?? []
  const fits = (file: string, target: OwnerSaidSoDestinationTarget): boolean =>
    named.withoutEnding
      ? normalizeCandidateKey(withoutEnding(target.fileName ?? '')) === normalizeCandidateKey(file)
      : candidateMatchesTarget(file, target)
  return (
    targets.every((target) => gone.filter((file) => fits(file, target)).length === 1) &&
    // A choice without its ending is one file, not `plan.txt` and `plan.docx`.
    gone.every((file) => targets.filter((target) => fits(file, target)).length <= 1)
  )
}
