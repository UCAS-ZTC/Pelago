import { join } from 'node:path'
import { pelagoHomeFolder } from '../../../data-places/data-places-in-force'

// Parallel Orca instances must share one user-wide script path.
export function getSharedManagedScriptPath(scriptFileName: string): string {
  return join(pelagoHomeFolder(), 'agent-hooks', scriptFileName)
}
