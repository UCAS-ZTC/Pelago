// After a move old paths stay in chats, records and habits. Each way in leads them to the present place first
// and judges that place; the old copy is neither read nor changed.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  extractRawPathCandidates,
  resolveOwnerNamedPlace
} from '../bots/owner-named-places/owner-named-path-extract'
import { decodeFileAuditSnapshots } from '../bots/pelago-org/pelago-employee-file-undo-types'
import {
  createEngineBench,
  type EngineBench
} from '../employee-actions/employee-engines.test-fixture'
import { resolveLocalFileRequestPath } from '../ipc/filesystem/access/local-file-access-resolution'
import { resolveOwnedPathTarget } from '../ipc/shell/shell-owned-path-target'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import { installPelagoDataPlacesForTests } from './data-places-in-force'
import { movedPlaceWords, toolArgumentsAtCurrentPlaces } from './old-paths-in-orders'

const moved = (homeDir: string) =>
  installPelagoDataPlacesForTests({ pair: 'new', homeDir, appDataDir: null, reason: 'mark' })

let root = ''
const put = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  return path
}
const inOld = (...parts: string[]) => join(root, '.orca', 'bots', 'a', ...parts)
const inNew = (...parts: string[]) => join(root, '.pelago', 'bots', 'a', ...parts)

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'pelago-old-paths-')))
  put(inOld('notes.md'), 'old text')
  put(inNew('notes.md'), 'new text')
})
afterEach(() => {
  installPelagoDataPlacesForTests(null)
  rmSync(root, { recursive: true, force: true })
})

const direct = async (name: string, args: Record<string, unknown>) => {
  const ctx = {
    sessionId: 'direct-1',
    turnId: 'turn-1',
    agent: 'pelago-direct' as const,
    turnScope: { kind: 'thread' },
    launchDirectory: inNew(),
    permissionMode: 'accept-edits' as const,
    interactionMode: 'default' as const,
    readOnlyMode: null,
    alwaysAllowed: new Set<string>(),
    secrets: [],
    isBotHomeSession: true,
    actsForOwner: true,
    sink: { appendItem: vi.fn(), appendTombstone: vi.fn(), publish: vi.fn() },
    signal: new AbortController().signal
  }
  const outcome = await dispatchDirectToolCall(
    { callId: 'c1', name, argsJson: JSON.stringify(args) },
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a file tool needs no more of the turn.
    ctx as never
  )
  return JSON.stringify(outcome)
}

describe('file tools of Pelago Direct', () => {
  it('read and write the present file when the old path is given', async () => {
    moved(root)
    expect(await direct('read_file', { path: inOld('notes.md') })).toContain('new text')
    await direct('write_file', { path: inOld('result.md'), content: `see ${inOld('notes.md')}` })
    expect(readFileSync(inNew('result.md'), 'utf8')).toBe(`see ${inOld('notes.md')}`)
    expect(existsSync(inOld('result.md'))).toBe(false)
  })

  it('judge the present place: what is closed there stays closed', async () => {
    moved(root)
    put(join(root, '.pelago', 'pelago-credential-vault.enc'), 'sealed-vault')
    put(join(root, '.pelago', 'bots', 'b', 'notes.md'), 'of a colleague')
    for (const path of [
      join(root, '.orca', 'pelago-credential-vault.enc'),
      join(root, '.orca', 'bots', 'b', 'notes.md')
    ]) {
      const text = await direct('read_file', { path })
      expect(text).not.toMatch(/sealed-vault|of a colleague/)
      expect(text).toContain('"isError":true')
    }
  })

  it('a command comes back with the new place named, and does not run', async () => {
    moved(root)
    const text = await direct('run_shell', { command: `echo x > ${inOld('made.txt')}` })
    expect(text).toContain(`is now \`${join(root, '.pelago')}\``)
    expect(text).toContain('was not run')
    expect(existsSync(inOld('made.txt'))).toBe(false)
    expect(existsSync(inNew('made.txt'))).toBe(false)
  })
})

it('only paths are changed in the arguments, and nothing before a move', () => {
  const args = {
    path: inOld('a.docx'),
    content: inOld('a.docx'),
    shared_files: [inOld('b.md'), 'c.md'],
    upload_files: [{ path: inOld('d.md'), filename: 'd.md' }],
    draft: { run: { cwd: inOld() } }
  }
  expect(toolArgumentsAtCurrentPlaces('x', args)).toBe(args)
  expect(movedPlaceWords(`cat ${inOld('a')}`)).toBeNull()
  moved(root)
  expect(toolArgumentsAtCurrentPlaces('x', args)).toEqual({
    path: inNew('a.docx'),
    content: inOld('a.docx'),
    shared_files: [inNew('b.md'), 'c.md'],
    upload_files: [{ path: inNew('d.md'), filename: 'd.md' }],
    draft: { run: { cwd: inNew() } }
  })
  const onServer = { folder: '~/.orca', command: 'ls ~/.orca', path: '~/.orca/x' }
  expect(toolArgumentsAtCurrentPlaces('server_run', onServer)).toBe(onServer)
})

describe('Antigravity and Codex act by themselves, so they get the new path back', () => {
  let bench: EngineBench
  beforeEach(async () => {
    bench = await createEngineBench('.pelago')
    moved(bench.root)
  })
  afterEach(() => bench.dispose())
  const oldOf = (path: string) => path.replace('.pelago', '.orca')

  it.each(['~/.orca/bots/bot-1/notes.md', 'full path'])('for a command with %s', async (form) => {
    const path = form === 'full path' ? oldOf(join(bench.home, 'notes.md')) : form
    const command = `cat "${path}"`
    const asked = [
      await bench.askAcp({ kind: 'execute', title: command, rawInput: { CommandLine: command } }),
      await bench.askCodex(
        { type: 'commandExecution', status: 'inProgress' },
        { method: 'item/commandExecution/requestApproval', params: { command, cwd: bench.home } }
      )
    ]
    expect(asked).toEqual(['refused', 'refused'])
    expect(bench.sheets).toEqual([])
    const folder = form === 'full path' ? join(bench.root, '.pelago') : '~/.pelago'
    expect(bench.told.join('\n')).toContain(`is now \`${folder}\``)
  })

  it('for a file, while the same file at its present place opens', async () => {
    const present = join(bench.home, 'draft.md')
    const edit = (path: string) =>
      bench.askAcp({
        kind: 'edit',
        title: 'x',
        content: [{ type: 'diff', path, oldText: 'text of draft.md', newText: 'x' }]
      })
    expect(await edit(oldOf(present))).toBe('refused')
    expect(bench.told.join('\n')).toContain(present)
    expect(await edit(present)).toBe('runs')
  })
})

describe('places and links', () => {
  it('a place the owner names is judged as the present one', async () => {
    moved(root)
    const [candidate] = extractRawPathCandidates(`Look at ${inOld('notes.md')}`)
    expect(candidate?.raw).toBe(inNew('notes.md'))
    expect(await resolveOwnerNamedPlace(candidate!, { homeDir: root, botsRoot: null })).toBeNull()
  })

  it('a link in an old chat opens the present file', async () => {
    const store = {
      getRepos: () => [],
      getProjectGroups: () => [],
      getFolderWorkspaces: () => [{ id: 'f', folderPath: inNew() }],
      getSettings: () => ({})
    }
    const open = (path: string) =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the roots of the store are read.
      resolveLocalFileRequestPath(path, { kind: 'user-file' }, store as never)
    expect(await open(inOld('notes.md'))).toBe(inOld('notes.md'))
    expect(await resolveOwnedPathTarget(inOld('notes.md'), 'local')).toMatchObject({
      path: inOld('notes.md')
    })
    moved(root)
    expect(await open(inOld('notes.md'))).toBe(inNew('notes.md'))
    expect(await resolveOwnedPathTarget(inOld('notes.md'), 'local')).toMatchObject({
      path: inNew('notes.md')
    })
  })

  it('an undo record leads to the present file and is not rewritten', () => {
    moved(root)
    const record = {
      action: 'exec.file_write',
      beforeJson: JSON.stringify({ kind: 'exec_file_before', path: inOld('notes.md') }),
      afterJson: JSON.stringify({ kind: 'exec_file_after', path: inOld('notes.md') })
    }
    const written = { ...record }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the decoder reads these three fields.
    const decoded = decodeFileAuditSnapshots(record as never)
    expect(decoded?.before.path).toBe(inNew('notes.md'))
    expect(decoded?.after.path).toBe(inNew('notes.md'))
    expect(record).toEqual(written)
  })
})
