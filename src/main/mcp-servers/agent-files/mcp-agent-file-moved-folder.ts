// After the move of the data folders: the entries in Grok's, Cursor's and Droid's files still name the
// old data folder, and their names and markers are made from its path. They come out once, by the record
// of what was written; the ordinary sync then writes the new ones.
import { dataMovePlanFor, journalRoot } from '../../data-move/data-move-plan'
import {
  pelagoDataPlaces,
  type PelagoDataPlacesDecision
} from '../../data-places/data-places-in-force'
import { syncMcpAgentFiles, type McpAgentFileSyncDeps } from './mcp-agent-file-sync'

/** The data folder before the move; null when this company never moved. */
export function dataFolderBeforeMove(
  places: PelagoDataPlacesDecision = pelagoDataPlaces()
): string | null {
  return places.pair === 'new' && places.reason === 'mark'
    ? journalRoot(dataMovePlanFor(places)).from
    : null
}

export async function takeOutEntriesOfOldFolder(
  deps: McpAgentFileSyncDeps,
  oldDataFolder: string
): Promise<void> {
  // The path as it stands in a JSON or TOML file, with doubled backslashes or with single ones.
  const spellings = [oldDataFolder, JSON.stringify(oldDataFolder).slice(1, -1)]
  const { files } = await deps.ledger.read()
  if (
    !Object.values(files).some(({ written }) => spellings.some((name) => written.includes(name)))
  ) {
    return
  }
  await syncMcpAgentFiles({
    ...deps,
    userDataPath: oldDataFolder,
    launcher: null,
    // No agent is wanted under the old folder, so every recorded entry goes.
    isAgentEnabled: () => false
  })
}
