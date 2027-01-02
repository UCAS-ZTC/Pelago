// A manager puts a trifle right in the file it was handed and accepts it. What is accepted is then the file as it stands,
// and its maker learns what was changed: in the nightly look back at its work, and when it gets that file in hand again.
import { basename } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import { fenceQuotedText, inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { parseDelegationDeliverables } from './pelago-delegation-deliverables'
import { parseDeliverableChecksLedger } from './pelago-deliverable-checks-ledger'
import {
  inspectDeliverableFiles,
  normalizeDeliverablePathKey,
  readCurrentFileSha256,
  type PelagoDeliverableFileFact
} from './pelago-deliverable-file-facts'
import type { PelagoOrgRemote } from './pelago-org-ops'
import { resolveAuthorFromAudits } from './pelago-shared-file-author-lookup'
import { delegationReferencesFile } from './pelago-shared-file-delegation-rules'

const TASKS_READ = 60
const MAX_TOLD = 3

/** The handed-in files that stand now as `botId` left them, and no longer as they were handed in. */
export async function filesPutRightBy(
  store: PelagoOrgRemote,
  record: PelagoDelegationRecord,
  botId: string
): Promise<PelagoDeliverableFileFact[]> {
  if (record.assigneeBotId === botId) {
    return []
  }
  const own = new Set(parseDelegationDeliverables(record.resultJson).deliverablePaths.map(normalizeDeliverablePathKey))
  const handedIn = (parseDeliverableChecksLedger(record.resultJson)?.fileFacts ?? []).filter(
    ({ path, readable, sha256 }) => readable && sha256 !== undefined && own.has(normalizeDeliverablePathKey(path))
  )
  const changed: string[] = []
  for (const { path, sha256 } of handedIn) {
    const now = await readCurrentFileSha256(path)
    if (!now.ok || now.sha256 === sha256) {
      continue
    }
    const audits = await store.listFileAudits(2_000, basename(path)).catch(() => [])
    const { author, modifiedOutOfBand } = resolveAuthorFromAudits(null, audits, path, now.sha256)
    if (author?.botId === botId && !modifiedOutOfBand) {
      changed.push(path)
    }
  }
  return changed.length > 0 ? inspectDeliverableFiles(changed) : []
}

/** For work that comes back although its manager changed something in it. */
export const changedByManagerLines = (files: readonly PelagoDeliverableFileFact[], manager: string): string[] =>
  files.length > 0
    ? [`${inlineUntrusted(manager)} changed ${files.map(({ name }) => inlineUntrusted(name)).join(', ')} since you handed it in: read it as it stands now before you go on.`]
    : []

/** What managers put right in files this task is about, for whoever made them and now gets them in hand again. */
export async function putRightLines(
  store: PelagoOrgRemote,
  task: PelagoDelegationRecord,
  bots: readonly Pick<Bot, 'id' | 'name'>[]
): Promise<string[]> {
  const before = await Promise.resolve(store.listDelegations({ botId: task.assigneeBotId, limit: TASKS_READ })).catch(() => [])
  const told = before
    .filter(({ assigneeBotId, delegationId, status }) => assigneeBotId === task.assigneeBotId && delegationId !== task.delegationId && status === 'accepted')
    .flatMap(({ delegationId, title, resultJson }) =>
      (parseDeliverableChecksLedger(resultJson)?.acceptances ?? []).flatMap(({ delegationId: of, actorBotId, actorName, putRight = [], note }) =>
        putRight
          .filter((path) => of === delegationId && delegationReferencesFile(task, path))
          .map((path) => {
            const who = bots.find(({ id }) => id === actorBotId)?.name ?? actorName
            return `${basename(path)} (your work on "${inlineUntrusted(title, 120)}"), put right by ${inlineUntrusted(who)}${note ? `: ${inlineUntrusted(note, 400)}` : ''}`
          })
      )
    )
  return told.length > 0
    ? [
        'Changed since you handed it in, so read it as it stands now:',
        fenceQuotedText([...new Set(told)].slice(0, MAX_TOLD).map((line) => `- ${line}`).join('\n'))
      ]
    : []
}
