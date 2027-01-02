// Security rules and the data folder's two names. A rule that CLOSES something takes both names whichever
// pair is in force; a rule that OPENS something takes only the name in force, so that after a move the old
// copy is nobody's home any more, and before it a folder called like the new one is no home yet.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  PELAGO_HOME_DIR_NAMES,
  type PelagoDataPair
} from '../../shared/app-lifecycle/pelago-data-places'
import { scanConfinedDirectoryFiles } from '../bots/bot-group-file-scan-core'
import { isForbiddenOwnerNamedPath } from '../bots/owner-named-places/owner-named-path-policy'
import { explainForbiddenOwnerNamedPath } from '../bots/owner-named-places/owner-named-write-policy'
import { assertSafeRelativeSinkPath } from '../bots/pelago-pipelines/pelago-pipeline-file-sink-paths'
import { isDisallowedRegisteredProjectPath } from '../bots/pelago-registered-project-filter'
import { otherEmployeeFolderShellLookRefusal } from '../employee-actions/employee-other-bot-shell-look'
import { lookAtCompanyData } from '../employee-actions/employee-shell-looks'
import { isSafeGitRelativePathToken } from '../pelago-direct/pelago-direct-git-commit-command'
import { handBackWords } from '../pelago-direct/pelago-direct-hand-back-words'
import { showsKey } from '../pelago-direct/pelago-direct-owner-asked-command'
import {
  isCompanySharedFolder,
  isEmployeeHome,
  isOwnFreeWrite,
  isPlainReadableFile,
  isSecretBehindLink
} from '../pelago-direct/pelago-direct-plain-read'
import { resolveAllowedExternalReadPath } from '../pelago-direct/pelago-direct-readonly-allowlist'
import { READONLY_GIT_NEGATIVE_PATHSPECS } from '../pelago-direct/pelago-direct-readonly-git-rules'
import { execDirectGrep, execDirectListFiles } from '../pelago-direct/pelago-direct-search-tools'
import { assertNotProtectedBotToolsPath } from '../pelago-direct/pelago-direct-sensitive-read-grant'
import { isSensitiveWorkspaceSecretPath } from '../pelago-direct/pelago-direct-tool-registry'
import { isBlockedVaultFileExtOrName } from '../pelago-direct/pelago-direct-vault-file-guards'
import { captureWorkspaceFingerprint } from '../pelago-direct/pelago-direct-workspace-fingerprint'
import { hasProtectedWritableExternalPath } from '../pelago-direct/pelago-direct-writable-allowlist'
import { assertProtectedRemoteWorkspacePath } from '../pelago-direct/workspace-bridge/direct-workspace-bridge'
import { buildRemoteGrepScript } from '../pelago-direct/workspace-bridge/ssh-workspace-bridge-shell'
import { hashPluginTree } from '../plugins/artifacts/plugin-content-hash'
import { installPelagoDataPlacesForTests } from './data-places-in-force'

const PAIRS: readonly PelagoDataPair[] = ['old', 'new']
/** Every name in every state: [pair in force, folder name, whether this is the folder in force]. */
const STATES = PAIRS.flatMap((pair) =>
  PAIRS.map((named): [PelagoDataPair, string, boolean] => [
    pair,
    PELAGO_HOME_DIR_NAMES[named],
    named === pair
  ])
)
/** What a move leaves beside the folders. All of it holds keys. */
const ASIDE = ['.pelago.moving', '.pelago.failed-2027-01-02', '.orca.before-20270102']

let root = ''
const putIn = (folder: string, name: string, text = 'needle') => {
  const path = join(root, folder, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  return path
}
const inForce = (pair: PelagoDataPair) =>
  installPelagoDataPlacesForTests({ pair, homeDir: root, appDataDir: null, reason: 'mark' })

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'pelago-guards-')))
})
afterEach(() => {
  installPelagoDataPlacesForTests(null)
  rmSync(root, { recursive: true, force: true })
})

const names = [...Object.values(PELAGO_HOME_DIR_NAMES), ...ASIDE]
const CLOSING = PAIRS.flatMap((pair) => names.map((name): [PelagoDataPair, string] => [pair, name]))
const bare = { homeDir: '/home/mei', botsRoot: null, userDataDirs: [] }

describe.each(CLOSING)('closing rules, %s pair in force, folder %s', (pair, name) => {
  beforeEach(() => inForce(pair))

  it('a place the owner names cannot lie in it', () => {
    for (const path of [`/work/${name}`, `/work/${name}/bots/a/notes.md`, `C:/work/${name}/x.md`]) {
      expect(isForbiddenOwnerNamedPath(path, bare), path).toBe(true)
    }
    expect(explainForbiddenOwnerNamedPath(`/work/${name}/bots/a/x.md`, 'write', bare)).toContain(
      "another employee's private folder"
    )
    expect(explainForbiddenOwnerNamedPath(`/work/${name}/x.json`, 'read', bare)).toContain(
      'internal Pelago data'
    )
  })

  it('it cannot be registered as a project, nor a folder in it', () => {
    for (const path of [`/home/mei/${name}`, `/work/${name}/bots`, `/work/x/${name}`]) {
      expect(isDisallowedRegisteredProjectPath(path, bare), path).toBe(true)
    }
  })

  it('its files are secrets, in every spelling', () => {
    for (const path of [name, `a/${name}/x.txt`, `a\\${name.toUpperCase()}\\x`, `a/${name}./x`]) {
      expect(isSensitiveWorkspaceSecretPath(path), path).toBe(true)
    }
  })

  it('the file tools do not write into it', () => {
    for (const path of [`${name}/bot-tools.json`, `${name}/x`, `sub/${name}/x`]) {
      const full = join(root, path)
      expect(() => assertNotProtectedBotToolsPath(root, full, full), path).toThrow(/protected/)
      expect(() => assertProtectedRemoteWorkspacePath(path), path).toThrow(/protected/)
      expect(() => assertSafeRelativeSinkPath(path), path).toThrow()
      expect(hasProtectedWritableExternalPath(path), path).toBe(true)
      expect(isBlockedVaultFileExtOrName('x.txt', path), path).toBe(true)
      expect(
        isSafeGitRelativePathToken({ text: path, wasQuoted: false, firstQuoteOffset: -1 }),
        path
      ).toBe(false)
    }
  })

  it('searches, lists, scans and Git leave it out', async () => {
    putIn(`${name}/deep`, 'secret.txt')
    putIn(`sub/${name}`, 'secret.txt')
    putIn('sub', 'open.txt')
    const scope = { launchDirectory: root, forceLocal: true }
    for (const found of [
      (await execDirectListFiles({}, scope)).text,
      (await execDirectGrep({ pattern: 'needle' }, scope)).text
    ]) {
      expect(found).toContain('open.txt')
      expect(found).not.toContain('secret.txt')
    }
    execFileSync('git', ['init', '-q'], { cwd: root })
    const listed = execFileSync(
      'git',
      ['ls-files', '--others', '--', '.', ...READONLY_GIT_NEGATIVE_PATHSPECS],
      { cwd: root, encoding: 'utf8' }
    )
    expect(listed.trim()).toBe('sub/open.txt')
    expect(buildRemoteGrepScript('/work', { pattern: 'x' })).toContain(
      name.startsWith('.pelago.failed') || name.startsWith('.orca.before')
        ? `${name.slice(0, name.lastIndexOf('.'))}${name.startsWith('.orca') ? '.before-' : '.failed-'}*`
        : `!**/${name}/**`
    )
  })
})

describe.each(STATES)(
  'rules that leave the folder out, %s pair in force, folder %s',
  (pair, name) => {
    beforeEach(() => inForce(pair))

    it('file counts, group files and the checksum of a plugin under work', async () => {
      putIn(name, 'hidden.txt')
      putIn('sub', 'open.txt')
      const snapshot = await captureWorkspaceFingerprint(root)
      expect(
        [...(snapshot?.entries.keys() ?? [])].filter((path) => path.includes('hidden'))
      ).toEqual([])
      const scanned = await scanConfinedDirectoryFiles(root, {
        includeFullPath: false,
        zone: 'channel'
      })
      expect(JSON.stringify(scanned)).not.toContain('hidden.txt')
      const before = await hashPluginTree(root, { devFolder: true })
      putIn(name, 'types.d.ts', 'again')
      expect(await hashPluginTree(root, { devFolder: true })).toEqual(before)
    })
  }
)

describe.each(STATES)('opening rules, %s pair in force, folder %s', (pair, name, open) => {
  beforeEach(() => inForce(pair))
  const home = `/home/mei/${name}/bots/a`
  const scope = { launchDirectory: home, actsForOwner: true, isBotSession: true }

  it("is an employee's own home only under the name in force", () => {
    expect(isEmployeeHome(home)).toBe(open)
    expect(isOwnFreeWrite(`${home}/notes.md`, scope)).toBe(open)
    expect(isPlainReadableFile(`${home}/notes.md`, scope)).toBe(open)
    // The home itself never opens the folder around it.
    expect(isPlainReadableFile(`/home/mei/${name}/x.json`, scope)).toBe(false)
  })

  it('is a shared folder of the company only under the name in force', () => {
    for (const shared of [
      '_shared/deliverables',
      '_shared/skills/x',
      '_departments/d1/deliverables'
    ]) {
      expect(isCompanySharedFolder(`/home/mei/${name}/bots/${shared}`), shared).toBe(open)
    }
    expect(isSecretBehindLink(`/home/mei/${name}/bots/_shared/skills/x/SKILL.md`)).toBe(!open)
    expect(isSecretBehindLink(`/home/mei/${name}/bots/b/notes.md`)).toBe(true)
  })

  it('a linked folder of shared skills is read only under the name in force', async () => {
    putIn('real-skills/x', 'SKILL.md')
    const skills = join(root, name, 'bots', '_shared', 'skills')
    mkdirSync(dirname(skills), { recursive: true })
    symlinkSync(join(root, 'real-skills'), skills, 'junction')
    const read = await resolveAllowedExternalReadPath(join(skills, 'x', 'SKILL.md'), {
      readonlyAllowedDirs: [skills]
    }).catch(() => null)
    expect(read !== null).toBe(open)
  })

  it('a look at colleagues is refused at once only from a home in force', () => {
    const look = `ls /home/mei/${name}/bots/b`
    expect(otherEmployeeFolderShellLookRefusal(look, home, scope) !== null).toBe(open)
    expect(lookAtCompanyData(look, home, scope) !== null).toBe(open)
  })
})

describe.each(STATES)('words, %s pair in force, folder %s', (pair, name) => {
  beforeEach(() => inForce(pair))

  it('says whose folder it is and does not call it a password', () => {
    const own = `/home/mei/${PELAGO_HOME_DIR_NAMES[pair]}/bots/a`
    const command = `python -c "print(open('/home/mei/${name}/x/call_1.txt').read())"`
    const text = handBackWords(
      { action: 'exec.shell', command, boundary: 'unclear', argsPreview: command },
      { launchDirectory: own, actsForOwner: true }
    )
    expect(text).toContain('belongs to Pelago itself or to a colleague')
    expect(showsKey(`python /home/mei/${name}/bots/a/run.py`)).toBe(false)
    expect(showsKey(`python /home/mei/${name}/bots/a/server.pem`)).toBe(true)
  })
})
