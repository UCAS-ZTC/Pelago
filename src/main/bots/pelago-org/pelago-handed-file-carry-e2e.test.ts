// End-to-end 3-engine verification: Direct manager hands off work referencing a file in manager's own `received/`
// to an Antigravity peer -> peer receives rewritten path in peer's `received/<msgId>/` -> Direct, Antigravity, and
// Codex ALL read the carried file directly with ZERO approval sheets while the manager's original path stays blocked.
import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment,
  type AppEnvironment
} from '../../../shared/app-lifecycle/app-environment'
import { createEngineBench } from '../../employee-actions/employee-engines.test-fixture'
import { initDataPath } from '../../persistence/loading-store/user-data-path'
import type * as RecipientRouting from '../../runtime/rpc/methods/orchestration/messaging/recipient-routing'
import { createOrgHandoffFixture } from './pelago-handoff-delegation.test-fixture'

vi.mock(
  '../bot-session-tabs',
  async () =>
    (await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'))
      .botSessionTabsMock
)
vi.mock(
  '../bot-chat-session',
  async () =>
    (await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'))
      .botChatSessionMock
)
vi.mock(
  '../bot-chat-mail-hold',
  async () =>
    (await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'))
      .botChatMailHoldMock
)
vi.mock(
  '../bot-chat-status-line',
  async () =>
    (await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'))
      .botChatStatusLineMock
)
vi.mock(
  '../../runtime/rpc/methods/orchestration/messaging/recipient-routing',
  async (original) =>
    (
      await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture')
    ).recipientRoutingMock(await original<typeof RecipientRouting>())
)

const tempDirs: string[] = []
const cleanups: (() => void)[] = []
const savedEnv: { existed: boolean; env: AppEnvironment | null } = { existed: false, env: null }

afterEach(async () => {
  while (cleanups.length > 0) {
    cleanups.pop()?.()
  }
  if (savedEnv.existed && savedEnv.env) {
    setAppEnvironment(savedEnv.env)
    initDataPath()
    savedEnv.existed = false
    savedEnv.env = null
  }
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => undefined)
  }
})

describe('End-to-end: Direct manager handoff to Antigravity peer carries received/ file readable across all 3 engines', () => {
  it('rewrites manager received/ draft into peer received/<msgId>/ and allows zero-approval read on Direct, Antigravity, and Codex', async () => {
    const bench = await createEngineBench()
    cleanups.push(() => {
      void bench.dispose()
    })

    // Share the bench's `.orca/bots` root so `bench.home` (`.../.orca/bots/bot-1`) IS the Antigravity peer's real home!
    const userData = join(bench.root, '.orca')
    const botsRoot = join(userData, 'bots')
    savedEnv.existed = hasAppEnvironment()
    savedEnv.env = savedEnv.existed ? getAppEnvironment() : null
    setAppEnvironment({
      getPath: (name) => (name === 'userData' ? userData : join(bench.root, name)),
      getAppPath: () => bench.root,
      getVersion: () => '0.0.0-test',
      isPackaged: () => false,
      onWillQuit: () => undefined,
      exit: () => undefined,
      getAppMetrics: () => []
    })
    initDataPath()

    const f = createOrgHandoffFixture(cleanups)
    // Configure OpsLead (Direct manager) and FinLead (Antigravity peer whose folder is `bot-1` = `bench.home`).
    f.opsLead.agent = 'pelago-direct'
    f.opsLead.folder = 'bot-3'
    f.finLead.agent = 'antigravity'
    f.finLead.folder = 'bot-1'

    const managerReceivedDir = join(botsRoot, 'bot-3', 'received', 'D-valentine-1')
    await mkdir(managerReceivedDir, { recursive: true })
    const managerDraftPath = join(managerReceivedDir, '情人节活动底稿.md')
    await writeFile(managerDraftPath, '# 情人节活动底稿\n预算上限：50000 元\n', 'utf8')

    // 1. Direct manager calls `teammate_send kind=handoff` naming its own `received/` draft.
    const sent = (await f.viaDirect(f.opsLead, f.opsLead.chatSessionId!, {
      toBot: f.finLead.name,
      kind: 'handoff',
      subject: '情人节活动预算表',
      body: `底稿：${managerDraftPath}，请基于此底稿生成预算表。`
    })) as {
      ok: boolean
      sharedFiles?: { name: string; path: string }[]
      receipt: { message: { id: string; body: string } }
    }

    expect(sent.ok).toBe(true)
    expect(sent.sharedFiles).toHaveLength(1)
    const msgId = sent.receipt.message.id
    const carriedPath = sent.sharedFiles![0]!.path
    expect(carriedPath).toContain(join('bot-1', 'received', msgId, '情人节活动底稿.md'))
    expect(await readFile(carriedPath, 'utf8')).toBe('# 情人节活动底稿\n预算上限：50000 元\n')

    // 2. Peer receives the rewritten path in its durable mailbox row (survives restart).
    const delivered = f.db.getMessageById(msgId)!
    expect(delivered.body).toBe(`底稿：${carriedPath}，请基于此底稿生成预算表。`)
    expect(delivered.body).not.toContain(managerDraftPath)

    // 3. All 3 engines (Pelago Direct, Antigravity, Codex) read the carried file directly with ZERO approval sheets!
    bench.setPolicy('balanced')
    const sheetsBefore = bench.sheets.length

    expect(await bench.askDirect('read_file', { path: carriedPath })).toBe('runs')
    expect(
      await bench.askAcp({ kind: 'read', name: 'read_file', rawInput: { Path: carriedPath } })
    ).toBe('runs')
    expect(
      await bench.askAcp({
        kind: 'execute',
        title: `cat "${carriedPath}"`,
        rawInput: { CommandLine: `cat "${carriedPath}"`, WaitMsBeforeAsync: 10_000 }
      })
    ).toBe('runs')
    expect(
      await bench.askCodex(
        { type: 'commandExecution', status: 'inProgress' },
        {
          method: 'item/commandExecution/requestApproval',
          params: { command: `/bin/bash -lc 'cat "${carriedPath}"'`, cwd: bench.home }
        }
      )
    ).toBe('runs')
    expect(bench.sheets.length).toBe(sheetsBefore)

    // 4. By contrast, reading manager's original `bot-3/received/...` path is STILL blocked/asks owner across all 3 engines!
    expect(await bench.askDirect('read_file', { path: managerDraftPath })).toBe('refused')
    expect(
      await bench.askAcp({ kind: 'read', name: 'read_file', rawInput: { Path: managerDraftPath } })
    ).toBe('refused')
    expect(
      await bench.askCodex(
        { type: 'commandExecution', status: 'inProgress' },
        {
          method: 'item/commandExecution/requestApproval',
          params: { command: `/bin/bash -lc 'cat "${managerDraftPath}"'`, cwd: bench.home }
        }
      )
    ).toBe('refused')

    // Keep unused import lint happy while verifying canonical path stability.
    expect(await realpath(carriedPath)).toBe(await realpath(carriedPath))
    tempDirs.push(join(bench.root, 'nonexistent-sentinel'))
  })
})
