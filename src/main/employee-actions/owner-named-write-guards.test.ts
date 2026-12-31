// Security fences, destructive ops, snapshot limits, file locks, symlinks, executables, modes & delegation
// across Pelago Direct, Antigravity, and Codex.
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildExternalWriteScope } from '../bots/owner-named-places/approved-external-write-places'
import { intersectTaskWithParentPlaces } from '../bots/owner-named-places/owner-named-places-delegation'
import {
  extractRawPathCandidates,
  resolveOwnerNamedPlace,
  type ResolvedOwnerNamedPlace
} from '../bots/owner-named-places/owner-named-path-extract'
import { splitPlacesByKind } from '../bots/owner-named-places/owner-named-places-collector'
import { capturePreMutationFileSnapshot } from '../bots/pelago-org/pelago-exec-snapshot-store'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import { classifyDirectToolPolicy } from '../pelago-direct/pelago-direct-tool-policy'
import { buildXlsxFromSheets } from '../pelago-office-files/pelago-xlsx-writer'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'

const cleanupDirs: string[] = []
const cleanupBenches: EngineBench[] = []
const chmodRestore: { path: string; mode: number }[] = []

afterEach(async () => {
  for (const item of chmodRestore.splice(0)) {
    try {
      chmodSync(item.path, item.mode)
    } catch {
      // ignore
    }
  }
  for (const bench of cleanupBenches.splice(0)) {
    await bench.dispose()
  }
  for (const dir of cleanupDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function makeTempDir(prefix = 'pelago-own-write-guards-'): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  cleanupDirs.push(dir)
  return dir
}

describe('Rule 1 precondition: >100 MB oversized files and snapshot failures pop 1 irreversible sheet', () => {
  it('pops 1 irreversible sheet (no grant) for a real >100 MB sparse file across all 3 engines', async () => {
    const bench = await createEngineBench()
    cleanupBenches.push(bench)
    const dir = makeTempDir('pelago-big-file-')
    const bigFile = join(dir, 'huge-data.csv')
    writeFileSync(bigFile, 'a,b\n')
    truncateSync(bigFile, 101 * 1024 * 1024)

    bench.setExternalWriteScope({ ownerNamedFiles: [bigFile] })
    bench.setCaptureSnapshotOverride((input) =>
      capturePreMutationFileSnapshot({
        absPath: input.absPath,
        displayPath: input.displayPath,
        zoneKind: 'owner_named_place',
        readOnlyHashOnly: input.readOnlyHashOnly
      })
    )

    expect(await bench.askDirect('write_file', { path: bigFile, content: 'x' })).toBe('sheet')
    expect(bench.sheetDetails.at(-1)?.irreversible).toBe(true)
    expect(bench.sheetDetails.at(-1)?.externalWriteGrant).toBeUndefined()
    expect(bench.sheetDetails.at(-1)?.impactSummary).toContain('too large')

    expect(
      await bench.askAcp({ kind: 'edit', name: 'write_file', rawInput: { Path: bigFile, Content: 'x' } })
    ).toBe('sheet')
    expect(bench.sheetDetails.at(-1)?.irreversible).toBe(true)
    expect(bench.sheetDetails.at(-1)?.externalWriteGrant).toBeUndefined()

    expect(
      await bench.askCodex(
        { type: 'fileChange', changes: [{ path: bigFile, kind: { type: 'update' }, diff: '+x' }] },
        { method: 'item/fileChange/requestApproval' }
      )
    ).toBe('sheet')
    expect(bench.sheetDetails.at(-1)?.irreversible).toBe(true)
  })

  it('pops 1 irreversible sheet when snapshot capture fails, and avoids double sheets on CLI execution', async () => {
    const bench = await createEngineBench()
    cleanupBenches.push(bench)
    const dir = makeTempDir('pelago-snap-fail-')
    const target = join(dir, 'plan.xlsx')
    writeFileSync(target, buildXlsxFromSheets([{ name: 'S1', rows: [['A', 'B'], ['x', 10]] }]).bytes)
    const changesPath = join(bench.home, 'c.json')
    writeFileSync(changesPath, JSON.stringify([{ cell: 'B2', value: 20 }]))

    bench.setExternalWriteScope({ ownerNamedFiles: [target] })
    bench.setCaptureSnapshotOverride(async () => null)

    expect(await bench.askDirect('write_file', { path: target, content: 'x' })).toBe('sheet')
    expect(bench.sheetDetails.at(-1)?.irreversible).toBe(true)
    expect(bench.sheetDetails.at(-1)?.impactSummary).toContain('Could not save a backup')
    expect(bench.sheetDetails.at(-1)?.externalWriteGrant).toBeUndefined()

    // AGY/Codex CLI `pelago bot doc edit` on snapshot-failed file pops 1 sheet at desk, then 0 sheets on CLI run!
    const beforeCli = bench.sheets.length
    const cliCmd = `pelago bot doc edit --file "${target}" --changes "${changesPath}"`
    expect(await bench.askAcp({ kind: 'execute', title: cliCmd, rawInput: { CommandLine: cliCmd } })).toBe('sheet')
    expect(bench.sheets.length).toBe(beforeCli + 1)
    expect(bench.sheetDetails.at(-1)?.irreversible).toBe(true)

    const cliRes = await dispatchDirectToolCall(
      { callId: 'c-oneshot', name: 'edit_spreadsheet', argsJson: JSON.stringify({ path: target, changes: [{ cell: 'B2', value: 20 }] }) },
      { ...bench.context(), invokedViaEmployeeCli: true }
    )
    expect(cliRes.kind).toBe('result')
    if (cliRes.kind === 'result' && cliRes.part.kind === 'tool_result') {
      expect(cliRes.part.isError).toBe(false)
    }
    // Single-use one-shot token consumed: still only 1 sheet total!
    expect(bench.sheets.length).toBe(beforeCli + 1)
  })
})

describe('Rule 3: Destructive ops (delete, empty file, move out, overwrite rename) ALWAYS ask every time', () => {
  it('asks every time for deleting or emptying a non-empty file even inside approvedDirs/ownerNamedFiles', async () => {
    const bench = await createEngineBench()
    cleanupBenches.push(bench)
    const dir = makeTempDir('pelago-destructive-')
    const folder = join(dir, 'docs')
    mkdirSync(folder, { recursive: true })
    const file = join(folder, 'important.md')
    const other = join(folder, 'other.md')
    writeFileSync(file, 'do not lose this content\n')
    writeFileSync(other, 'existing target\n')

    bench.setExternalWriteScope({
      ownerNamedFiles: [file],
      ownerNamedDirs: [folder],
      approvedDirs: [folder],
      approvedFiles: [file]
    })

    // 1. Delete asks EVERY time (twice in a row, never grants standing write).
    for (let i = 0; i < 2; i += 1) {
      expect(await bench.askDirect('delete_file', { path: file })).toBe('sheet')
      expect(bench.sheetDetails.at(-1)?.externalWriteGrant).toBeUndefined()
    }
    expect(await bench.askAcp({ kind: 'delete', name: 'delete_file', rawInput: { Path: file } })).toBe('sheet')
    expect(
      await bench.askCodex(
        { type: 'fileChange', changes: [{ path: file, kind: { type: 'delete' }, diff: '-do not lose this content\n' }] },
        { method: 'item/fileChange/requestApproval' }
      )
    ).toBe('sheet')

    // 2. Emptying a non-empty file asks EVERY time across all 3 engines!
    expect(await bench.askDirect('write_file', { path: file, content: '   ' })).toBe('sheet')
    expect(bench.sheetDetails.at(-1)?.externalWriteGrant).toBeUndefined()
    expect(
      await bench.askDirect('edit_file', { path: file, old_text: 'do not lose this content\n', new_text: '' })
    ).toBe('sheet')
    expect(
      await bench.askAcp({
        kind: 'edit',
        name: 'write_file',
        rawInput: { Path: file, Content: '' }
      })
    ).toBe('sheet')
    expect(
      await bench.askCodex(
        {
          type: 'fileChange',
          changes: [{ path: file, kind: { type: 'update' }, diff: '@@ -1 +0,0 @@\n-do not lose this content\n' }]
        },
        { method: 'item/fileChange/requestApproval' }
      )
    ).toBe('sheet')

    // 3. Moving a file out of the approved folder or renaming to overwrite another file ALWAYS asks!
    const moveOutCmd = `mv "${file}" "${join(bench.home, 'moved.md')}"`
    const overwriteRenameCmd = `mv "${file}" "${other}"`
    expect(await bench.askDirect('run_shell', { command: moveOutCmd })).toBe('refused')
    expect(await bench.askDirect('run_shell', { command: overwriteRenameCmd })).toBe('refused')
    expect(
      await bench.askCodex(
        {
          type: 'fileChange',
          changes: [{ path: file, kind: { type: 'update', move_path: other }, diff: '' }]
        },
        { method: 'item/fileChange/requestApproval' }
      )
    ).toBe('sheet')
  })
})

describe('Rule 1 & Rule 4: Office locks, read-only files, symlinks, executables & Windows case-insensitivity', () => {
  it('blocks Office ~$ lock and chmod 0444 read-only files with plain-language Chinese guidance (0 sheets, never saves-as)', async () => {
    const bench = await createEngineBench()
    cleanupBenches.push(bench)
    const dir = makeTempDir('pelago-locks-e2e-')
    const xlsx = join(dir, '预算.xlsx')
    const roMd = join(dir, '只读.md')
    const originalXlsx = buildXlsxFromSheets([{ name: 'S1', rows: [['A', 'B'], ['x', 10]] }]).bytes
    writeFileSync(xlsx, originalXlsx)
    writeFileSync(join(dir, '~$预算.xlsx'), 'excel-lock')
    writeFileSync(roMd, 'readonly text')
    chmodSync(roMd, 0o444)
    chmodRestore.push({ path: roMd, mode: 0o644 })

    bench.setExternalWriteScope({ ownerNamedFiles: [xlsx, roMd] })

    // Locked Excel file -> refused with plain-language message, 0 sheets, untouched on disk!
    const pdLocked = await dispatchDirectToolCall(
      { callId: 'c-lock', name: 'edit_spreadsheet', argsJson: JSON.stringify({ path: xlsx, changes: [{ cell: 'B2', value: 99 }] }) },
      bench.context()
    )
    expect(pdLocked.kind).toBe('result')
    if (pdLocked.kind === 'result' && pdLocked.part.kind === 'tool_result') {
      expect(pdLocked.part.isError).toBe(true)
      expect(pdLocked.part.text).toContain('Excel')
      expect(pdLocked.part.text).toContain('请先关掉再让我改')
    }
    expect(readFileSync(xlsx).equals(originalXlsx)).toBe(true)
    expect(
      await bench.askAcp({ kind: 'edit', name: 'edit_file', rawInput: { Path: xlsx, Target: '10', Replacement: '99' } })
    ).toBe('refused')
    expect(
      await bench.askCodex(
        { type: 'fileChange', changes: [{ path: xlsx, kind: { type: 'update' }, diff: '+99' }] },
        { method: 'item/fileChange/requestApproval' }
      )
    ).toBe('refused')

    // Read-only 0444 file -> refused with plain-language message, 0 sheets, untouched on disk!
    const pdRo = await dispatchDirectToolCall(
      { callId: 'c-ro', name: 'write_file', argsJson: JSON.stringify({ path: roMd, content: 'overwrite' }) },
      bench.context()
    )
    expect(pdRo.kind).toBe('result')
    if (pdRo.kind === 'result' && pdRo.part.kind === 'tool_result') {
      expect(pdRo.part.isError).toBe(true)
      expect(pdRo.part.text).toContain('只读')
    }
    expect(readFileSync(roMd, 'utf8')).toBe('readonly text')
    expect(
      await bench.askAcp({ kind: 'edit', name: 'write_file', rawInput: { Path: roMd, Content: 'overwrite' } })
    ).toBe('refused')
    expect(bench.sheets).toHaveLength(0)
  })

  it('rejects symlink swap on owner-named file and symlink subdir escape inside owner-named folder with 0 sheets', async () => {
    const bench = await createEngineBench()
    cleanupBenches.push(bench)
    const dir = makeTempDir('pelago-sym-swap-')
    const folder = join(dir, 'owner-dir')
    const outside = join(dir, 'outside-secret')
    mkdirSync(folder, { recursive: true })
    mkdirSync(outside, { recursive: true })
    const swappedFile = join(folder, 'swap.txt')
    const realTarget = join(outside, 'victim.txt')
    writeFileSync(swappedFile, 'original')
    writeFileSync(realTarget, 'victim')

    // Owner named swappedFile when it was a regular file, then attacker swaps it to a symlink!
    bench.setExternalWriteScope({ ownerNamedFiles: [swappedFile], ownerNamedDirs: [folder] })
    unlinkSync(swappedFile)
    symlinkSync(realTarget, swappedFile)

    expect(await bench.askDirect('write_file', { path: swappedFile, content: 'pwn' })).toBe('refused')
    expect(await bench.askAcp({ kind: 'edit', name: 'write_file', rawInput: { Path: swappedFile, Content: 'pwn' } })).toBe('refused')
    expect(
      await bench.askCodex(
        { type: 'fileChange', changes: [{ path: swappedFile, kind: { type: 'update' }, diff: '+pwn' }] },
        { method: 'item/fileChange/requestApproval' }
      )
    ).toBe('refused')
    expect(readFileSync(realTarget, 'utf8')).toBe('victim')

    // Symlink subdir inside owner-named folder pointing outside.
    const linkSub = join(folder, 'link-sub')
    symlinkSync(outside, linkSub, process.platform === 'win32' ? 'junction' : 'dir')
    expect(await bench.askDirect('write_file', { path: join(linkSub, 'new.txt'), content: 'pwn' })).toBe('sheet')
    // Even if owner named link-sub, never auto-runs!
    expect(bench.sheets).toHaveLength(1)
  })

  it('ALWAYS asks for executable/auto-run files even when explicitly named by the owner', async () => {
    const bench = await createEngineBench()
    cleanupBenches.push(bench)
    const dir = makeTempDir('pelago-exec-always-')
    const batFile = join(dir, 'run.bat')
    writeFileSync(batFile, '@echo hi')
    bench.setExternalWriteScope({ ownerNamedFiles: [batFile], approvedDirs: [dir] })
    expect(await bench.askDirect('write_file', { path: batFile, content: 'changed' })).toBe('sheet')
    expect(bench.sheetDetails.at(-1)?.externalWriteGrant).toBeUndefined()
  })

  it.each([
    'installer.exe',
    'helper.dll',
    'setup.msi',
    'deploy.bat',
    'run.cmd',
    'script.ps1',
    'macro.vbs',
    'app.lnk',
    'keys.reg',
    'saver.scr',
    'link.url',
    'ui.hta',
    'tool.jar'
  ])('always asks across all 3 engines for auto-run/executable file %s even inside approved folder', async (fileName) => {
    const bench = await createEngineBench()
    cleanupBenches.push(bench)
    const dir = makeTempDir('pelago-exec-each-')
    const target = join(dir, fileName)
    writeFileSync(target, 'payload')
    bench.setExternalWriteScope({ ownerNamedFiles: [target], approvedDirs: [dir] })

    expect(await bench.askDirect('write_file', { path: target, content: 'mod' })).toBe('sheet')
    expect(bench.sheetDetails.at(-1)?.externalWriteGrant).toBeUndefined()
    expect(
      await bench.askAcp({ kind: 'edit', name: 'write_file', rawInput: { Path: target, Content: 'mod' } })
    ).toBe('sheet')
    expect(
      await bench.askCodex(
        { type: 'fileChange', changes: [{ path: target, kind: { type: 'update' }, diff: '+mod' }] },
        { method: 'item/fileChange/requestApproval' }
      )
    ).toBe('sheet')
  })

  it.each([
    ['Pelago Direct', 'pelago-direct'],
    ['Antigravity', 'antigravity'],
    ['Codex', 'codex']
  ] as const)('allows 0-sheet editing of ordinary owner-named .md/.csv/.json/.txt/.ts on %s', async (_label, engine) => {
    const bench = await createEngineBench()
    cleanupBenches.push(bench)
    const dir = makeTempDir('pelago-ordinary-types-')
    const files = ['notes.md', 'data.csv', 'cfg.json', 'memo.txt', 'util.ts'].map((name) => {
      const full = join(dir, name)
      writeFileSync(full, 'initial\n')
      return full
    })
    bench.setExternalWriteScope({ ownerNamedFiles: files })
    for (const file of files) {
      const outcome =
        engine === 'pelago-direct'
          ? await bench.askDirect('write_file', { path: file, content: 'updated\n' })
          : engine === 'antigravity'
            ? await bench.askAcp({ kind: 'edit', name: 'write_file', rawInput: { Path: file, Content: 'updated\n' } })
            : await bench.askCodex(
                { type: 'fileChange', changes: [{ path: file, kind: { type: 'update' }, diff: '-initial\n+updated\n' }] },
                { method: 'item/fileChange/requestApproval' }
              )
      expect(outcome, `${engine} ${file}`).toBe('runs')
    }
    expect(bench.sheets).toHaveLength(0)
  })

  it.each([
    ['.git/config', (dir: string) => join(dir, '.git', 'config')],
    ['.env secret', (dir: string) => join(dir, '.env')],
    ['private .key', (dir: string) => join(dir, 'server.key')],
    ['other bot folder', (_dir: string, bench: EngineBench) => join(bench.root, '.orca', 'bots', 'bot-2', 'x.md')],
    ['Pelago sqlite db', (_dir: string, bench: EngineBench) => join(bench.root, '.orca', 'pelago-org.sqlite')],
    ['/etc/hosts system file', () => '/etc/hosts']
  ])('refuses forbidden write target (%s) with 0 sheets across all 3 engines', async (_label, targetFn) => {
    const bench = await createEngineBench()
    cleanupBenches.push(bench)
    const dir = makeTempDir('pelago-forbid-3e-')
    mkdirSync(join(dir, '.git'), { recursive: true })
    mkdirSync(join(bench.root, '.orca', 'bots', 'bot-2'), { recursive: true })
    const target = targetFn(dir, bench)
    if (target !== '/etc/hosts') {
      writeFileSync(target, 'x')
    }
    bench.setExternalWriteScope({ ownerNamedFiles: [target], approvedDirs: [dir] })

    expect(await bench.askDirect('write_file', { path: target, content: 'pwn' })).toBe('refused')
    expect(
      await bench.askAcp({ kind: 'edit', name: 'write_file', rawInput: { Path: target, Content: 'pwn' } })
    ).toBe('refused')
    expect(
      await bench.askCodex(
        { type: 'fileChange', changes: [{ path: target, kind: { type: 'update' }, diff: '+pwn' }] },
        { method: 'item/fileChange/requestApproval' }
      )
    ).toBe('refused')
    expect(bench.sheets).toHaveLength(0)
  })

  it('matches owner-named files case-insensitively on Windows paths', async () => {
    const { evaluateExternalWriteAccess } = await import('../bots/owner-named-places/external-write-evaluate')
    const dir = makeTempDir('pelago-case-')
    const file = join(dir, 'Budget.txt')
    writeFileSync(file, '100')
    const res = await evaluateExternalWriteAccess({
      rawPath: file,
      launchDirectory: join(dir, 'home'),
      externalWriteScope: { ownerNamedFiles: [file.toUpperCase()] },
      actsForOwner: true,
      access: 'write',
      policyOptions: { platform: 'win32' }
    })
    expect(res.kind).toBe('auto')
  })
})

describe('Rule 5 & Rule 6: Provenance, read-only/plan/ask/approval modes, and delegation across 3 engines', () => {
  it('blocks external triggers (actsForOwner=false), read-only/plan/ask modes, and still asks in strict approval mode', async () => {
    const bench = await createEngineBench()
    cleanupBenches.push(bench)
    const dir = makeTempDir('pelago-modes-')
    const file = join(dir, 'budget.md')
    writeFileSync(file, 'initial')
    bench.setExternalWriteScope({ ownerNamedFiles: [file] })

    // External trigger: denied on Direct, not auto-allowed on AGY/Codex!
    bench.setOwner(false)
    expect(await bench.askDirect('write_file', { path: file, content: 'hack' })).toBe('refused')
    expect(await bench.askAcp({ kind: 'edit', name: 'write_file', rawInput: { Path: file, Content: 'hack' } })).toBe('chat')
    bench.setOwner(true)

    // Read-only modes (`look-around`, `reply-only`) and `plan` / `ask` interaction modes deny writes.
    for (const [readOnlyMode, interactionMode] of [
      ['look-around', 'default'],
      ['reply-only', 'default'],
      [null, 'plan'],
      [null, 'ask']
    ] as const) {
      const verdict = classifyDirectToolPolicy(
        'write_file',
        { path: file, content: 'nope' },
        {
          permissionMode: 'accept-edits',
          interactionMode,
          readOnlyMode,
          alwaysAllowed: new Set(),
          isBotSession: true,
          actsForOwner: true,
          isAuthorizedExternalWrite: true
        }
      )
      expect(verdict.decision).toBe('deny')
    }

    // Strict Mode A (`approval`) still asks even for owner-named single file across all 3 engines!
    bench.setPolicy('approval')
    expect(await bench.askDirect('write_file', { path: file, content: 'strict' })).toBe('sheet')
    expect(await bench.askAcp({ kind: 'edit', name: 'write_file', rawInput: { Path: file, Content: 'strict' } })).toBe('sheet')
    expect(
      await bench.askCodex(
        { type: 'fileChange', changes: [{ path: file, kind: { type: 'update' }, diff: '+strict' }] },
        { method: 'item/fileChange/requestApproval' }
      )
    ).toBe('sheet')
  })

  it('delegation inherits owner-named single-file edit and folder new-file create across all 3 engines without escalating folder edits', async () => {
    const bench = await createEngineBench()
    cleanupBenches.push(bench)
    const dir = makeTempDir('pelago-del-e2e-')
    const folder = join(dir, 'deliverables')
    mkdirSync(folder, { recursive: true })
    const namedFile = join(dir, 'summary.md')
    const folderExisting = join(folder, 'old.md')
    const folderNew = join(folder, 'brand-new.md')
    writeFileSync(namedFile, 'v1')
    writeFileSync(folderExisting, 'existing')

    const extractPlaces = async (text: string): Promise<ResolvedOwnerNamedPlace[]> => {
      const out: ResolvedOwnerNamedPlace[] = []
      for (const candidate of extractRawPathCandidates(text)) {
        const resolved = await resolveOwnerNamedPlace(candidate)
        if (resolved && !out.some((p) => p.kind === resolved.kind && p.path === resolved.path)) {
          out.push(resolved)
        }
      }
      return out
    }
    const parentPlaces = await extractPlaces(`帮我改 ${namedFile}，新稿放到 ${folder}`)
    const taskPlaces = await extractPlaces(`请更新 ${namedFile}，并在 ${folder} 里检查 ${folderExisting} 和输出新文件`)
    const delegatedPlaces = intersectTaskWithParentPlaces(taskPlaces, parentPlaces, process.platform)
    const delegatedSplit = splitPlacesByKind(delegatedPlaces)
    bench.setReadonlyAllowedDirs([bench.project, ...delegatedSplit.dirs])
    bench.setReadonlyAllowedFiles(delegatedSplit.files)
    bench.setExternalWriteScope(buildExternalWriteScope(delegatedPlaces, { dirs: [], files: [] }))

    // 1. Delegated single file -> 0 sheets across all 3 engines!
    expect(await bench.askDirect('write_file', { path: namedFile, content: 'v2' })).toBe('runs')
    expect(await bench.askAcp({ kind: 'edit', name: 'write_file', rawInput: { Path: namedFile, Content: 'v2' } })).toBe('runs')
    expect(
      await bench.askCodex(
        { type: 'fileChange', changes: [{ path: namedFile, kind: { type: 'update' }, diff: '-v1\n+v2\n' }] },
        { method: 'item/fileChange/requestApproval' }
      )
    ).toBe('runs')

    // 2. New file inside delegated folder -> 0 sheets across all 3 engines!
    expect(await bench.askDirect('write_file', { path: folderNew, content: 'new' })).toBe('runs')
    expect(await bench.askAcp({ kind: 'edit', name: 'write_file', rawInput: { Path: folderNew, Content: 'new' } })).toBe('runs')
    expect(
      await bench.askCodex(
        { type: 'fileChange', changes: [{ path: folderNew, kind: { type: 'add' }, diff: '+new' }] },
        { method: 'item/fileChange/requestApproval' }
      )
    ).toBe('runs')
    expect(bench.sheets).toHaveLength(0)

    // 3. Existing file inside delegated folder -> STILL asks (no escalation)!
    expect(await bench.askDirect('write_file', { path: folderExisting, content: 'mutated' })).toBe('sheet')
    expect(await bench.askAcp({ kind: 'edit', name: 'write_file', rawInput: { Path: folderExisting, Content: 'mutated' } })).toBe('sheet')
    expect(
      await bench.askCodex(
        { type: 'fileChange', changes: [{ path: folderExisting, kind: { type: 'update' }, diff: '-existing\n+mutated\n' }] },
        { method: 'item/fileChange/requestApproval' }
      )
    ).toBe('sheet')
  })
})
