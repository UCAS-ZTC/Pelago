// For rehearsals only: makes a company with the two folders of an installed Pelago out of a copy of the
// test company, which keeps everything in one. Every stored path is led to the folder where the file
// lies afterwards, so the mover gets what it gets on a real computer.
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { copyUnchangedFiles } from './data-move-copy'
import { quietControl } from './data-move-control'
import { moveDatabases } from './data-move-databases'
import { realDataMoveDisk } from './data-move-disk'
import { DataMoveJournal } from './data-move-journal'
import { noKeys } from './data-move-keys'
import { listDataMove, type DataMoveList } from './data-move-list'
import { createFolderMap, type DataMovePathMap } from './data-move-path-map'
import type { DataMovePlan, DataMoveRole } from './data-move-plan'
import { assertTargetsAreFree } from './data-move-space'
import { moveTexts } from './data-move-texts'

/** What an installed Pelago keeps in the home folder; everything else lies in the app's folder. */
const HOME_PLACES_RE =
  /^(?:bots|bot-tool-credentials|google|host-settings|compaction-archives|claude-agent-teams-bin)(?:\/|$)|^agent-hooks\/[^/]+\.(?:cmd|sh|ps1|exe|js|mjs)$|^(?!ztc-local-webhook)[^/]+\.enc(?:\.bak)?$|^(?:keybindings|claude-theme-sync|linear-[^/]+|jira-[^/]+|pelago-(?:model-providers|a2a-[^/]+|im-bridge[^/]*|web-search-config|email-draft-inbox|cloud-tts))\.json$|^pelago-im-bridge\.sqlite(?:-wal|-shm)?$/

export const placeOfInstalledPelago = (path: string): DataMoveRole =>
  HOME_PLACES_RE.test(path) ? 'home' : 'data'

export type SplitCompany = {
  /** The one folder that is read. */
  from: string
  /** The folder as its records name it. */
  named: string
  toHome: string
  toData: string
}

export async function splitCompany(split: SplitCompany): Promise<void> {
  const folders = { home: split.toHome, data: split.toData }
  const paths: DataMovePathMap = createFolderMap(split.named, (rest) => {
    const below = rest.replace(/^[\\/]+/, '').replace(/[\\/]+/g, '/')
    return folders[placeOfInstalledPelago(below)]
  })
  const planFor = (role: DataMoveRole): DataMovePlan => ({
    direction: 'old',
    roots: [
      {
        name: 'home',
        roles: ['home', 'data'],
        from: split.from,
        stage: folders[role],
        to: folders[role]
      }
    ],
    named: { home: split.named, data: null }
  })
  await assertTargetsAreFree({
    ...planFor('home'),
    roots: (['home', 'data'] as const).flatMap((role) => planFor(role).roots)
  })
  for (const role of ['home', 'data'] as const) {
    const plan = planFor(role)
    const list = partOf(await listDataMove(plan), role)
    const journal = await DataMoveJournal.open(plan, { id: randomUUID(), since: '' })
    const deps = { plan, list, journal, disk: realDataMoveDisk, control: quietControl, paths }
    try {
      await copyUnchangedFiles(deps)
      await moveDatabases(deps)
      await moveTexts(deps, noKeys, new Map())
    } finally {
      await journal.close()
    }
    await rm(join(folders[role], 'data-move'), { recursive: true })
  }
}

function partOf(list: DataMoveList, role: DataMoveRole): DataMoveList {
  const files = new Set(
    list.entries.filter(
      (entry) => entry.kind !== 'folder' && placeOfInstalledPelago(entry.path) === role
    )
  )
  const needed = new Set(
    [...files].flatMap(({ path }) => {
      const parts = path.split('/')
      return parts.slice(1).map((_part, index) => parts.slice(0, index + 1).join('/'))
    })
  )
  return {
    ...list,
    entries: list.entries.filter((entry) =>
      entry.kind === 'folder'
        ? needed.has(entry.path) || placeOfInstalledPelago(entry.path) === role
        : files.has(entry)
    )
  }
}
