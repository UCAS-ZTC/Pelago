// What an employee made for its owner without anybody in between. At the end of such a turn Pelago looks at the files with
// the same facts as at a hand-in, and at what the owner said in the matter. Only when something plainly does not fit does
// the employee hear it, once, behind its closing words; then it puts it right. Nothing off: no message, no call.
//
// Before, a table whose amounts were all one row off went to the owner, and a notice still said 40 after "60 people now".
import { basename } from 'node:path'
import { fenceQuotedText } from '../../../shared/quoted-text-fence'
import { BOT_QUIET_MARKER } from '../../../shared/bot-quiet-result'
import type { Bot } from '../../../shared/bot-types'
import { claimsFacts, claimsMarkHostWords, parseClaimsMark, type PelagoClaimsMark, type PelagoUnfitFile } from '../../../shared/ztc-bots/pelago-claims-mark'
import type { AgentJournalSnapshot } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { onlyAsksOrAnnounces } from '../pelago-org/pelago-delegation-last-words'
import type { FileChange } from '../pelago-org/pelago-files-made-together'
import { inspectDeliverableFiles } from '../pelago-org/pelago-deliverable-file-facts'
import { changedNumbersIn, piecesAskedFor, staleNumbers } from './claims-changed-numbers'
import { textOfPiece } from './claims-file-text'
import { filesThatDoNotFit } from './claims-files-fit'
import { matterOf, OWN_WORK_HEADER, readOwnTurns, type FileOnDisk } from './claims-own-work-chat'

/** More turns back nobody means the same files without having touched them since. */
const TURNS_READ = 30

export type OwnWorkPorts = {
  /** The chat's newest turns; null when it cannot be read. */
  readChat: (sessionId: string, turns: number) => Promise<Pick<AgentJournalSnapshot, 'items' | 'submissions'> | null>
  homeOf: (bot: Bot) => string
  /** What the record says the employee changed in this chat. */
  changesIn: (bot: Bot, sessionId: string) => Promise<readonly FileChange[]>
  /** What lies in the employee's folder and was changed lately. */
  recentFiles: (bot: Bot) => Promise<readonly FileOnDisk[]>
  /** The chat is that of a task or a group, or its turn is not the owner's: somebody else looks at the work. */
  isLookedAfter: (bot: Bot, sessionId: string) => Promise<boolean>
  /** Parts of the work were handed out from this chat since then. */
  hasHandedOut: (bot: Bot, sessionId: string, since: number) => Promise<boolean>
  /** Another turn has begun or waits: its end is looked at. */
  goesOn: (sessionId: string, turnId: string) => Promise<boolean>
  locale: () => 'en' | 'zh' | 'zh-Hant'
  send: (bot: Bot, sessionId: string, turnId: string, prompt: string) => Promise<void>
}

export type EndedOwnTurn = { bot: Bot; sessionId: string; turnId: string; lastWords: string }

function promptOf(mark: PelagoClaimsMark, locale: ReturnType<OwnWorkPorts['locale']>, told: readonly string[]): string {
  return [
    OWN_WORK_HEADER,
    // What the owner sees of this message, in the owner's language.
    fenceQuotedText(claimsMarkHostWords(mark, locale).join('\n')),
    'Pelago looked at the files you made for your owner. By your owner\u2019s own words and by what the files themselves show, this does not fit:',
    fenceQuotedText(told.map((fact) => `- ${fact}`).join('\n')),
    `Look at each. Put right in the file what is off; leave what is meant so. Your owner has read your last message already: say in one or two sentences only what is different from it now, or why something stays. If your owner need not know anything new, end your turn with only \`${BOT_QUIET_MARKER}\`. This is said once.`
  ].join('\n')
}

/** The owner named it when giving the order, so it holds what was true then. */
const isDraftOfOwner = (path: string, words: readonly string[]): boolean =>
  words.some((said) => changedNumbersIn(said).length === 0 && said.toLowerCase().includes(basename(path).toLowerCase()))

async function unfitInMatter(ports: OwnWorkPorts, { bot, sessionId, turnId, lastWords }: EndedOwnTurn): Promise<{ unfit: PelagoUnfitFile[]; told: string } | null> {
  const snapshot = await ports.readChat(sessionId, TURNS_READ)
  const turns = snapshot ? await readOwnTurns(snapshot, turnId, ports.homeOf(bot), await ports.changesIn(bot, sessionId), () => ports.recentFiles(bot).catch(() => [])) : []
  const turn = turns.at(-1)
  if (!turn || turn.checks.length > 0 || !turn.isForOwner) {
    return null
  }
  const changes = changedNumbersIn(turn.words.join('\n'))
  if (turn.files.length === 0 && changes.length === 0) {
    return null
  }
  const matter = matterOf(turns, changes.length > 0)
  if (matter.files.length === 0 || matter.words.length === 0) {
    return null
  }
  const facts = await inspectDeliverableFiles(matter.files)
  const unfit = filesThatDoNotFit(matter.words.map((body) => ({ title: '', body })), facts)
  if (changes.length > 0) {
    const texts = await Promise.all(matter.files.filter((path) => !isDraftOfOwner(path, matter.words)).map(textOfPiece))
    unfit.push(...staleNumbers(changes, texts.flatMap((text) => text ?? [])).map((stale) => ({ ...stale, what: 'number' as const })))
  }
  const pieces = piecesAskedFor(turn.words.join('\n'))
  if (pieces && facts.length < pieces.count && !onlyAsksOrAnnounces(lastWords) && !(await ports.hasHandedOut(bot, sessionId, turn.startedAt))) {
    unfit.push({ name: facts.map(({ name }) => name).join(', '), what: 'pieces', has: facts.length, wants: pieces.count, words: pieces.words })
  }
  return { unfit, told: turns.flatMap(({ checks }) => checks).join('\n') }
}

/** True when the employee was told. */
export async function checkOwnWork(ports: OwnWorkPorts, ended: EndedOwnTurn): Promise<boolean> {
  const { bot, sessionId, turnId } = ended
  if (bot.paused || (await ports.isLookedAfter(bot, sessionId))) {
    return false
  }
  const found = await unfitInMatter(ports, ended)
  // What was told once in this chat is known, whatever became of it.
  const isNew = (file: PelagoUnfitFile): boolean => !found!.told.includes(factOf(file))
  const mark = parseClaimsMark({ unfit: (found?.unfit ?? []).filter(isNew) })
  if (!mark || (await ports.goesOn(sessionId, turnId))) {
    return false
  }
  await ports.send(bot, sessionId, turnId, promptOf(mark, ports.locale(), claimsFacts(mark)))
  return true
}

const factOf = (file: PelagoUnfitFile): string => claimsFacts(parseClaimsMark({ unfit: [file] })!)[0] ?? ''
