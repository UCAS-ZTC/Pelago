// The skills the owner installed for themselves, left out of an employee's chats. agy has no switch for a launch, but it
// reads `skills.json` and `plugins.json` in the `.agents` folder it works in before every turn, and what their `exclude`
// names is hidden wherever it lies (https://antigravity.google/docs/customization-discovery). So the names go into the
// employee's own folder; the owner's folders and their own chats are not touched. Measured with agy 1.5.5 to 1.6.7.
//
// What agy does not offer: skills in `~/.gemini/skills` and `~/.gemini/antigravity-cli/skills` leave the chat's `/` menu,
// yet agy goes on naming them to its model. Its documentation says so too.
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { admittedSkill } from '../bots/bot-skill-projects'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { realFolderUnderRoot } from '../filesystem/real-folder-under-root'

const AGENTS = '.agents'
/** Beside its skills a plugin may bring tools and hooks, which an employee keeps; such a plugin stays as it is. */
const SKILLS_ONLY = /^(?:skills|plugin\.json|\.(?:antigravity|gemini|claude|codex)-plugin|\.git.*|assets|docs|readme.*|licen[cs]e.*|changelog.*|notice.*)$/i

type Fields = Record<string, unknown>
const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Null when there is no such file. Anything that is not a JSON object is refused, so nobody's file is overwritten. */
async function readManifest(file: string): Promise<Fields | null> {
  const text = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      return null
    }
    throw error
  })
  if (text === null) {
    return null
  }
  const parsed: unknown = JSON.parse(text.replace(/^\uFEFF/, ''))
  if (!isFields(parsed)) {
    throw new Error(`${file} is no JSON object`)
  }
  return parsed
}

const entriesOf = (folder: string): Promise<string[]> => readdir(folder).catch(() => [])

/** The skills a personal `skills.json` adds from other places. */
async function namesFromManifest(file: string, userHome: string, seen: Set<string>): Promise<string[]> {
  const manifest = seen.has(file) ? null : await readManifest(file).catch(() => null)
  seen.add(file)
  const pathsIn = (list: unknown): string[] =>
    (Array.isArray(list) ? list : []).flatMap((entry) =>
      isFields(entry) && typeof entry.path === 'string'
        ? [resolve(dirname(file), entry.path.replace(/^~(?=$|[\\/])/, () => userHome))]
        : []
    )
  const added = await Promise.all([
    ...pathsIn(manifest?.entries).map(async (path) => {
      const names = await entriesOf(path)
      return names.includes('SKILL.md') ? [basename(path)] : names
    }),
    ...pathsIn(manifest?.inherits).map((path) => namesFromManifest(path, userHome, seen))
  ])
  return added.flat()
}

async function personalSkillNames(userHome: string): Promise<string[]> {
  const gemini = join(userHome, '.gemini')
  const names = await Promise.all([
    entriesOf(join(userHome, AGENTS, 'skills')),
    entriesOf(join(gemini, 'config', 'skills')),
    entriesOf(join(gemini, 'skills')),
    entriesOf(join(gemini, 'antigravity-cli', 'skills')),
    namesFromManifest(join(gemini, 'config', 'skills.json'), userHome, new Set())
  ])
  return names.flat()
}

async function personalSkillPlugins(userHome: string): Promise<string[]> {
  const plugins = join(userHome, '.gemini', 'config', 'plugins')
  const names = await Promise.all(
    (await entriesOf(plugins)).map(async (name) => {
      const inside = await entriesOf(join(plugins, name))
      return inside.includes('skills') && inside.every((entry) => SKILLS_ONLY.test(entry))
        ? [name]
        : []
    })
  )
  return names.flat()
}

/** Writes the names into the manifest's `exclude`; the rest of the file stays. agy would hide a skill of the employee
 *  that has the same folder name as well, so those names are never in it. */
async function exclude(file: string, personal: readonly string[], own: readonly string[]): Promise<void> {
  const manifest = await readManifest(file)
  const before = Array.isArray(manifest?.exclude) ? manifest.exclude : []
  const kept = new Set(own.map((name) => name.toLowerCase()))
  const next = [...new Set([...before, ...[...personal].sort()])].filter(
    (name) => typeof name !== 'string' || !kept.has(name.toLowerCase())
  )
  if (JSON.stringify(next) === JSON.stringify(before)) {
    return
  }
  // Renamed into place: agy may read it at any moment.
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify({ ...manifest, exclude: next }, null, 2)}\n`, { flag: 'wx' })
    await rename(temporary, file)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
}

/** Call it before a chat of the employee starts, once the links to the skills meant for them are in `employeeHome`. */
export async function hidePersonalSkillsFromEmployee(employeeHome: string, userHome: string): Promise<void> {
  const home = await realpath(employeeHome)
  // An employee that works in the owner's home folder itself would hide the skills from the owner too.
  if (home === (await realpath(userHome).catch(() => null))) {
    return
  }
  const [skills, plugins, folder] = await Promise.all([
    personalSkillNames(userHome),
    personalSkillPlugins(userHome),
    realFolderUnderRoot(home, home, [AGENTS])
  ])
  if (folder === 'other' || (folder === 'missing' && skills.length + plugins.length === 0)) {
    return
  }
  const agents = join(home, AGENTS)
  await mkdir(agents, { recursive: true })
  await exclude(join(agents, 'skills.json'), skills, await entriesOf(join(agents, 'skills')))
  await exclude(join(agents, 'plugins.json'), plugins, await entriesOf(join(agents, 'plugins')))
}

/** agy loads no skill whose real folder lies outside the one it works in, and the company's do: they are links in the
 *  employee's folder. So they are named to the employee, with the file to read. Null when there are none. */
export async function companySkillsForEmployee(employeeHome: string): Promise<string | null> {
  const home = await realpath(employeeHome)
  const linked = join(home, AGENTS, 'skills')
  const skills = await Promise.all(
    (await entriesOf(linked)).map((name) => admittedSkill(join(linked, name, 'SKILL.md')))
  )
  const lines = skills.flatMap((skill) =>
    skill && !isDescendantOrEqual(skill.folder, home)
      ? [`- ${skill.name}: ${skill.description} (${skill.skillFile})`]
      : []
  )
  return lines.length > 0
    ? [
        '## Skills of the company',
        '',
        'They are not in your own list of skills. When one fits your task, read its file first:',
        ...lines.sort()
      ].join('\n')
    : null
}
