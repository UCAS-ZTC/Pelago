// End-to-end 3-engine (Pelago Direct / Antigravity / Codex) undo parity, Codex rename/move undo,
// CLI `pelago bot doc undo` flags/--json/--help/allowlist, and RPC guard tests.
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment,
  type AppEnvironment
} from '../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../shared/bot-types'
import { PELAGO_EMPLOYEE_TOOL_RUN_METHOD } from '../../shared/ztc-bots/pelago-employee-tool-contract'
import { PELAGO_EMPLOYEE_TOOL_HANDLERS } from '../../cli/bots/pelago-employee-tools'
import { formatHelp } from '../../cli/discovery/help'
import { COMMAND_SPECS } from '../../cli/specs'
import { AcpEmployeeActions } from '../acp/requests/acp-employee-actions'
import { inProcessPelagoOrg } from '../bots/pelago-org/pelago-org-ops'
import { filesMadeTogetherNote, noteFilesLookedInto } from '../bots/pelago-org/pelago-files-made-together'
import { PelagoOrgStore } from '../bots/pelago-org/pelago-org-store'
import { CodexEmployeeActions } from '../codex/structured/prompts/codex-employee-actions'
import type { CodexSession } from '../codex/structured/session-lifecycle/codex-structured-session-state'
import { createPelagoDirectExecutionGovernanceBridge } from '../pelago-direct/pelago-direct-exec-governance'
import { isEmployeeToolCommand } from '../pelago-direct/pelago-direct-engine-commands'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import {
  getStructuredAgentSessionHost,
  setStructuredAgentSessionHost
} from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { initOrcaProfilePaths } from '../orca-profiles/profile-storage-paths'
import { initDataPath } from '../persistence/loading-store/user-data-path'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { assertLookAroundMayCall } from '../runtime/rpc/look-around-rpc-guard'
import { createEmployeeActionDesk } from './employee-action-desk'
import { runEmployeeTool } from './employee-native-tool-run'

const exists = (p: string): Promise<boolean> => access(p).then(() => true, () => false)

let tempRoot = ''
let userData = ''
let home = ''
let sharedDir = ''
let store: PelagoOrgStore
let prevAppEnv: AppEnvironment | null = null
let prevSessionHost: ReturnType<typeof getStructuredAgentSessionHost> = null
let runtime: OrcaRuntimeService
let bot: Bot
let directCtx: DirectToolDispatchContext
let desk: ReturnType<typeof createEmployeeActionDesk>
let acp: AcpEmployeeActions
let codex: CodexEmployeeActions

function codexSession(
  turnId = 'turn-1',
  mode: 'accept-edits' | 'full-access' = 'accept-edits'
): CodexSession {
  return {
    ended: false,
    threadId: 't1',
    acquisitionGeneration: 'g1',
    activeTurnIds: new Set([turnId]),
    permissions: { acquiredMode: mode, appliedMode: mode, cwd: home, launchSandboxIntact: true },
    connection: { closed: false, respond: () => {} }
  } as unknown as CodexSession
}

function emitAcpEdit(params: {
  callId: string
  turnId: string
  path: string
  oldText: string | null
  newText: string
  kind?: 'edit' | 'delete'
}) {
  acp.observe(
    {
      kind: 'known',
      notification: {
        sessionId: 'agy-1',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: params.callId,
          title: 'Edit file',
          kind: params.kind ?? 'edit',
          status: 'completed',
          rawInput: { path: params.path },
          content: [{ type: 'diff', path: params.path, oldText: params.oldText, newText: params.newText }]
        }
      }
    } as never,
    false,
    params.turnId
  )
}

function emitCodexChanges(params: {
  itemId: string
  turnId: string
  changes: unknown[]
}) {
  const session = codexSession(params.turnId)
  codex.observe('emp-chat', session, 'item/started', {
    item: { id: params.itemId, type: 'fileChange', status: 'inProgress', changes: params.changes }
  })
  codex.observe('emp-chat', session, 'item/completed', {
    item: { id: params.itemId, type: 'fileChange', status: 'completed', changes: params.changes }
  })
}

async function runViaCliHost(args: Record<string, unknown>, extra: {
  actsForOwner?: boolean
  interactionMode?: 'default' | 'plan' | 'ask'
  readOnlyMode?: 'look-around' | 'reply-only' | null
  turnId?: string
} = {}) {
  return runEmployeeTool(
    {
      runtime,
      collab: directCtx.pelagoDirectCollab!,
      readSessionActsForOwner: () => extra.actsForOwner ?? true,
      folderOf: async () => home
    },
    {
      bot,
      sessionId: 'emp-chat',
      permission: 'ask',
      actsForOwner: extra.actsForOwner ?? true,
      ...(extra.interactionMode ? { interactionMode: extra.interactionMode } : {}),
      ...(extra.readOnlyMode !== undefined ? { readOnlyMode: extra.readOnlyMode } : {}),
      ...(extra.turnId ? { turnId: extra.turnId } : {}),
      tool: 'undo_file_change',
      args,
      signal: new AbortController().signal
    }
  )
}

beforeEach(async () => {
  tempRoot = await realpath(await mkdtemp(join(tmpdir(), 'pelago-doc-undo-')))
  userData = join(tempRoot, '.orca')
  const appData = join(tempRoot, 'appdata')
  home = join(userData, 'bots', 'bot-1')
  sharedDir = join(userData, 'bots', '_shared', 'deliverables')
  await mkdir(home, { recursive: true })
  await mkdir(sharedDir, { recursive: true })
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
  initOrcaProfilePaths()

  store = PelagoOrgStore.open(join(userData, 'pelago-org.sqlite'))
  bot = {
    id: 'bot-1',
    name: 'Nora',
    folder: 'bot-1',
    folderWorkspaceId: 'bot-1',
    agent: 'antigravity',
    paused: false
  } as Bot
  prevSessionHost = getStructuredAgentSessionHost()
  setStructuredAgentSessionHost({
    deps: {
      store: {
        getConversation: (id: string) =>
          id === 'emp-chat' ? { location: { workspaceId: 'folder:bot-1' } } : undefined,
        getRecord: () => undefined
      }
    }
  } as never)
  const remote = inProcessPelagoOrg(() => store)
  runtime = {
    bots: {
      enabled: () => true,
      list: () => [bot],
      findBySessionId: (id: string) => (id === 'emp-chat' ? bot : null)
    },
    lookAround: {
      botOfLook: () => null,
      botOfTidyUp: () => null
    },
    pelagoOrg: {
      ...remote,
      recordAudit: (entry: Parameters<PelagoOrgStore['appendAudit']>[0]) => remote.appendAudit(entry),
      findActiveDelegationForSession: (sessionId: string) => remote.findActiveDelegationBySession(sessionId)
    },
    showManagedWorktree: async () => null
  } as unknown as OrcaRuntimeService

  const bridge = createPelagoDirectExecutionGovernanceBridge(runtime)
  directCtx = {
    sessionId: 'emp-chat',
    turnId: 'turn-1',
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
    writableAllowedDirs: [sharedDir],
    permissionMode: 'ask',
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
      ...(input.turnId ? { turnId: input.turnId } : {}),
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
  setStructuredAgentSessionHost(prevSessionHost)
  store?.dispose()
  if (prevAppEnv) {
    setAppEnvironment(prevAppEnv)
    initDataPath()
    initOrcaProfilePaths()
  } else {
    delete (globalThis as Record<symbol, unknown>)[Symbol.for('orca.host.appEnvironment')]
  }
  if (tempRoot) {
    await rm(tempRoot, { recursive: true, force: true })
  }
})

describe('3-engine end-to-end undo parity (Pelago Direct, Antigravity, Codex)', () => {
  it.each(['pelago-direct', 'antigravity', 'codex'] as const)(
    '%s: 3 consecutive edits in one owner turn undo cleanly in one call with identical wording & bytes',
    async (engine) => {
      const filePath = join(home, `memo-${engine}.txt`)
      await writeFile(filePath, 'v0 initial\n', 'utf8')

      if (engine === 'pelago-direct') {
        for (const content of ['v1\n', 'v2\n', 'v3\n']) {
          const out = await dispatchDirectToolCall(
            { callId: `d-${content}`, name: 'write_file', argsJson: JSON.stringify({ path: `memo-${engine}.txt`, content }) },
            { ...directCtx, turnId: 'turn-1' }
          )
          expect(out.kind === 'result' && out.part.kind === 'tool_result' && !out.part.isError).toBe(true)
        }
      } else if (engine === 'antigravity') {
        await writeFile(filePath, 'v1\n', 'utf8')
        emitAcpEdit({ callId: 'a1', turnId: 'turn-1', path: filePath, oldText: 'v0 initial\n', newText: 'v1\n' })
        await expect.poll(() => store.listFileAudits(10).length).toBe(1)
        await writeFile(filePath, 'v2\n', 'utf8')
        emitAcpEdit({ callId: 'a2', turnId: 'turn-1', path: filePath, oldText: 'v1\n', newText: 'v2\n' })
        await expect.poll(() => store.listFileAudits(10).length).toBe(2)
        await writeFile(filePath, 'v3\n', 'utf8')
        emitAcpEdit({ callId: 'a3', turnId: 'turn-1', path: filePath, oldText: 'v2\n', newText: 'v3\n' })
        await expect.poll(() => store.listFileAudits(10).length).toBe(3)
      } else {
        await writeFile(filePath, 'v1\n', 'utf8')
        emitCodexChanges({
          itemId: 'c1',
          turnId: 'turn-1',
          changes: [{ path: filePath, kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-v0 initial\n+v1\n' }]
        })
        await expect.poll(() => store.listFileAudits(10).length).toBe(1)
        await writeFile(filePath, 'v2\n', 'utf8')
        emitCodexChanges({
          itemId: 'c2',
          turnId: 'turn-1',
          changes: [{ path: filePath, kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-v1\n+v2\n' }]
        })
        await expect.poll(() => store.listFileAudits(10).length).toBe(2)
        await writeFile(filePath, 'v3\n', 'utf8')
        emitCodexChanges({
          itemId: 'c3',
          turnId: 'turn-1',
          changes: [{ path: filePath, kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-v2\n+v3\n' }]
        })
        await expect.poll(() => store.listFileAudits(10).length).toBe(3)
      }

      const undo =
        engine === 'pelago-direct'
          ? await dispatchDirectToolCall(
              { callId: 'd-undo', name: 'undo_file_change', argsJson: JSON.stringify({ path: `memo-${engine}.txt` }) },
              { ...directCtx, turnId: 'turn-2' }
            ).then((out) =>
              out.kind === 'result' && out.part.kind === 'tool_result'
                ? { text: out.part.text, isError: out.part.isError === true }
                : { text: '', isError: true }
            )
          : await runViaCliHost({ path: filePath }, { turnId: 'turn-2' })

      expect(undo.isError).toBe(false)
      expect(undo.text).toMatch(/Restored/i)
      expect(undo.text).toMatch(/3 changes/)
      expect(await readFile(filePath, 'utf8')).toBe('v0 initial\n')
    }
  )

  it('undoes a Codex rename/move from the new path in one call (removes dest and restores src bytes)', async () => {
    const srcPath = join(home, 'before-move.txt')
    const destPath = join(home, 'after-move.txt')
    await writeFile(destPath, 'header\nmoved content\n', 'utf8')
    emitCodexChanges({
      itemId: 'c-move',
      turnId: 'turn-move-1',
      changes: [
        {
          path: srcPath,
          kind: { type: 'update', move_path: destPath },
          diff: `@@ -1,2 +1,2 @@\n header\n-original content\n+moved content\n\n\nMoved to: ${destPath}`
        }
      ]
    })
    await expect.poll(() => store.listFileAudits(10).length).toBe(2)

    const res = await runViaCliHost({ path: destPath }, { turnId: 'turn-move-2' })
    expect(res.isError).toBe(false)
    expect(await exists(destPath)).toBe(false)
    expect(await readFile(srcPath, 'utf8')).toBe('header\noriginal content\n')
  })

  it('also undoes a Codex rename/move when called with the original (deleted) source path', async () => {
    const srcPath = join(home, 'orig-name.txt')
    const destPath = join(home, 'renamed-name.txt')
    await writeFile(destPath, 'line 1\nnew line\n', 'utf8')
    emitCodexChanges({
      itemId: 'c-move-2',
      turnId: 'turn-move-src',
      changes: [
        {
          path: srcPath,
          kind: { type: 'update', move_path: destPath },
          diff: `@@ -1,2 +1,2 @@\n line 1\n-old line\n+new line\n\n\nMoved to: ${destPath}`
        }
      ]
    })
    await expect.poll(() => store.listFileAudits(10).length).toBe(2)

    const res = await runViaCliHost({ path: srcPath }, { turnId: 'turn-move-src-undo' })
    expect(res.isError).toBe(false)
    expect(await exists(destPath)).toBe(false)
    expect(await readFile(srcPath, 'utf8')).toBe('line 1\nold line\n')
  })

  it('refuses CLI undo in plan mode, ask mode, and external triggers identically to Pelago Direct', async () => {
    const filePath = join(home, 'guard.txt')
    await writeFile(filePath, 'v0', 'utf8')
    await dispatchDirectToolCall(
      { callId: 'w1', name: 'write_file', argsJson: JSON.stringify({ path: 'guard.txt', content: 'v1' }) },
      directCtx
    )

    expect((await runViaCliHost({ path: filePath }, { interactionMode: 'plan' })).isError).toBe(true)
    expect((await runViaCliHost({ path: filePath }, { interactionMode: 'ask' })).isError).toBe(true)
    expect((await runViaCliHost({ path: filePath }, { actsForOwner: false })).isError).toBe(true)
    expect(await readFile(filePath, 'utf8')).toBe('v1')

    // RPC look-around guard rejects undo_file_change in look-around and tidy-up runs
    const lookRuntime = {
      lookAround: {
        botOfLook: (id: string) => (id === 'look-1' ? 'bot-1' : null),
        botOfTidyUp: (id: string) => (id === 'tidy-1' ? 'bot-1' : null)
      }
    }
    expect(() =>
      assertLookAroundMayCall(
        lookRuntime,
        { method: PELAGO_EMPLOYEE_TOOL_RUN_METHOD, orchestrationCompatibilityEvidence: { agentSessionId: 'look-1' } },
        undefined,
        { tool: 'undo_file_change', args: { path: filePath } }
      )
    ).toThrow()
    expect(() =>
      assertLookAroundMayCall(
        lookRuntime,
        { method: PELAGO_EMPLOYEE_TOOL_RUN_METHOD, orchestrationCompatibilityEvidence: { agentSessionId: 'tidy-1' } },
        undefined,
        { tool: 'undo_file_change', args: { path: filePath } }
      )
    ).toThrow()
  })
})

describe('CLI `pelago bot doc undo` handler, flags, help, --json, and command allowlist', () => {
  it('maps --file, --steps, --list, --even-if-changed to bots.employeeTool.run with undo_file_change', async () => {
    const call = vi.fn().mockResolvedValue({
      ok: true,
      result: { text: 'Restored report.docx to its 14:05 version.', isError: false }
    })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      await PELAGO_EMPLOYEE_TOOL_HANDLERS['bot doc undo']!({
        client: { call } as never,
        cwd: home,
        json: false,
        flags: new Map<string, string | boolean>([
          ['file', '项目 报告/report.docx'],
          ['steps', '2'],
          ['even-if-changed', true]
        ])
      })
      expect(call).toHaveBeenCalledWith(
        PELAGO_EMPLOYEE_TOOL_RUN_METHOD,
        expect.objectContaining({
          tool: 'undo_file_change',
          args: {
            path: resolve(home, '项目 报告/report.docx'),
            steps: 2,
            even_if_changed: true
          }
        }),
        expect.any(Object)
      )
      expect(logSpy).toHaveBeenCalledWith('Restored report.docx to its 14:05 version.')
    } finally {
      logSpy.mockRestore()
    }
  })

  it('supports --list and --json output and rejects missing --file or non-integer --steps', async () => {
    const call = vi.fn().mockResolvedValue({
      ok: true,
      result: { text: '1. [14:05] Nora - Updated a.txt (10 B)', isError: false }
    })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      await PELAGO_EMPLOYEE_TOOL_HANDLERS['bot doc undo']!({
        client: { call } as never,
        cwd: home,
        json: true,
        flags: new Map<string, string | boolean>([
          ['file', 'a.txt'],
          ['list', true]
        ])
      })
      expect(call).toHaveBeenCalledWith(
        PELAGO_EMPLOYEE_TOOL_RUN_METHOD,
        expect.objectContaining({
          tool: 'undo_file_change',
          args: { path: resolve(home, 'a.txt'), list: true }
        }),
        expect.any(Object)
      )
      const printed = JSON.parse(String(logSpy.mock.calls[0]?.[0]))
      expect(printed.result.text).toContain('Nora')

      await expect(
        PELAGO_EMPLOYEE_TOOL_HANDLERS['bot doc undo']!({
          client: { call } as never,
          cwd: home,
          json: false,
          flags: new Map()
        })
      ).rejects.toThrow(/--file/)

      await expect(
        PELAGO_EMPLOYEE_TOOL_HANDLERS['bot doc undo']!({
          client: { call } as never,
          cwd: home,
          json: false,
          flags: new Map<string, string | boolean>([
            ['file', 'a.txt'],
            ['steps', 'abc']
          ])
        })
      ).rejects.toThrow(/whole number/)
    } finally {
      logSpy.mockRestore()
    }
  })

  it('renders help for `pelago bot doc undo` and passes employee tool command allowlist with Chinese & spaces', () => {
    const help = formatHelp(COMMAND_SPECS, ['bot', 'doc', 'undo'])
    expect(help).toContain('pelago bot doc undo')
    expect(help).toContain('--file')
    expect(help).toContain('--steps')
    expect(help).toContain('--list')
    expect(help).toContain('--even-if-changed')

    expect(isEmployeeToolCommand('pelago bot doc undo --file "年度 报告/Q4 汇总.docx"')).toBe(true)
    expect(isEmployeeToolCommand('pelago bot doc undo --file "draft.md" --steps 2 --json')).toBe(true)
    expect(isEmployeeToolCommand('pelago bot doc undo --file "draft.md" --list')).toBe(true)
    expect(isEmployeeToolCommand('pelago bot doc undo --file "draft.md" --even-if-changed')).toBe(true)
    expect(isEmployeeToolCommand('pelago bot doc undo --file "draft.md"; rm -rf .')).toBe(false)
  })
})

describe('files made together', () => {
  const run = async (turnId: string, name: string, args: Record<string, unknown>): Promise<string> => {
    const collab = {
      ...directCtx.pelagoDirectCollab,
      filesMadeTogether: (input: Parameters<typeof filesMadeTogetherNote>[1]) =>
        filesMadeTogetherNote(runtime.pelagoOrg as never, input)
    } as never
    const out = await dispatchDirectToolCall(
      { callId: `${turnId}-${name}-${JSON.stringify(args)}`, name, argsJson: JSON.stringify(args) },
      { ...directCtx, turnId, pelagoDirectCollab: collab }
    )
    return out.kind === 'result' && out.part.kind === 'tool_result' ? out.part.text : ''
  }

  it('a change in one names the others that were not changed, until each was looked at', async () => {
    await run('turn-0', 'write_file', { path: '别的事.txt', content: 'x' })
    await run('turn-1', 'write_file', { path: '清单.txt', content: '椅子 40 把' })
    await run('turn-1', 'write_file', { path: '流程.txt', content: '40 人，4 组' })
    const last = await run('turn-1', 'write_file', { path: '通知.txt', content: '预计 40 人' })
    expect(last).not.toContain('Made together')

    const first = await run('turn-2', 'write_file', { path: '清单.txt', content: '椅子 60 把' })
    expect(first).toContain('not changed in this turn: ')
    expect(first).toContain('流程.txt')
    expect(first).toContain('通知.txt')
    expect(first).not.toContain('别的事.txt')
    const second = await run('turn-2', 'edit_file', { path: '流程.txt', old_text: '40 人', new_text: '60 人' })
    expect(second).toContain('not changed in this turn: "通知.txt"')
    // Said once: the next change of the same files does not say it again.
    expect(await run('turn-2', 'edit_file', { path: '流程.txt', old_text: '4 组', new_text: '6 组' })).not.toContain('Made together')
    expect(await run('turn-2', 'write_file', { path: '通知.txt', content: '预计 60 人' })).not.toContain('Made together')

    // Pelago looked into these files itself and named what is off: the turn that puts it right is not told to look again.
    noteFilesLookedInto(directCtx.sessionId)
    expect(await run('turn-3', 'edit_file', { path: '通知.txt', old_text: '60 人', new_text: '61 人' })).not.toContain('Made together')
    expect(await run('turn-3', 'edit_file', { path: '通知.txt', old_text: '61 人', new_text: '62 人' })).not.toContain('Made together')
    expect(await run('turn-4', 'edit_file', { path: '通知.txt', old_text: '62 人', new_text: '63 人' })).toContain('Made together')
  })
})
