// Everything that is needed to compare one result with the record, gathered for a handed-out task, a scheduled run and a
// workflow step alike; and the one chance the employee gets to put it right.
import { join } from 'node:path'
import { fenceQuotedText } from '../../../shared/quoted-text-fence'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { claimsFacts, parseClaimsMark, type PelagoClaimsMark } from '../../../shared/ztc-bots/pelago-claims-mark'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { ZTC_SHARED_FOLDER_NAME } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { botHomeFolder, botsRootFolder } from '../bot-home'
import { PELAGO_DEPARTMENTS_FOLDER } from '../pelago-org/pelago-department-memory'
import { resolveSharedDeliverableZonesForBot } from '../pelago-shared-deliverables'
import { checkClaims, readWorkRecord, type WorkRecordRequest } from './claims-check'
import type { WorkRecord } from './claims-record'
import { toolsNotThere, type ToolsAskedFor, type ToolsNotThere } from './claims-tools-not-there'

export type ClaimsPorts = {
  readWorkRecord: (request: WorkRecordRequest) => Promise<WorkRecord | null>
  toolsNotThere?: (input: ToolsAskedFor) => Promise<ToolsNotThere>
}

export const CLAIMS_PORTS: ClaimsPorts = { readWorkRecord, toolsNotThere }

export type ClaimsFound = {
  /** What the employee is asked about; null when it can do nothing about it. */
  asked: PelagoClaimsMark | null
  /** What goes on with the result. */
  mark: PelagoClaimsMark
}

export type WorkToCompare = {
  bot: Bot
  /** The program that did it, when it was not the employee's own. */
  agent?: BotAgent
  /** All employees. */
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  botsRoot?: string | null
  report: string
  order: string
  sessionIds: readonly string[]
  /** When the work began. */
  since: number
  /** For a chat that held other work before: only what came since counts. */
  isSharedChat?: boolean
  isHandingIn?: boolean
  /** More folders the work is in, such as a workflow's. */
  folders?: readonly string[]
  elsewhere?: boolean
}

/** Null when nothing speaks against the result, or when it could not be compared. */
export async function compareWithRecord(work: WorkToCompare, ports: ClaimsPorts = CLAIMS_PORTS): Promise<ClaimsFound | null> {
  const { bot, report, order, since } = work
  if (!report.trim()) {
    return null
  }
  try {
    const record = await ports.readWorkRecord({
      sessionIds: work.sessionIds,
      ...(work.isSharedChat ? { since } : {}),
      ...(work.isHandingIn ? { isHandingIn: true } : {})
    })
    if (!record) {
      return null
    }
    const root = work.botsRoot ?? botsRootFolder()
    const zones = await resolveSharedDeliverableZonesForBot({
      bot,
      actsForOwner: true,
      departments: work.departments,
      botsRoot: root,
      ensureDirs: false,
      ...(work.sessionIds[0] ? { sessionId: work.sessionIds[0] } : {})
    })
    const toolsNotUsed = (await ports.toolsNotThere?.({ bot, order, report, since, work: record })) ?? []
    const mark = await checkClaims({
      report,
      order,
      agent: work.agent ?? bot.agent,
      since,
      record,
      homes: [
        botHomeFolder(bot, root),
        ...zones.map(({ rootPath }) => rootPath),
        // Those of other departments too: a file that lies there is not missing.
        join(root, ZTC_SHARED_FOLDER_NAME),
        join(root, PELAGO_DEPARTMENTS_FOLDER),
        ...(work.folders ?? [])
      ],
      people: work.bots.flatMap(({ id, name }) => (id === bot.id ? [] : [name])),
      elsewhere: work.elsewhere,
      toolsNotUsed
    })
    // A tool that was not there is no fault of the employee. Asked about it, one took a right answer back that it had
    // found another way: only whoever reads the result hears of it.
    return mark && { asked: parseClaimsMark({ ...mark, toolsNotUsed: [] }), mark }
  } catch (error) {
    // A comparison that cannot be made says nothing against the work.
    console.warn('[pelago-claims] could not compare a result with the record', error)
    return null
  }
}

export const factLines = (asked: PelagoClaimsMark): string => claimsFacts(asked).map((fact) => `- ${fact}`).join('\n')

export const WHAT_NOW =
  'If the task asks for this work, do it now, or say plainly in your report what was not done. Make nothing the task does not ask for.'

const WHAT_NOW_WITH_FILES =
  'Pelago counts the same way for you and for whoever checks it, so nobody needs to count again. Look at the file: if the order means it so, put it right now. If the order means it otherwise, leave it as it is and say why in your report.'

/** What the employee can do about what was found. */
export const whatNow = ({ missing, untouched, work, unfit }: PelagoClaimsMark): string =>
  [missing.length + untouched.length > 0 || work ? WHAT_NOW : '', unfit ? WHAT_NOW_WITH_FILES : ''].filter(Boolean).join(' ')

/** `askAgain` answers null when the employee could not be asked or its turn did not end well; then the first answer stays. */
export async function answerOnceMore<Answer>(input: {
  first: Answer
  compare: (answer: Answer) => Promise<ClaimsFound | null>
  askAgain: ((prompt: string) => Promise<Answer | null>) | null
}): Promise<{ answer: Answer; mark: PelagoClaimsMark | null }> {
  const { first, compare, askAgain } = input
  const found = await compare(first)
  if (!found) {
    return { answer: first, mark: null }
  }
  if (!found.asked) {
    return { answer: first, mark: found.mark }
  }
  const prompt = [
    '[Pelago: before your result goes on, Pelago compared it with its record of this work.]',
    fenceQuotedText(factLines(found.asked)),
    `${WHAT_NOW} Then write the whole result again as your answer. This is asked only once.`
  ].join('\n')
  const second = askAgain
    ? await askAgain(prompt).catch((error: unknown) => {
        console.warn('[pelago-claims] could not ask the employee to look again', error)
        return null
      })
    : null
  return second === null
    ? { answer: first, mark: found.mark }
    : { answer: second, mark: (await compare(second))?.mark ?? null }
}
