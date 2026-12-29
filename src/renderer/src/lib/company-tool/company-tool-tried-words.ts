// What the host says about a try, in the language of the app where the sentence is one of the fixed ones.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoCompanyToolSaved } from '../../../../shared/ztc-bots/pelago-company-tool'
import {
  PELAGO_COMPUTER_PROBLEMS,
  type PelagoComputerProblem
} from '../../../../shared/ztc-bots/pelago-computer-words'

/** Null when it is no known problem of a server. */
export function serverProblemOf(words: string): PelagoComputerProblem | null {
  for (const [problem, sentence] of Object.entries(PELAGO_COMPUTER_PROBLEMS)) {
    if (words.includes(sentence)) {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a key of the table just read.
      return problem as PelagoComputerProblem
    }
  }
  return null
}

export function triedWords(tried: PelagoCompanyToolSaved['tried'], t: Translate): string {
  const problem = tried.ok ? null : serverProblemOf(tried.words)
  return problem
    ? t(`pelago.companyTool.problem.${problem}`, PELAGO_COMPUTER_PROBLEMS[problem])
    : tried.words
}
