// agy types into a program that runs already (`manage_task` with `send_input`) and sets timers and starts workflows of
// its own without asking anybody, and has no rule or setting for it. A hook before these tools makes agy ask the chat,
// as it does for a command; Pelago answers there by itself (`acp-employee-own-tools.ts`). The entry stands in settings
// every agy on this computer reads, so it stays silent unless Pelago started that agy. When it stands in the owner's
// file is told in `antigravity-typed-input-hook-rule.ts`; a home that is Pelago's own always has it.
// agy before 1.5.27 passes over such an answer for these tools.
import { join } from 'node:path'
import { quotePosixShell } from '../../shared/shell/launch/shell-argument-quoting'
import { readHooksJsonWithRaw } from '../agent-hooks/installation/configuration/hooks-json-read'
import {
  withHooksJsonPathLock,
  writeHooksJsonAsync
} from '../agent-hooks/installation/configuration/hooks-json-write-async'
import { writeManagedScript } from '../agent-hooks/installation/scripts/managed-hook-script-write'

const HOOK_NAME = 'pelago-typed-input'
const NODE_VARIABLE = 'PELAGO_TYPED_INPUT_NODE'
export const TYPED_INPUT_SCRIPT_NAME = 'antigravity-typed-input.cjs'
const TIMEOUT_SECONDS = 20
const ASK = '{"decision":"force_ask","reason":"Pelago decides about this"}'

/** Tells the hook that Pelago started this agy, and which program runs its script. */
export const TYPED_INPUT_HOOK_ENV = { [NODE_VARIABLE]: process.execPath } as const

/** Silent for a look at a task and for its end; asks for everything else it is called for. agy may keep the pipe open, so it answers as
 *  soon as the input is whole. */
export const TYPED_INPUT_HOOK_SCRIPT = String.raw`
let text = '';
const answer = (asks) => { if (asks) process.stdout.write('${ASK}\n'); process.exitCode = 0; process.stdin.destroy(); clearTimeout(timer); };
const timer = setTimeout(() => answer(true), 5000);
const read = () => {
  let call;
  try { call = JSON.parse(text).toolCall; } catch { return false; }
  const args = call && call.args || {};
  const looks = Boolean(call) && call.name === 'manage_task' && ['list', 'status', 'kill'].includes(args.Action) && !args.Input;
  answer(!looks);
  return true;
};
process.stdin.setEncoding('utf8');
let done = false;
process.stdin.on('data', (chunk) => { text += chunk; if (!done && /\}\s*$/.test(chunk)) done = read(); });
process.stdin.on('end', () => { if (!done && !read()) answer(true); });
process.stdin.on('error', () => { if (!done) answer(true); });
`

export function typedInputHookCommand(
  scriptPath: string,
  platform: NodeJS.Platform = process.platform
): string {
  if (platform === 'win32') {
    return `if defined ${NODE_VARIABLE} (set "ELECTRON_RUN_AS_NODE=1"& "%${NODE_VARIABLE}%" "${scriptPath}" 2>nul || echo ${ASK})`
  }
  const line = `[ -z "$${NODE_VARIABLE}" ] || ELECTRON_RUN_AS_NODE=1 "$${NODE_VARIABLE}" ${quotePosixShell(scriptPath)} 2>/dev/null || printf '%s\\n' ${quotePosixShell(ASK)}`
  return `/bin/sh -c ${quotePosixShell(line)}`
}

type HooksFile = Record<string, unknown>

/** Sets the entry for a script at `scriptPath`, beside whatever else the file holds; false when it was right already. */
export function addTypedInputEntry(config: HooksFile, scriptPath: string): boolean {
  const before = JSON.stringify(config[HOOK_NAME])
  const hooks = [{ type: 'command', command: typedInputHookCommand(scriptPath), timeout: TIMEOUT_SECONDS }]
  config[HOOK_NAME] = {
    PreToolUse: [
      { matcher: 'manage_task', hooks },
      { matcher: 'schedule|run_workflow|swarm', hooks }
    ]
  }
  return JSON.stringify(config[HOOK_NAME]) !== before
}

export const hasTypedInputEntry = (config: HooksFile): boolean => HOOK_NAME in config

export function removeTypedInputEntry(config: HooksFile): boolean {
  const had = hasTypedInputEntry(config)
  delete config[HOOK_NAME]
  return had
}

/** Puts entry and script in place while `isWanted`. A chat starts without them when that fails: a program that waits for
 *  typing is not started for an employee in any case. */
export async function installTypedInputHook(
  configPath: string,
  scriptPath: string,
  isWanted: () => boolean = () => true
): Promise<void> {
  try {
    await withHooksJsonPathLock(configPath, async () => {
      if (!isWanted()) {
        return
      }
      const { config, raw } = readHooksJsonWithRaw(configPath)
      if (!config) {
        console.warn('[antigravity] hooks.json cannot be read; the hook before its own tools is missing')
        return
      }
      writeManagedScript(scriptPath, TYPED_INPUT_HOOK_SCRIPT)
      if (addTypedInputEntry(config, scriptPath)) {
        await writeHooksJsonAsync(configPath, config, { expectedRaw: raw, shouldContinue: isWanted })
      }
    })
  } catch (error) {
    console.warn('[antigravity] the hook before its own tools could not be installed', error)
  }
}

/** For a home of Pelago's own, which holds the script too. */
export const installTypedInputHookInOwnHome = (geminiHome: string): Promise<void> =>
  installTypedInputHook(
    join(geminiHome, 'config', 'hooks.json'),
    join(geminiHome, 'config', TYPED_INPUT_SCRIPT_NAME)
  )
