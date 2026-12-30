// End-to-end tests: unasked file mutations on Pelago Direct, Antigravity (ACP), and Codex record identical
// audit entries and safely undo create/modify/delete through the real rollback flow without corrupting live files.
import { access, mkdir, mkdtemp, readFile, realpath, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment,
  type AppEnvironment
} from '../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../shared/bot-types'
import { AcpEmployeeActions } from '../acp/requests/acp-employee-actions'
import {
  previewFileAuditRollback,
  restoreFileFromAuditSnapshot
} from '../bots/pelago-org/pelago-exec-snapshot-store'
import { CodexEmployeeActions } from '../codex/structured/prompts/codex-employee-actions'
import type { CodexSession } from '../codex/structured/session-lifecycle/codex-structured-session-state'
import { createPelagoDirectExecutionGovernanceBridge } from '../pelago-direct/pelago-direct-exec-governance'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { initDataPath } from '../persistence/loading-store/user-data-path'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { createEmployeeActionDesk } from './employee-action-desk'

type StoredAudit = {
  action: string
  targetId: string
  summary: string
  reason: string | null
  beforeJson: string | null
  afterJson: string | null
  actorBotId: string | null
}

let tempRoot = ''
let home = ''
let outsideDir = ''
let audits: StoredAudit[] = []
let prevAppEnv: AppEnvironment | null = null
let runtime: OrcaRuntimeService
let bot: Bot
let directCtx: DirectToolDispatchContext
let desk: ReturnType<typeof createEmployeeActionDesk>
let acp: AcpEmployeeActions
let codex: CodexEmployeeActions

const parseJson = (raw: string | null): Record<string, unknown> =>
  raw ? (JSON.parse(raw) as Record<string, unknown>) : {}

const exists = async (filePath: string): Promise<boolean> =>
  access(filePath).then(
    () => true,
    () => false
  )

beforeEach(async () => {
  tempRoot = await realpath(await mkdtemp(join(tmpdir(), 'pelago-unasked-undo-')))
  const userData = join(tempRoot, '.orca')
  const appData = join(tempRoot, 'appdata')
  outsideDir = join(tempRoot, 'outside')
  home = join(userData, 'bots', 'bot-1')
  await mkdir(home, { recursive: true })
  await mkdir(outsideDir, { recursive: true })
  prevAppEnv = hasAppEnvironment() ? getAppEnvironment() : null
  setAppEnvironment({
    isPackaged: () => false,
    getPath: (name) => (name === 'userData' ? userData : name === 'appData' ? appData : tempRoot),
    getAppPath: () => tempRoot,
    getVersion: () => '0.0.0-test',
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  initDataPath()

  audits = []
  bot = {
    id: 'bot-1',
    name: 'Nora',
    folder: 'bot-1',
    agent: 'antigravity',
    paused: false
  } as Bot

  runtime = {
    bots: {
      enabled: () => true,
      list: () => [bot],
      findBySessionId: (id: string) => (id === 'emp-chat' ? bot : null)
    },
    pelagoOrg: {
      recordAudit: async (entry: StoredAudit) => {
        audits.push(entry)
      },
      findActiveDelegationForSession: async () => null,
      getProposal: async () => null,
      listDepartments: async () => []
    },
    showManagedWorktree: async () => null
  } as unknown as OrcaRuntimeService

  const bridge = createPelagoDirectExecutionGovernanceBridge(runtime)
  directCtx = {
    sessionId: 'emp-chat',
    agent: 'pelago-direct',
    botId: bot.id,
    initialBotId: bot.id,
    isBotHomeSession: true,
    hasBoundPersona: false,
    isStructuredWorkerSession: false,
    actsForOwner: true,
    launchDirectory: home,
    readonlyAllowedDirs: [],
    subordinateHomes: [],
    writableAllowedDirs: [],
    permissionMode: 'full-access',
    interactionMode: 'default',
    readOnlyMode: null,
    alwaysAllowed: new Set(),
    secrets: [],
    vaultProxyEnabled: false,
    turnScope: { kind: 'thread' },
    sink: { appendItem: () => {}, appendTombstone: () => {}, publish: () => {} },
    signal: new AbortController().signal,
    pelagoDirectCollab: {
      readGovernancePolicy: async () => 'balanced',
      executionGovernance: bridge
    }
  } as unknown as DirectToolDispatchContext

  desk = createEmployeeActionDesk({
    employeeOf: (sessionId) => (sessionId === 'emp-chat' ? { bot, isIsolatedStep: false } : null),
    actsForOwner: async () => true,
    context: async (_emp, input) => ({
      ...directCtx,
      sessionId: input.sessionId,
      launchDirectory: input.folder,
      onOtherEngine: true,
      signal: input.signal
    }),
    installedTool: async () => null
  })
  acp = new AcpEmployeeActions(desk, 'emp-chat', home)
  codex = new CodexEmployeeActions(() => desk)
})

afterEach(async () => {
  if (prevAppEnv) {
    setAppEnvironment(prevAppEnv)
    initDataPath()
  } else {
    delete (globalThis as Record<symbol, unknown>)[Symbol.for('orca.host.appEnvironment')]
  }
  if (tempRoot) {
    await rm(tempRoot, { recursive: true, force: true })
  }
})

function codexSession(mode: 'accept-edits' | 'full-access' = 'accept-edits'): CodexSession {
  return {
    ended: false,
    threadId: 't1',
    acquisitionGeneration: 'g1',
    activeTurnIds: new Set(['turn-1']),
    permissions: { acquiredMode: mode, appliedMode: mode, cwd: home, launchSandboxIntact: true },
    connection: { closed: false, respond: () => {} }
  } as unknown as CodexSession
}

function emitAcpCompleted(params: {
  callId: string
  kind: 'edit' | 'delete'
  path: string
  oldText?: string | null
  newText?: string
  status?: 'completed' | 'failed'
  splitDiffEarly?: boolean
  oneShot?: boolean
  duplicate?: boolean
}) {
  const diff =
    params.newText !== undefined
      ? [{ type: 'diff' as const, path: params.path, oldText: params.oldText, newText: params.newText }]
      : undefined
  if (params.oneShot) {
    acp.observe({
      kind: 'known',
      notification: {
        sessionId: 'agy-1',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: params.callId,
          title: 'Edit file',
          kind: params.kind,
          status: params.status ?? 'completed',
          rawInput: { path: params.path },
          ...(diff ? { content: diff } : {})
        }
      }
    } as never)
    return
  }
  acp.observe({
    kind: 'known',
    notification: {
      sessionId: 'agy-1',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: params.callId,
        title: 'Edit file',
        kind: params.kind,
        status: 'in_progress',
        rawInput: { path: params.path },
        ...(params.splitDiffEarly && diff ? { content: diff } : {})
      }
    }
  } as never)
  const closing = {
    kind: 'known' as const,
    notification: {
      sessionId: 'agy-1',
      update: {
        sessionUpdate: 'tool_call_update' as const,
        toolCallId: params.callId,
        status: params.status ?? 'completed',
        content: params.splitDiffEarly ? [] : diff
      }
    }
  }
  acp.observe(closing as never)
  if (params.duplicate) {
    acp.observe(closing as never)
  }
}

function emitCodexFileChange(params: {
  sessionId?: string
  session?: CodexSession
  itemId: string
  changes: unknown[]
  status?: 'completed' | 'failed' | 'declined'
  viaPatchUpdated?: boolean
  duplicate?: boolean
}) {
  const session = params.session ?? codexSession('accept-edits')
  const sessionId = params.sessionId ?? 'emp-chat'
  codex.observe(sessionId, session, 'item/started', {
    item: {
      id: params.itemId,
      type: 'fileChange',
      status: 'inProgress',
      changes: params.viaPatchUpdated ? [] : params.changes
    }
  })
  if (params.viaPatchUpdated) {
    codex.observe(sessionId, session, 'item/fileChange/patchUpdated', {
      itemId: params.itemId,
      changes: params.changes
    })
  }
  const completedPayload = {
    item: {
      id: params.itemId,
      type: 'fileChange',
      status: params.status ?? 'completed',
      changes: params.viaPatchUpdated ? [] : params.changes
    }
  }
  codex.observe(sessionId, session, 'item/completed', completedPayload)
  if (params.duplicate) {
    codex.observe(sessionId, session, 'item/completed', completedPayload)
  }
}

async function runDirect(tool: string, args: Record<string, unknown>) {
  const out = await dispatchDirectToolCall(
    { callId: `direct-${Date.now()}`, name: tool, argsJson: JSON.stringify(args) },
    directCtx
  )
  expect(out.kind).toBe('result')
  if (out.kind === 'result' && out.part.kind === 'tool_result') {
    expect(out.part.isError).toBe(false)
  }
}

describe('3-engine create / modify / delete audit and real rollback parity', () => {
  it.each(['pelago-direct', 'antigravity', 'codex-accept-edits', 'codex-full-access'] as const)(
    '%s: create, modify, delete produce matching audit records, safe undo, and conflict protection',
    async (engine) => {
      const createdPath = join(home, 'created.txt')
      const modifiedPath = join(home, 'modified.txt')
      const deletedPath = join(home, 'deleted.txt')
      await writeFile(modifiedPath, 'line 1\noriginal line\nline 3\n', 'utf8')
      await writeFile(deletedPath, 'keep this forever\n', 'utf8')

      // 1. Create
      if (engine === 'pelago-direct') {
        await runDirect('write_file', { path: 'created.txt', content: 'brand new\n' })
      } else if (engine === 'antigravity') {
        await writeFile(createdPath, 'brand new\n', 'utf8')
        emitAcpCompleted({
          callId: 'c-create',
          kind: 'edit',
          path: createdPath,
          oldText: null,
          newText: 'brand new\n',
          splitDiffEarly: true
        })
      } else {
        await writeFile(createdPath, 'brand new\n', 'utf8')
        emitCodexFileChange({
          session: codexSession(engine === 'codex-full-access' ? 'full-access' : 'accept-edits'),
          itemId: 'i-create',
          changes: [{ path: createdPath, kind: { type: 'add' }, diff: 'brand new\n' }]
        })
      }
      await expect.poll(() => audits.length).toBe(1)
      const createAudit = audits[0]!
      expect(createAudit.action).toBe('exec.file_write')
      expect(createAudit.reason).toBeNull()
      expect(parseJson(createAudit.beforeJson)).toMatchObject({ existed: false, zoneKind: 'bot_workspace' })
      expect(parseJson(createAudit.afterJson)).toMatchObject({ op: 'create', existed: true })

      const createPreview = await previewFileAuditRollback(
        runtime,
        'audit-create',
        parseJson(createAudit.beforeJson),
        parseJson(createAudit.afterJson),
        bot.id
      )
      expect(createPreview).toMatchObject({ status: 'clean', targetOp: 'delete' })
      const createUndo = await restoreFileFromAuditSnapshot(
        runtime,
        parseJson(createAudit.beforeJson),
        parseJson(createAudit.afterJson),
        bot.id
      )
      expect(createUndo.kind).toBe('file_removed')
      expect(await exists(createdPath)).toBe(false)

      // 2. Modify
      const updatedText = 'line 1\nupdated line\nline 3\n'
      if (engine === 'pelago-direct') {
        await runDirect('write_file', { path: 'modified.txt', content: updatedText })
      } else if (engine === 'antigravity') {
        await writeFile(modifiedPath, updatedText, 'utf8')
        emitAcpCompleted({
          callId: 'c-modify',
          kind: 'edit',
          path: modifiedPath,
          oldText: 'line 1\noriginal line\nline 3\n',
          newText: updatedText,
          oneShot: true
        })
      } else {
        await writeFile(modifiedPath, updatedText, 'utf8')
        emitCodexFileChange({
          session: codexSession(engine === 'codex-full-access' ? 'full-access' : 'accept-edits'),
          itemId: 'i-modify',
          viaPatchUpdated: true,
          changes: [
            {
              path: modifiedPath,
              kind: { type: 'update', move_path: null },
              diff: '@@ -1,3 +1,3 @@\n line 1\n-original line\n+updated line\n line 3\n'
            }
          ]
        })
      }
      await expect.poll(() => audits.length).toBe(2)
      const modifyAudit = audits[1]!
      expect(modifyAudit.action).toBe('exec.file_write')
      expect(modifyAudit.reason).toBeNull()
      expect(parseJson(modifyAudit.beforeJson)).toMatchObject({
        existed: true,
        zoneKind: 'bot_workspace',
        blobId: expect.stringMatching(/^[a-f0-9]{64}$/)
      })

      // Conflict check: modifying the file afterward blocks unsafe automatic overwrite.
      await writeFile(modifiedPath, 'user edited later\n', 'utf8')
      const conflictPreview = await previewFileAuditRollback(
        runtime,
        'audit-modify',
        parseJson(modifyAudit.beforeJson),
        parseJson(modifyAudit.afterJson),
        bot.id
      )
      expect(conflictPreview).toMatchObject({ status: 'conflict', conflictKind: 'modified' })
      await expect(
        restoreFileFromAuditSnapshot(
          runtime,
          parseJson(modifyAudit.beforeJson),
          parseJson(modifyAudit.afterJson),
          bot.id
        )
      ).rejects.toThrow(/modified externally/)

      // Restoring the exact post-edit content allows clean rollback back to the original bytes.
      await writeFile(modifiedPath, updatedText, 'utf8')
      const modifyUndo = await restoreFileFromAuditSnapshot(
        runtime,
        parseJson(modifyAudit.beforeJson),
        parseJson(modifyAudit.afterJson),
        bot.id
      )
      expect(modifyUndo.kind).toBe('file_restored')
      expect(await readFile(modifiedPath, 'utf8')).toBe('line 1\noriginal line\nline 3\n')

      // 3. Delete
      if (engine === 'pelago-direct') {
        await runDirect('delete_file', { path: 'deleted.txt' })
      } else if (engine === 'antigravity') {
        await unlink(deletedPath)
        emitAcpCompleted({
          callId: 'c-delete',
          kind: 'delete',
          path: deletedPath,
          oldText: 'keep this forever\n',
          newText: ''
        })
      } else {
        await unlink(deletedPath)
        emitCodexFileChange({
          session: codexSession(engine === 'codex-full-access' ? 'full-access' : 'accept-edits'),
          itemId: 'i-delete',
          changes: [{ path: deletedPath, kind: { type: 'delete' }, diff: 'keep this forever\n' }]
        })
      }
      await expect.poll(() => audits.length).toBe(3)
      const deleteAudit = audits[2]!
      expect(deleteAudit.action).toBe('exec.file_delete')
      expect(deleteAudit.reason).toBeNull()
      expect(parseJson(deleteAudit.beforeJson)).toMatchObject({
        existed: true,
        zoneKind: 'bot_workspace',
        blobId: expect.stringMatching(/^[a-f0-9]{64}$/)
      })
      expect(parseJson(deleteAudit.afterJson)).toMatchObject({ op: 'delete', existed: false })

      const deleteUndo = await restoreFileFromAuditSnapshot(
        runtime,
        parseJson(deleteAudit.beforeJson),
        parseJson(deleteAudit.afterJson),
        bot.id
      )
      expect(deleteUndo.kind).toBe('file_restored')
      expect(await readFile(deletedPath, 'utf8')).toBe('keep this forever\n')
    }
  )

  it('recovers and rolls back a Codex rename with patch cleanly across both paths', async () => {
    const srcPath = join(home, 'old-name.txt')
    const destPath = join(home, 'new-name.txt')
    await writeFile(destPath, 'header\nrenamed body\n', 'utf8')
    emitCodexFileChange({
      itemId: 'i-move',
      changes: [
        {
          path: srcPath,
          kind: { type: 'update', move_path: destPath },
          diff: `@@ -1,2 +1,2 @@\n header\n-old body\n+renamed body\n\n\nMoved to: ${destPath}`
        }
      ]
    })
    await expect.poll(() => audits.length).toBe(2)
    const writeAudit = audits.find((a) => a.action === 'exec.file_write')!
    const deleteAudit = audits.find((a) => a.action === 'exec.file_delete')!
    await restoreFileFromAuditSnapshot(
      runtime,
      parseJson(writeAudit.beforeJson),
      parseJson(writeAudit.afterJson),
      bot.id
    )
    await restoreFileFromAuditSnapshot(
      runtime,
      parseJson(deleteAudit.beforeJson),
      parseJson(deleteAudit.afterJson),
      bot.id
    )
    expect(await exists(destPath)).toBe(false)
    expect(await readFile(srcPath, 'utf8')).toBe('header\nold body\n')
  })
})

describe('deduplication, failure filtering, outside-folder recording, safety fail-closed, and plain coding chats', () => {
  it('records once on duplicate notifications and already-asked calls, and skips failed or declined calls', async () => {
    const filePath = join(home, 'dup.txt')
    await writeFile(filePath, 'v1\n', 'utf8')

    // Asked edit + duplicate ended => 1 record.
    await desk.answer({
      sessionId: 'emp-chat',
      turnId: 'turn-1',
      engine: 'Antigravity',
      generation: 'g1',
      callId: 'asked-1',
      folder: home,
      permission: 'accept-edits',
      action: { kind: 'write', paths: [filePath] },
      signal: new AbortController().signal
    })
    await writeFile(filePath, 'v2\n', 'utf8')
    const endedPayload = {
      sessionId: 'emp-chat',
      callId: 'asked-1',
      folder: home,
      action: { kind: 'write' as const, paths: [filePath] },
      failed: false,
      fileChanges: [{ kind: 'acp_diff' as const, path: filePath, oldText: 'v1\n', newText: 'v2\n' }]
    }
    desk.ended(endedPayload)
    desk.ended(endedPayload)

    // Duplicate unasked ACP completed => 1 record.
    await writeFile(filePath, 'v3\n', 'utf8')
    emitAcpCompleted({
      callId: 'acp-dup',
      kind: 'edit',
      path: filePath,
      oldText: 'v2\n',
      newText: 'v3\n',
      duplicate: true
    })

    // Duplicate unasked Codex completed => 1 record.
    await writeFile(filePath, 'v4\n', 'utf8')
    emitCodexFileChange({
      itemId: 'codex-dup',
      changes: [{ path: filePath, kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-v3\n+v4\n' }],
      duplicate: true
    })

    // Failed / declined calls => 0 records.
    emitAcpCompleted({
      callId: 'acp-fail',
      kind: 'edit',
      path: filePath,
      oldText: 'v4\n',
      newText: 'v5\n',
      status: 'failed'
    })
    emitCodexFileChange({
      itemId: 'codex-fail',
      changes: [{ path: filePath, kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-v4\n+v5\n' }],
      status: 'failed'
    })
    emitCodexFileChange({
      itemId: 'codex-declined',
      changes: [{ path: filePath, kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-v4\n+v5\n' }],
      status: 'declined'
    })

    await expect.poll(() => audits.length).toBe(3)
    // Wait a tick to ensure no extra async audit arrives.
    await new Promise((r) => setTimeout(r, 30))
    expect(audits).toHaveLength(3)
  })

  it('records outside-folder edits and mismatched/binary/oversized patches as irreversible and refuses undo', async () => {
    const outsideFile = join(outsideDir, 'external.txt')
    await writeFile(outsideFile, 'changed outside\n', 'utf8')
    emitCodexFileChange({
      session: codexSession('full-access'),
      itemId: 'i-outside',
      changes: [{ path: outsideFile, kind: { type: 'add' }, diff: 'changed outside\n' }]
    })

    const mismatchFile = join(home, 'mismatch.txt')
    await writeFile(mismatchFile, 'actual disk content\n', 'utf8')
    emitCodexFileChange({
      itemId: 'i-mismatch',
      changes: [
        {
          path: mismatchFile,
          kind: { type: 'update' },
          diff: '@@ -1 +1 @@\n-old\n+different-from-disk\n'
        }
      ]
    })

    const acpMismatch = join(home, 'acp-mismatch.txt')
    await writeFile(acpMismatch, 'actual disk\n', 'utf8')
    emitAcpCompleted({
      callId: 'c-mismatch',
      kind: 'edit',
      path: acpMismatch,
      oldText: 'before\n',
      newText: 'does-not-match\n'
    })

    const binaryFile = join(home, 'bin.dat')
    await writeFile(binaryFile, Buffer.from([0x00, 0xff, 0x01, 0x02]))
    emitAcpCompleted({
      callId: 'c-binary',
      kind: 'edit',
      path: binaryFile,
      oldText: 'x',
      newText: 'y'
    })

    const hugeFile = join(home, 'huge.txt')
    await writeFile(hugeFile, 'x'.repeat(2 * 1024 * 1024 + 64), 'utf8')
    emitAcpCompleted({
      callId: 'c-huge',
      kind: 'edit',
      path: hugeFile,
      oldText: null,
      newText: 'x'
    })

    await expect.poll(() => audits.length).toBe(5)
    const reasons = audits.map((a) => parseJson(a.beforeJson).snapshotOmittedReason)
    expect(reasons).toEqual([
      'outside_workspace',
      'diff_mismatch',
      'diff_mismatch',
      'not_text',
      'exceeds_max_bytes'
    ])

    for (const [idx, audit] of audits.entries()) {
      const before = parseJson(audit.beforeJson)
      const after = parseJson(audit.afterJson)
      expect(before.irreversible).toBe(true)
      const preview = await previewFileAuditRollback(runtime, `audit-${idx}`, before, after, bot.id)
      expect(preview.status).toBe('unavailable')
      await expect(restoreFileFromAuditSnapshot(runtime, before, after, bot.id)).rejects.toThrow()
    }
  })

  it('records nothing for the owner plain coding chat', async () => {
    const filePath = join(home, 'coding.txt')
    await writeFile(filePath, 'hello\n', 'utf8')
    const plainAcp = new AcpEmployeeActions(desk, 'owner-coding-chat', home)
    plainAcp.observe({
      kind: 'known',
      notification: {
        sessionId: 'agy-plain',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'plain-1',
          title: 'Edit',
          kind: 'edit',
          status: 'completed',
          rawInput: { path: filePath },
          content: [{ type: 'diff', path: filePath, oldText: null, newText: 'hello\n' }]
        }
      }
    } as never)
    emitCodexFileChange({
      sessionId: 'owner-coding-chat',
      itemId: 'plain-2',
      changes: [{ path: filePath, kind: { type: 'add' }, diff: 'hello\n' }]
    })
    await new Promise((r) => setTimeout(r, 40))
    expect(audits).toEqual([])
  })
})
