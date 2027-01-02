// Whether Codex really holds a chat's commands in a sandbox, and what follows for a command it did not ask about.
// On Windows its sandbox is off unless somebody set it up; "read-only" is then only a word, and Codex asks before each
// command instead. What is not certain counts as no sandbox.
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { AgentChatPermissionChoice } from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { EmployeeActionResult } from '../../../employee-actions/employee-action'
import { readRecord } from '../../app-server/codex-item-field-readers'
import { getSystemCodexHomePath } from '../../configuration/homes/codex-home-paths'
import { codexEmployeeThreadOf } from '../threads/codex-employee-thread'
import type { CodexSession } from '../session-lifecycle/codex-structured-session-state'

const READINESS_TIMEOUT_MS = 5_000
/** A command may have begun this much before Codex announced it. */
const ANNOUNCED_LATE_MS = 1_000

export class CodexCommandSandboxes {
  /** True only once Codex has said so. */
  private readonly known = new WeakMap<CodexSession, boolean>()

  constructor(private readonly platform: NodeJS.Platform = process.platform) {}

  /** Asks Codex once. Nothing waits for the answer. */
  learn(session: CodexSession): void {
    if (!this.known.has(session)) {
      this.known.set(session, false)
      void hasCommandSandbox(session.connection, this.platform).then((has) =>
        this.known.set(session, has)
      )
    }
  }

  /** For a command that ended, in case nobody was asked. In a sandbox it could only read. Without one Codex announces
   *  it only after its start, so nothing could be saved before it. */
  ofUnasked(
    session: CodexSession,
    permission: AgentChatPermissionChoice,
    item: Record<string, unknown>,
    announcedAt: unknown
  ): Pick<EmployeeActionResult, 'isReadOnlyUnlessAsked' | 'unaskedSince'> {
    if (item.type !== 'commandExecution' || (permission !== 'ask' && permission !== 'accept-edits')) {
      return {}
    }
    if (
      this.known.get(session) === true &&
      (codexEmployeeThreadOf(session.connection)?.ownerRules === 'set-aside' ||
        !rulesMayFreeCommands(session.codexHome, session.permissions?.cwd ?? ''))
    ) {
      return { isReadOnlyUnlessAsked: true }
    }
    const hasRun =
      item.status !== 'declined' && typeof item.exitCode === 'number' && item.exitCode >= 0
    if (!hasRun || typeof announcedAt !== 'number') {
      return {}
    }
    // It may have waited for a person in the chat before it ran.
    const ranFrom = typeof item.durationMs === 'number' ? Date.now() - item.durationMs : 0
    return { unaskedSince: Math.max(announcedAt, ranFrom) - ANNOUNCED_LATE_MS }
  }
}

async function hasCommandSandbox(
  connection: Pick<CodexSession['connection'], 'request'>,
  platform: NodeJS.Platform
): Promise<boolean> {
  // Elsewhere Codex starts such a command in the sandbox of the system, or not at all.
  if (platform !== 'win32') {
    return true
  }
  try {
    const reply = await connection.request('windowsSandbox/readiness', undefined, {
      timeoutMs: READINESS_TIMEOUT_MS
    })
    return readRecord(reply).status === 'ready'
  } catch {
    // An older Codex does not know the question.
    return false
  }
}

/** Codex runs what one of its own `.rules` files allows without asking, and outside its sandbox. */
function rulesMayFreeCommands(codexHome: string | null | undefined, cwd: string): boolean {
  const folders = [join(codexHome || getSystemCodexHomePath(), 'rules')]
  for (let folder = cwd; folder !== '' && folder !== dirname(folder); folder = dirname(folder)) {
    folders.push(join(folder, '.codex', 'rules'))
  }
  return folders.some((folder) => {
    try {
      return readdirSync(folder).some((name) => name.endsWith('.rules'))
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : undefined
      return code !== 'ENOENT' && code !== 'ENOTDIR'
    }
  })
}
