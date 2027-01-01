// When the hook before agy's own tools stands in the owner's `~/.gemini/config/hooks.json`: the switch for hooks is on,
// Antigravity is not turned off, and it is used, as an agent the owner enabled or as the engine of an employee. Pelago's
// status hooks need the enabled agent; without this entry an employee could type and set timers unseen.
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import {
  isAgentStatusHooksEnabled,
  isAgentStatusHooksEnabledForAgent
} from '../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import { isTuiAgentEnabled } from '../../shared/agent-launch/catalog/tui-agent-selection'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { getSharedManagedScriptPath } from '../agent-hooks/installation/scripts/managed-hook-script-path'
import { writeManagedScript } from '../agent-hooks/installation/scripts/managed-hook-script-write'
import {
  addTypedInputEntry,
  installTypedInputHook,
  removeTypedInputEntry,
  TYPED_INPUT_HOOK_SCRIPT,
  TYPED_INPUT_SCRIPT_NAME
} from './antigravity-typed-input-hook'

const AGENT = 'antigravity'

export type TypedInputHookStore = {
  getSettings: () => GlobalSettings
  getBots: () => readonly Bot[]
  /** After an employee was added, changed or removed. */
  onBotsChanged: (listener: () => void) => () => void
}

/** Nobody wants it where no company runs, such as in the uninstaller. */
const NOT_WANTED = (): boolean => false
let isWanted = NOT_WANTED
let writing: Promise<void> = Promise.resolve()

const scriptPath = (): string => getSharedManagedScriptPath(TYPED_INPUT_SCRIPT_NAME)

/** Done when the entry for every employee known so far is in place; a chat waits for it before agy reads the file. */
export const typedInputHookWritten = (): Promise<void> => writing

/** Keeps to the rule from now on. The entry stays when the last such employee leaves. */
export function followTypedInputHookRule(store: TypedInputHookStore): () => void {
  const wanted = (): boolean => {
    const settings = store.getSettings()
    return (
      isAgentStatusHooksEnabled(settings) &&
      isTuiAgentEnabled(AGENT, settings.disabledTuiAgents) &&
      (isAgentStatusHooksEnabledForAgent(settings, AGENT) || store.getBots().some(({ agent }) => agent === AGENT))
    )
  }
  let wasWanted = false
  const check = (): void => {
    const now = wanted()
    if (now && !wasWanted) {
      const configPath = join(homedir(), '.gemini', 'config', 'hooks.json')
      writing = writing.then(() => installTypedInputHook(configPath, scriptPath(), wanted))
    }
    wasWanted = now
  }
  isWanted = wanted
  check()
  const stop = store.onBotsChanged(check)
  return () => {
    stop()
    isWanted = isWanted === wanted ? NOT_WANTED : isWanted
  }
}

/** For the moment in which Pelago's other hooks leave the file: with the switch off this one leaves too, but not only
 *  because Antigravity is no agent the owner enabled. True when `config` changed. */
export function settleTypedInputEntry(config: Record<string, unknown>): boolean {
  return isWanted() ? addTypedInputEntry(config, scriptPath()) : removeTypedInputEntry(config)
}

export async function settleTypedInputScript(): Promise<void> {
  if (isWanted()) {
    writeManagedScript(scriptPath(), TYPED_INPUT_HOOK_SCRIPT)
  } else {
    await rm(scriptPath(), { force: true })
  }
}
