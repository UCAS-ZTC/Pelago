// The skills the owner installed for themselves, which are not an employee's business: those in the owner's personal
// folders and those of the owner's Codex plugins. Codex has no switch for a whole folder, but each thread can turn off
// single skills by path (`skills.config`, as in the settings file). Codex itself says which ones it has found, so nothing
// here looks into the owner's folders. Other threads on the same server keep everything.
import { readdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { isRecord } from '../../../../shared/agent-status/child-work/agent-status-child-work-value-guards'
import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import type { StructuredAgentSessionLogger } from '../../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import type { CodexAppServerConnection } from '../../app-server/codex-app-server-connection-types'
import { codexSkillRoots } from './codex-structured-skill-roots'

/** Codex reads every skill file for it; a folder on a slow drive must not hold up the chat for long. */
const LIST_TIMEOUT_MS = 10_000
const SKILLS_CONFIG_KEY = 'skills.config'

type FoundSkill = { path: string; scope: unknown; enabled: unknown }

function foundSkills(answer: unknown, cwd: string): FoundSkill[] {
  const entries = isRecord(answer) && Array.isArray(answer.data) ? answer.data.filter(isRecord) : []
  const entry = entries.find((candidate) => candidate.cwd === cwd) ?? entries[0]
  return (Array.isArray(entry?.skills) ? entry.skills : [])
    .filter(isRecord)
    .flatMap(({ path, scope, enabled }) =>
      typeof path === 'string' && path !== '' ? [{ path, scope, enabled }] : []
    )
}

/** Codex names a skill by its real file, so one that is linked into these folders is known by that. */
async function skillFilesIn(folders: readonly string[]): Promise<Set<string>> {
  const files = await Promise.all(
    folders.map(async (folder) => {
      const names = await readdir(folder).catch(() => [])
      return Promise.all(
        names.map((name) => realpath(join(folder, name, 'SKILL.md')).catch(() => null))
      )
    })
  )
  return new Set(
    files
      .flat()
      .flatMap((file) => (file === null ? [] : [normalizeRuntimePathForComparison(file)]))
  )
}

/** The owner's personal skills in an answer to `skills/list`. What Pelago hands the employee (`roots`, and the links in
 *  its own folder) stays, also where the link leads to a personal folder: the owner put it there for the company. */
export async function personalCodexSkills(
  answer: unknown,
  cwd: string,
  roots: readonly string[]
): Promise<Set<string>> {
  const personal = foundSkills(answer, cwd).filter(({ scope }) => scope === 'user')
  if (personal.length === 0) {
    return new Set()
  }
  const given = await skillFilesIn([...roots, join(cwd, '.agents', 'skills')])
  return new Set(
    personal
      .map(({ path }) => path)
      .filter((path) => !given.has(normalizeRuntimePathForComparison(path)))
  )
}

type Launch = {
  cwd: string
  visuals?: { skill: { skillsRoot: string } } | null
  linkedSkillsRoot?: string
  isEmployee?: true
  threadConfig?: Record<string, unknown>
}

/** The folders of skills Pelago gives this launch beside those in the chat's own folder. */
export const codexLaunchSkillRoots = (launch: Launch): string[] =>
  codexSkillRoots({
    ...(launch.visuals ? { visualsSkillsRoot: launch.visuals.skill.skillsRoot } : {}),
    ...(launch.linkedSkillsRoot ? { linkedSkillsRoot: launch.linkedSkillsRoot } : {})
  })

/** An employee's thread opens without the owner's personal skills; any other launch stays as it is. Call it once the
 *  skill roots are set. Without an answer from Codex the chat still opens, and the log says what it got. */
export async function withoutPersonalCodexSkills<T extends Launch>(
  connection: Pick<CodexAppServerConnection, 'request'>,
  launch: T,
  log: { logger?: StructuredAgentSessionLogger; sessionId: string }
): Promise<T> {
  if (!launch.isEmployee) {
    return launch
  }
  try {
    const answer = await connection.request(
      'skills/list',
      // Without it Codex may repeat what it found before the owner added a skill.
      { cwds: [launch.cwd], forceReload: true },
      { timeoutMs: LIST_TIMEOUT_MS }
    )
    const personal = await personalCodexSkills(answer, launch.cwd, codexLaunchSkillRoots(launch))
    if (personal.size === 0) {
      return launch
    }
    // The list replaces one from the launch arguments, so what is off already is said again.
    const off = new Set([
      ...foundSkills(answer, launch.cwd).flatMap(({ path, enabled }) =>
        enabled === false ? [path] : []
      ),
      ...personal
    ])
    return {
      ...launch,
      threadConfig: {
        ...launch.threadConfig,
        [SKILLS_CONFIG_KEY]: [...off].map((path) => ({ path, enabled: false }))
      }
    }
  } catch (error) {
    log.logger?.warn("codex did not list its skills; the employee's chat sees the owner's personal ones", {
      scope: 'codex-personal-skills',
      sessionId: log.sessionId,
      error
    })
    return launch
  }
}
