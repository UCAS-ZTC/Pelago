// The files a matter brought forth: what its reports name, and what its chat handed over itself.
import type { PelagoMatterFile } from '../../../shared/ztc-bots/pelago-matter-contract'
import type { PelagoVerifiedArtifactSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { filesOfRun } from '../../../shared/ztc-bots/pelago-workflow-run-result'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { parseDelegationDeliverables } from '../pelago-org/pelago-delegation-deliverables'
import { expandSessionLineageIds } from '../pelago-org/pelago-session-lineage-ids'
import { basenameOfPath } from '../../automations/unified-runs/unified-run-mappers-org-events'
import type { MatterRecords } from './matter-records'
import type { ReadSource } from './matter-root'

const MAX_FILES = 200
/** The store answers for no more at once. */
const ARTIFACTS_AT_ONCE = 50

export const nameOfPath = basenameOfPath

export function filesOfResult(resultJson: string | null | undefined): { paths: string[]; artifactIds: string[] } {
  const { deliverablePaths, artifactIds } = parseDelegationDeliverables(resultJson)
  return { paths: deliverablePaths, artifactIds }
}

async function artifactsById(
  runtime: OrcaRuntimeService,
  ids: readonly string[]
): Promise<PelagoVerifiedArtifactSummary[]> {
  const found: PelagoVerifiedArtifactSummary[] = []
  for (let at = 0; at < ids.length; at += ARTIFACTS_AT_ONCE) {
    found.push(...(await runtime.pelagoArtifacts.getManySummaries(ids.slice(at, at + ARTIFACTS_AT_ONCE))))
  }
  return found
}

export async function readMatterFiles(
  runtime: OrcaRuntimeService,
  { tasks, workflows, root }: MatterRecords,
  nameOf: (botId: string | null | undefined) => string | null,
  read: ReadSource
): Promise<{
  files: PelagoMatterFile[]
  /** Made in the chat of the order itself, with no task that reports them. */
  ofChat: { name: string; who: string | null; at: number }[]
}> {
  const files: PelagoMatterFile[] = []
  const makers = new Map<string, string | null>()
  for (const { task } of tasks) {
    const { paths, artifactIds } = filesOfResult(task.resultJson)
    const who = nameOf(task.assigneeBotId)
    files.push(...paths.map((path) => ({ name: nameOfPath(path), path, artifactId: null, who })))
    artifactIds.forEach((id) => makers.set(id, who))
  }
  for (const { run, steps } of workflows) {
    files.push(...filesOfRun(steps).map((path) => ({ name: nameOfPath(path), path, artifactId: null, who: null })))
    run.artifactIds.forEach((id) => makers.has(id) || makers.set(id, null))
  }
  if (root.kind === 'schedule') {
    const who = nameOf(root.automation?.bot?.botId)
    files.push(
      ...(root.run.deliverables ?? []).map(({ name, path }) => ({ name: name || nameOfPath(path), path, artifactId: null, who }))
    )
  }
  const order = root.kind === 'chat' ? root.order : null
  const inChat = order
    ? await read(
        'files',
        () =>
          runtime.pelagoOrg.taskReads.filesOfChats(
            expandSessionLineageIds(order.sessionId).flatMap((sessionId) =>
              order.spans.map((span) => ({ sessionId, ...span }))
            )
          ),
        []
      )
    : []
  const results = makers.size > 0 ? await read('files', () => artifactsById(runtime, [...makers.keys()]), []) : []
  files.push(
    ...inChat.map(({ path, botId }) => ({ name: nameOfPath(path), path, artifactId: null, who: nameOf(botId) })),
    ...results.map((result) => ({
      name: result.title,
      path: null,
      artifactId: result.artifactId,
      verdict: result.verification.verdict,
      who: makers.get(result.artifactId) ?? nameOf(result.producerBotId)
    }))
  )
  const byPlace = new Map<string, PelagoMatterFile>()
  for (const file of files) {
    const place = file.path ? file.path.replace(/\\/g, '/').toLowerCase() : `id:${file.artifactId}`
    if (!byPlace.has(place)) {
      byPlace.set(place, file)
    }
  }
  return {
    files: [...byPlace.values()].slice(0, MAX_FILES),
    ofChat: inChat.map(({ path, botId, at }) => ({ name: nameOfPath(path), who: nameOf(botId), at }))
  }
}
