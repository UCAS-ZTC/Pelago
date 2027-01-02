import { join } from 'node:path'
import { isPelagoDataDirName } from '../../../../shared/app-lifecycle/pelago-data-places'
import { pelagoHomeDirName, pelagoHomeFolder } from '../../../data-places/data-places-in-force'

// Parallel Orca instances must share one user-wide script path.
export function getSharedManagedScriptPath(scriptFileName: string): string {
  return join(pelagoHomeFolder(), 'agent-hooks', scriptFileName)
}

/** The data folder in `<home>/<data folder>/agent-hooks/<script>`, here or on a remote host. */
export function dataDirNameOfHookScript(scriptPath: string): string {
  const [dataDir, hooksDir] = scriptPath.split(/[\\/]+/).slice(-3)
  return hooksDir === 'agent-hooks' && dataDir && isPelagoDataDirName(dataDir)
    ? dataDir
    : pelagoHomeDirName()
}
