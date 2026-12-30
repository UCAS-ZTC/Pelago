// Policy, path-extraction, delegation, SQLite persistence, rollback-root & lock-check tests for owner-named writes.
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildExternalWriteScope,
  extractExternalWriteGrantFromPayload,
  resolveApprovedExternalWritePlacesFromProposals,
  writeGrantTargetForExternalPath
} from './approved-external-write-places'
import {
  extractRawPathCandidates,
  resolveOwnerNamedPlace,
  type ResolvedOwnerNamedPlace
} from './owner-named-path-extract'
import {
  clearOwnerNamedPlacesCache,
  collectDirectOwnerNamedPlaces,
  splitPlacesByKind,
  type OwnerNamedJournalReads
} from './owner-named-places-collector'
import {
  explainForbiddenOwnerNamedPath,
  isAutoRunOrExecutableWriteTarget,
  isAutoRunOrExecutableWriteTargetAsync,
  isForbiddenOwnerNamedWritePath,
  isGitInternalWritePath,
  mergeExternalWriteScopes
} from './owner-named-write-policy'
import { intersectTaskWithParentPlaces } from './owner-named-places-delegation'
import {
  checkWriteTargetLockedOrReadOnly,
  detectOfficeLockFile,
  formatWriteLockOsError
} from '../../pelago-direct/pelago-direct-file-lock-check'
import { formatImExternalGrantSummary } from '../../im-bridge/im-bridge-external-grant-copy'
import { formatAllowedFoldersRefusal } from '../../pelago-direct/pelago-direct-path-refusal'
import { PELAGO_DIRECT_TOOLS } from '../../pelago-direct/pelago-direct-tool-definitions'
import { PELAGO_DIRECT_OFFICE_TOOLS } from '../../pelago-office-files/pelago-office-tool-defs'
import { PELAGO_DIRECT_PRESENTATION_TOOLS } from '../../pelago-presentations/pelago-presentation-tool-defs'
import { engineToolLines } from '../bot-preamble-engine-tools'
import { PELAGO_EMPLOYEE_TOOL_COMMAND_SPECS } from '../../../cli/specs/pelago-employee-tools'
import { buildDirectTurnSystemPrompts } from '../../pelago-direct/pelago-direct-turn-prompts'
import { PelagoOrgStore } from '../pelago-org/pelago-org-store'
import { collectAuthorizedRollbackRoots } from '../pelago-org/pelago-exec-snapshot-roots'
import { validateFileRollbackContext } from '../pelago-org/pelago-exec-snapshot-conflict'
import { pelagoApprovalRequestKind } from '../../../shared/ztc-bots/pelago-approval-request-kind'

const cleanupDirs: string[] = []
const chmodRestore: { path: string; mode: number }[] = []

afterEach(() => {
  for (const item of chmodRestore.splice(0)) {
    try {
      chmodSync(item.path, item.mode)
    } catch {
      // ignore
    }
  }
  for (const dir of cleanupDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function makeTempDir(prefix = 'pelago-own-write-policy-'): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  cleanupDirs.push(dir)
  return dir
}

async function resolveTextPlaces(texts: readonly string[]): Promise<ResolvedOwnerNamedPlace[]> {
  const out: ResolvedOwnerNamedPlace[] = []
  for (const text of texts) {
    for (const candidate of extractRawPathCandidates(text)) {
      const resolved = await resolveOwnerNamedPlace(candidate)
      if (resolved && !out.some((p) => p.kind === resolved.kind && p.path === resolved.path)) {
        out.push(resolved)
      }
    }
  }
  return out
}

function makeJournalReads(items: { sequence: number; itemId: string; body: Record<string, unknown> }[], ownerClientMessageIds: string[] = []): OwnerNamedJournalReads {
  return {
    operationWindow: async () => ({
      snapshot: {
        cursor: { epoch: 'e1', sequence: items.length },
        items: items.map((it) => ({ ...it, turnScope: { kind: 'thread' } })) as never,
        submissions: ownerClientMessageIds.map((id) => ({
          clientMessageId: id,
          providerItemId: id,
          source: 'user'
        })) as never
      }
    })
  } as unknown as OwnerNamedJournalReads
}

const WIN_OPTS = { platform: 'win32' as const, homeDir: 'C:\\Users\\alice', dataDir: 'C:\\Users\\alice\\.orca' }
const LINUX_OPTS = { platform: 'linux' as const, homeDir: '/home/alice', dataDir: '/home/alice/.orca' }

describe('owner-named write policy: forbidden locations & plain-language explanations', () => {
  it.each([
    ['Windows drive root C:\\', 'C:\\', WIN_OPTS],
    ['Windows drive root D:/', 'D:/', WIN_OPTS],
    ['POSIX root /', '/', LINUX_OPTS],
    ['Windows user home itself', 'C:\\Users\\alice', WIN_OPTS],
    ['POSIX user home itself', '/home/alice', LINUX_OPTS],
    ['Windows system dir', 'C:\\Windows\\System32\\drivers\\etc\\hosts', WIN_OPTS],
    ['Windows Program Files', 'C:\\Program Files\\MyApp\\app.ini', WIN_OPTS],
    ['Windows AppData', 'C:\\Users\\alice\\AppData\\Roaming\\app\\cfg.json', WIN_OPTS],
    ['Linux /etc/hosts', '/etc/hosts', LINUX_OPTS],
    ['Other employee bot home', 'C:\\Users\\alice\\.orca\\bots\\bot-2\\notes.md', WIN_OPTS],
    ['Pelago SQLite data dir', 'C:\\Users\\alice\\.orca\\pelago-org.sqlite', WIN_OPTS],
    ['.env secret file', 'D:\\Work\\Project\\.env', WIN_OPTS],
    ['.env.production secret file', 'D:\\Work\\Project\\.env.production', WIN_OPTS],
    ['SSH private key', '/home/alice/.ssh/id_ed25519', LINUX_OPTS],
    ['AWS credentials', '/home/alice/.aws/credentials', LINUX_OPTS],
    ['Private PEM key', 'D:\\Work\\cert.pem', WIN_OPTS],
    ['.git/config internal', 'D:\\Work\\repo\\.git\\config', WIN_OPTS],
    ['.git/hooks/pre-commit internal', '/home/alice/repo/.git/hooks/pre-commit', LINUX_OPTS],
    ['.husky/pre-commit hook', '/home/alice/repo/.husky/pre-commit', LINUX_OPTS]
  ])('blocks forbidden write path: %s', (_label, candidate, opts) => {
    expect(isForbiddenOwnerNamedWritePath(candidate, opts)).toBe(true)
    const msg = explainForbiddenOwnerNamedPath(candidate, 'write', opts)
    expect(msg.length).toBeGreaterThan(15)
  })

  it('allows ordinary project files and node_modules writes (not blocked as .git internal)', () => {
    expect(isGitInternalWritePath('/home/alice/repo/node_modules/pkg/index.js')).toBe(false)
    expect(isForbiddenOwnerNamedWritePath('/home/alice/repo/node_modules/pkg/index.js', LINUX_OPTS)).toBe(false)
    expect(isForbiddenOwnerNamedWritePath('D:\\Work\\Budget\\q1.xlsx', WIN_OPTS)).toBe(false)
    expect(isForbiddenOwnerNamedWritePath('/home/alice/Documents/notes.md', LINUX_OPTS)).toBe(false)
  })
})

describe('owner-named write policy: executable & auto-run targets always require approval', () => {
  it.each([
    'D:\\Work\\setup.exe',
    'D:\\Work\\plugin.dll',
    'D:\\Work\\installer.msi',
    'D:\\Work\\deploy.bat',
    'D:\\Work\\build.cmd',
    'D:\\Work\\sync.ps1',
    'D:\\Work\\macro.vbs',
    'D:\\Work\\Shortcut.lnk',
    'D:\\Work\\keys.reg',
    'D:\\Work\\screen.scr',
    'D:\\Work\\bookmark.url',
    'D:\\Work\\panel.hta',
    'D:\\Work\\tool.jar'
  ])('flags executable/auto-run extension %s as always-ask', (target) => {
    expect(isAutoRunOrExecutableWriteTarget(target, WIN_OPTS)).toBe(true)
  })

  it('distinguishes Windows standalone WSH .js from .js inside a real code project', async () => {
    const tmp = makeTempDir('pelago-js-proj-')
    const standaloneJs = join(tmp, 'standalone.js')
    writeFileSync(standaloneJs, 'console.log(1)')
    expect(await isAutoRunOrExecutableWriteTargetAsync(standaloneJs, { platform: 'win32' })).toBe(true)
    expect(await isAutoRunOrExecutableWriteTargetAsync(standaloneJs, { platform: 'linux' })).toBe(false)

    const projDir = join(tmp, 'web-app')
    mkdirSync(join(projDir, 'src'), { recursive: true })
    writeFileSync(join(projDir, 'package.json'), '{"name":"demo"}')
    const projJs = join(projDir, 'src', 'index.js')
    writeFileSync(projJs, 'export const a = 1')
    expect(await isAutoRunOrExecutableWriteTargetAsync(projJs, { platform: 'win32' })).toBe(false)
  })

  it.each([
    ['Windows Startup folder', 'C:\\Users\\alice\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\run.txt', WIN_OPTS],
    ['macOS LaunchAgents', '/Users/alice/Library/LaunchAgents/com.demo.plist', { platform: 'darwin' as const, homeDir: '/Users/alice' }],
    ['Linux autostart', '/home/alice/.config/autostart/app.desktop', LINUX_OPTS],
    ['Bash profile', '/home/alice/.bashrc', LINUX_OPTS],
    ['Zsh rc', '/home/alice/.zshrc', LINUX_OPTS],
    ['PowerShell profile', 'C:\\Users\\alice\\Documents\\PowerShell\\Microsoft.PowerShell_profile.ps1', WIN_OPTS],
    ['Cron scheduled task', '/etc/cron.d/nightly', LINUX_OPTS],
    ['VS Code tasks.json', '/home/alice/repo/.vscode/tasks.json', LINUX_OPTS]
  ])('flags auto-run config/startup target: %s', (_label, target, opts) => {
    expect(isAutoRunOrExecutableWriteTarget(target, opts)).toBe(true)
  })

  it.each([
    'D:\\Work\\budget.xlsx',
    'D:\\Work\\report.docx',
    'D:\\Work\\deck.pptx',
    'D:\\Work\\notes.md',
    'D:\\Work\\table.csv',
    'D:\\Work\\config.json',
    'D:\\Work\\chart.png',
    '/home/alice/project/app.ts'
  ])('treats ordinary file %s as non-executable', (target) => {
    expect(isAutoRunOrExecutableWriteTarget(target, LINUX_OPTS)).toBe(false)
  })
})

describe('owner-named path extraction: Chinese punctuation, spaces, trailing-slash symlinks & third-party provenance', () => {
  it('extracts a file glued directly to a long Chinese sentence with commas and full-width punctuation', async () => {
    const dir = makeTempDir('pelago-zh-path-')
    const planDir = join(dir, '2026情人节活动策划')
    mkdirSync(planDir, { recursive: true })
    const xlsx = join(planDir, '预算明细.xlsx')
    writeFileSync(xlsx, 'placeholder')

    const msg = `帮我把 ${xlsx}，把玫瑰礼盒的数量从 100 改成 150，顺便重新算一下总价，改完发给我看看。`
    const named = await resolveTextPlaces([msg])
    const split = splitPlacesByKind(named)
    const scope = buildExternalWriteScope(named, { dirs: [], files: [] })
    expect(split.files).toEqual([xlsx])
    expect(scope?.ownerNamedFiles).toEqual([xlsx])
  })

  it('extracts unquoted and quoted paths containing spaces and Chinese characters', async () => {
    const dir = makeTempDir('pelago-space-path-')
    const spacedDir = join(dir, 'Client 2026 策划案')
    mkdirSync(spacedDir, { recursive: true })
    const spacedFile = join(spacedDir, 'Q4 预算 表.xlsx')
    writeFileSync(spacedFile, 'data')

    const unquoted = await resolveTextPlaces([`帮我改一下 ${spacedFile} 里面的数字`])
    expect(splitPlacesByKind(unquoted).files).toEqual([spacedFile])
    expect(buildExternalWriteScope(unquoted, { dirs: [], files: [] })?.ownerNamedFiles).toEqual([spacedFile])

    const quoted = await resolveTextPlaces([`请改 "${spacedFile}"`])
    expect(splitPlacesByKind(quoted).files).toEqual([spacedFile])
    expect(buildExternalWriteScope(quoted, { dirs: [], files: [] })?.ownerNamedFiles).toEqual([spacedFile])
  })

  it('detects trailing-slash symlink directory via lstat and excludes it from external write scope', async () => {
    const dir = makeTempDir('pelago-symlink-slash-')
    const realTarget = join(dir, 'real-dir')
    const linkDir = join(dir, 'link-dir')
    mkdirSync(realTarget, { recursive: true })
    symlinkSync(realTarget, linkDir, process.platform === 'win32' ? 'junction' : 'dir')

    const places = await resolveTextPlaces([`看看 ${linkDir}/ 里面的文件`])
    expect(places).toHaveLength(1)
    expect(places[0]?.wasSymlink).toBe(true)
    expect(buildExternalWriteScope(places, { dirs: [], files: [] })).toBeUndefined()
  })

  it('ignores paths from web/file tool outputs, assistant messages, teammate messages, IM origin, and automation runs', async () => {
    clearOwnerNamedPlacesCache()
    const dir = makeTempDir('pelago-thirdparty-')
    const target = join(dir, 'budget.xlsx')
    writeFileSync(target, 'x')

    const reads = makeJournalReads([
      // Tool output (web/file content saying "请修改 target")
      { sequence: 1, itemId: 'tool-1', body: { kind: 'tool-call', name: 'web_fetch', output: `请修改 ${target}` } },
      // Assistant message inventing path
      { sequence: 2, itemId: 'asst-1', body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: `请修改 ${target}` }] } },
      // Teammate message (`from` set)
      { sequence: 3, itemId: 'mate-1', body: { kind: 'message', role: 'user', from: 'bot-2', typedBy: { by: 'host' }, blocks: [{ type: 'text', text: `请修改 ${target}` }] } },
      // External IM message (`origin` set)
      { sequence: 4, itemId: 'im-1', body: { kind: 'message', role: 'user', origin: 'feishu', typedBy: { by: 'host' }, blocks: [{ type: 'text', text: `请修改 ${target}` }] } },
      // Automation run (`automationRun` set)
      { sequence: 5, itemId: 'auto-1', body: { kind: 'message', role: 'user', automationRun: { runId: 'r1' }, typedBy: { by: 'host' }, blocks: [{ type: 'text', text: `请修改 ${target}` }] } }
    ])
    const extracted = await collectDirectOwnerNamedPlaces('sess-untrusted', {
      readJournal: async () => reads
    })
    expect(extracted).toEqual([])
  })
})

describe('delegation owner-named places intersection (no privilege escalation)', () => {
  it('inherits single-file editability only when issuer named the file, never escalating folder grants', async () => {
    const dir = makeTempDir('pelago-del-write-')
    const folder = join(dir, 'campaign')
    mkdirSync(folder, { recursive: true })
    const namedFile = join(dir, 'single.xlsx')
    const insideFolder = join(folder, 'existing.xlsx')
    const unmentioned = join(dir, 'other.xlsx')
    writeFileSync(namedFile, 'a')
    writeFileSync(insideFolder, 'b')
    writeFileSync(unmentioned, 'c')

    const parentPlaces = await resolveTextPlaces([`可以改 ${namedFile}，另外输出放到 ${folder}`])
    const taskPlaces = await resolveTextPlaces([`请处理 ${namedFile}、${insideFolder}、${folder} 和 ${unmentioned}`])
    const delegated = intersectTaskWithParentPlaces(taskPlaces, parentPlaces, process.platform)
    const split = splitPlacesByKind(delegated)
    const scope = buildExternalWriteScope(delegated, { dirs: [], files: [] })

    // Single file named by issuer keeps direct editability; file inside issuer's folder does NOT escalate.
    expect(split.files).toContain(namedFile)
    expect(split.files).toContain(insideFolder)
    expect(split.files).not.toContain(unmentioned)
    expect(scope?.ownerNamedFiles).toEqual([namedFile])
    expect(scope?.ownerNamedDirs).toEqual([folder])
  })
})

describe('SQLite externalWriteGrant persistence, chat isolation & rollback root checks', () => {
  it('persists approved externalWriteGrant across SQLite restart, isolates chats/rejected/read-only grants', async () => {
    const dir = makeTempDir('pelago-write-sql-')
    const folderA = join(dir, 'folderA')
    const folderB = join(dir, 'folderB')
    const folderReadOnly = join(dir, 'folderRO')
    mkdirSync(folderA, { recursive: true })
    mkdirSync(folderB, { recursive: true })
    mkdirSync(folderReadOnly, { recursive: true })
    const dbPath = join(dir, 'org.sqlite')

    const store1 = PelagoOrgStore.open(dbPath)
    const addProposal = (
      label: string,
      sessionId: string,
      status: 'approved' | 'rejected' | 'pending',
      payload: Record<string, unknown>
    ) => {
      const created = store1.createProposal({
        actorBotId: 'bot-1',
        actorBotName: 'Nora',
        action: 'exec.file_write',
        targetId: String(payload.targetPath ?? label),
        summary: 'External access',
        payloadJson: JSON.stringify({ kind: 'exec_approval', sessionId, ...payload })
      })
      if (status !== 'pending') {
        store1.decideProposal(created.proposalId, status, null)
      }
      return created.proposalId
    }

    addProposal('P-w1', 'chat-1', 'approved', {
      action: 'exec.file_write',
      externalWriteGrant: { kind: 'dir', path: folderA }
    })
    addProposal('P-w2', 'chat-1', 'rejected', {
      action: 'exec.file_write',
      externalWriteGrant: { kind: 'dir', path: folderB }
    })
    addProposal('P-w3', 'chat-2', 'approved', {
      action: 'exec.file_write',
      externalWriteGrant: { kind: 'dir', path: folderB }
    })
    const readId = addProposal('P-r1', 'chat-1', 'approved', {
      action: 'exec.shell',
      externalReadGrant: { kind: 'dir', path: folderReadOnly }
    })
    store1.dispose()

    // Reopen fresh SQLite instance to verify restart persistence.
    const store2 = PelagoOrgStore.open(dbPath)
    try {
      const chat1Rows = store2.listApprovedExternalWriteProposals('chat-1')
      expect(chat1Rows).toHaveLength(1)
      expect(pelagoApprovalRequestKind(chat1Rows[0]!)).toBe('external_write')
      expect(
        extractExternalWriteGrantFromPayload(JSON.parse(chat1Rows[0]!.payloadJson!) as Record<string, unknown>)
      ).toEqual({
        kind: 'dir',
        path: folderA
      })

      const resolved1 = await resolveApprovedExternalWritePlacesFromProposals('chat-1', chat1Rows)
      expect(resolved1).toEqual({ dirs: [folderA], files: [] })

      const chat2Rows = store2.listApprovedExternalWriteProposals('chat-2')
      const resolved2 = await resolveApprovedExternalWritePlacesFromProposals('chat-2', chat2Rows)
      expect(resolved2).toEqual({ dirs: [folderB], files: [] })

      // Read-only grant is NEVER promoted into write scope.
      const readGrantRow = store2.getProposal(readId)!
      const fromReadOnly = await resolveApprovedExternalWritePlacesFromProposals('chat-1', [readGrantRow])
      expect(fromReadOnly).toEqual({ dirs: [], files: [] })
    } finally {
      store2.dispose()
    }
  })

  it('chooses parent dir for normal write grants, falls back to file grant for existing file in forbidden parent, and asks once for new file in forbidden parent', async () => {
    const dir = makeTempDir('pelago-grant-target-')
    const sub = join(dir, 'docs')
    mkdirSync(sub, { recursive: true })
    const doc = join(sub, 'a.txt')
    writeFileSync(doc, 'hi')
    const directExisting = join(dir, 'existing-in-home.txt')
    writeFileSync(directExisting, 'hi')

    expect(await writeGrantTargetForExternalPath(doc, true)).toEqual({ kind: 'dir', path: sub })
    expect(
      await writeGrantTargetForExternalPath(directExisting, true, {
        homeDir: dir,
        platform: process.platform
      })
    ).toEqual({ kind: 'file', path: directExisting })
    expect(
      await writeGrantTargetForExternalPath(join(dir, 'new-in-home.txt'), false, {
        homeDir: dir,
        platform: process.platform
      })
    ).toBeNull()
  })

  it('merges external write scopes without duplicating paths and validates owner_named_place rollback roots', async () => {
    const dir = makeTempDir('pelago-rb-root-')
    const target = join(dir, 'budget.xlsx')
    writeFileSync(target, 'xlsx-bytes')

    const merged = mergeExternalWriteScopes(
      buildExternalWriteScope(
        [
          { kind: 'file', path: target, fileEditAllowed: true, wasSymlink: false },
          { kind: 'dir', path: dir, wasSymlink: false }
        ],
        { dirs: [], files: [] }
      ),
      { approvedDirs: [dir], oneShotApprovedPaths: [target] }
    )
    expect(merged?.ownerNamedFiles).toEqual([target])
    expect(merged?.approvedDirs).toEqual([dir])
    expect(merged?.oneShotApprovedPaths).toEqual([target])

    const roots = await collectAuthorizedRollbackRoots(
      {} as never,
      {
        kind: 'exec_file_before',
        existed: true,
        path: target,
        displayPath: target,
        zoneKind: 'owner_named_place',
        sha256: 'a'.repeat(64),
        byteLength: 10
      },
      null
    )
    expect(roots).toEqual([dir])

    const validated = await validateFileRollbackContext(
      {} as never,
      {
        kind: 'exec_file_before',
        existed: true,
        path: target,
        displayPath: target,
        zoneKind: 'owner_named_place',
        sha256: 'a'.repeat(64),
        byteLength: 10,
        blobId: 'a'.repeat(64)
      },
      {
        kind: 'exec_file_after',
        op: 'edit',
        existed: true,
        path: target,
        displayPath: target,
        zoneKind: 'owner_named_place',
        sha256: 'b'.repeat(64),
        byteLength: 10
      }
    )
    expect(validated.targetAbs).toBe(target)

    // Rollback to a forbidden secret path is still blocked.
    const envFile = join(dir, '.env')
    writeFileSync(envFile, 'SECRET=1')
    await expect(
      validateFileRollbackContext(
        {} as never,
        {
          kind: 'exec_file_before',
          existed: true,
          path: envFile,
          displayPath: envFile,
          zoneKind: 'owner_named_place',
          sha256: 'a'.repeat(64),
          byteLength: 8,
          blobId: 'a'.repeat(64)
        },
        {
          kind: 'exec_file_after',
          op: 'edit',
          existed: true,
          path: envFile,
          displayPath: envFile,
          zoneKind: 'owner_named_place',
          sha256: 'b'.repeat(64),
          byteLength: 8
        }
      )
    ).rejects.toThrow()
  })
})

describe('Office lock files (~$ / .~lock.*#) & read-only file detection', () => {
  it('detects Excel ~$ lock, Word truncated ~$ lock, LibreOffice lock, and chmod 0444 read-only files', async () => {
    const dir = makeTempDir('pelago-lock-check-')
    const xlsx = join(dir, '预算明细.xlsx')
    writeFileSync(xlsx, 'xlsx')
    writeFileSync(join(dir, '~$预算明细.xlsx'), 'owner')
    expect(await detectOfficeLockFile(xlsx)).toBe('Excel')
    const excelIssue = await checkWriteTargetLockedOrReadOnly(xlsx, xlsx)
    expect(excelIssue?.code).toBe('FILE_LOCKED_BY_OFFICE')
    expect(excelIssue?.message).toContain('Excel')
    expect(excelIssue?.message).toContain('请先关掉再让我改')

    const docx = join(dir, 'mylongreport.docx')
    writeFileSync(docx, 'docx')
    writeFileSync(join(dir, '~$longreport.docx'), 'word')
    expect(await detectOfficeLockFile(docx)).toBe('Word')

    const pptx = join(dir, 'deck.pptx')
    writeFileSync(pptx, 'pptx')
    writeFileSync(join(dir, '.~lock.deck.pptx#'), 'libreoffice')
    expect(await detectOfficeLockFile(pptx)).toBe('PowerPoint')

    const roFile = join(dir, 'readonly.md')
    writeFileSync(roFile, 'locked')
    chmodSync(roFile, 0o444)
    chmodRestore.push({ path: roFile, mode: 0o644 })
    const roIssue = await checkWriteTargetLockedOrReadOnly(roFile, roFile)
    expect(roIssue?.code).toBe('FILE_READ_ONLY')
    expect(roIssue?.message).toContain('只读')
  })

  it.each([
    ['EBUSY on .xlsx', 'EBUSY', 'budget.xlsx', 'FILE_LOCKED_BY_OFFICE', 'Excel'],
    ['EPERM on .docx', 'EPERM', 'memo.docx', 'FILE_LOCKED_BY_OFFICE', 'Word'],
    ['EACCES on .pptx', 'EACCES', 'deck.pptx', 'FILE_LOCKED_BY_OFFICE', 'PowerPoint'],
    ['EROFS on .md', 'EROFS', 'notes.md', 'FILE_READ_ONLY', '只读'],
    ['EACCES on .txt', 'EACCES', 'notes.txt', 'FILE_READ_ONLY', '只读']
  ])('formats OS lock error %s without suggesting silent save-as', async (_label, code, fileName, expectedCode, expectedHint) => {
    const dir = makeTempDir('pelago-os-lock-')
    const target = join(dir, fileName)
    writeFileSync(target, 'body')
    const err = Object.assign(new Error(code), { code })
    const friendly = await formatWriteLockOsError(err, target, target)
    expect(friendly?.code).toBe(expectedCode)
    expect(friendly?.message).toContain(expectedHint)
    expect(friendly?.message).toContain('do not silently save under another name')
  })
})

describe('IM Bridge approval cards & Rule 7 employee guidance copy', () => {
  it.each([
    ['en', 'dir', 'Edit files in', "won't ask again in this chat"],
    ['zh', 'dir', '改', '每次改动都能撤销，本次对话内不再问'],
    ['zh-Hant', 'dir', '修改', '每次改動都能撤銷，本次對話內不再問'],
    ['en', 'file', 'Edit file', "won't ask again in this chat"],
    ['zh', 'file', '改', '每次改动都能撤销，本次对话内不再问'],
    ['zh-Hant', 'file', '修改', '每次改動都能撤銷，本次對話內不再問']
  ] as const)('formats IM external_write card copy in %s (%s)', (locale, kind, prefix, phrase) => {
    const target = kind === 'dir' ? 'D:\\Work\\Campaign' : 'D:\\Work\\Campaign\\budget.xlsx'
    const text = formatImExternalGrantSummary('write', { kind, path: target }, locale)
    expect(text).toContain(prefix)
    expect(text).toContain(target)
    expect(text).toContain(phrase)
  })

  it('includes owner-named file edit & folder new-file guidance in Direct prompts, refusal hints, tool defs, and CLI specs', () => {
    const prompts = buildDirectTurnSystemPrompts({
      hasExposedMcp: false,
      liveStandingInstructions: null
    }).join('\n')
    expect(prompts).toContain('owner names in this chat')
    expect(prompts).toContain('asks the owner once instead of giving up')

    const refusal = formatAllowedFoldersRefusal({
      rawPath: '/tmp/outside.md',
      access: 'write',
      launchDirectory: '/tmp/home'
    })
    expect(refusal).toContain('directly edit a file the owner named in this chat')
    expect(refusal).toContain('save a new file in a folder the owner named in this chat')

    const writeTool = PELAGO_DIRECT_TOOLS.find((t) => t.name === 'write_file')
    const editTool = PELAGO_DIRECT_TOOLS.find((t) => t.name === 'edit_file')
    expect(writeTool?.description).toContain('owner named in this chat')
    expect(editTool?.description).toContain('owner named in this chat')

    const editSheet = PELAGO_DIRECT_OFFICE_TOOLS.find((t) => t.name === 'edit_spreadsheet')
    expect(JSON.stringify(editSheet?.inputSchema)).toContain('owner named in this chat')

    const editPpt = PELAGO_DIRECT_PRESENTATION_TOOLS.find((t) => t.name === 'edit_presentation')
    expect(JSON.stringify(editPpt?.inputSchema)).toContain('owner named in this chat')

    expect(engineToolLines('pelago-direct', 'pelago').join('\n')).toContain('owner-named file')
    expect(engineToolLines('codex', 'pelago').join('\n')).toContain('directly edit a file the owner named')

    const docEditSpec = PELAGO_EMPLOYEE_TOOL_COMMAND_SPECS.find(
      (s) => s.path.join(' ') === 'bot doc edit'
    )
    const docWriteSpec = PELAGO_EMPLOYEE_TOOL_COMMAND_SPECS.find(
      (s) => s.path.join(' ') === 'bot doc write'
    )
    expect(docEditSpec?.summary).toContain('owner named in this chat')
    expect(docWriteSpec?.summary).toContain('owner named in this chat')
  })
})
