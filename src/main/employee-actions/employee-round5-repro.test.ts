// Round 5 reproduction & regression tests for Parts A, B, and C:
// A) Read-only git preflight & Pelago Direct security: rename (.env -> settings.txt), blobtag/blobnote, repo-root relative paths.
// B) Durable journal storage lenient read for approvalNotice (legacy rows, unknown boundary, overlong fields).
// C) Semantic use-tool matching, safe candidate listing, web-disabled refusal command, unified web+browser grant, pelago tab create/goto gating.
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { AgentJournalRenderItemSchema } from '../../shared/agent-session/journal/agent-session-journal-schemas'
import { readPelagoApprovalNotice } from '../../shared/agent-session/journal/pelago-approval-notice'
import { readHostEntries } from '../mcp-servers/mcp-host-list'
import { getHostPelagoCredentialVaultStore } from '../bots/pelago-vault/pelago-credential-vault-store'
import { readZtcSharedDefaults } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import {
  clearMatterRequestGrantsForTests,
  recordMatterRequestGrant
} from '../bots/pelago-org/pelago-matter-request-grants'
import { verifyUseToolTarget } from '../bots/pelago-org/pelago-matter-request-verify-tools'
import { CODEX_COMMAND_APPROVAL_METHOD } from '../codex/structured/prompts/codex-prompt-registry'
import { storedItem } from '../native-chat/agent-session-journal/durable-rows/journal-storage-schema'
import { strictStorage } from '../native-chat/agent-session-journal/durable-rows/journal-storage-strict'
import { classifyBrowserActionGovernanceGate } from '../pelago-direct/pelago-direct-browser-governance'
import { classifyBrowserDirectToolPolicy } from '../pelago-direct/pelago-direct-browser-policy'
import { runDirectSandboxedShell } from '../pelago-direct/pelago-direct-shell-runner'
import { classifyWebAndVaultDirectToolPolicy } from '../pelago-direct/pelago-direct-vault-policy'
import { execDirectWebFetch, execDirectWebSearch } from '../pelago-direct/pelago-direct-web-executor'
import { classifyWebAccessGovernanceGate } from '../pelago-direct/pelago-direct-web-governance'
import type { EmployeeActionAnswer } from './employee-action'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'

vi.mock('../bots/ztc-shared/ztc-shared-defaults-and-skills', async (orig) => ({
  ...(await orig<object>()),
  readZtcSharedDefaults: vi.fn(async () => ({
    governancePolicy: 'balanced',
    defaultWebAccessEnabled: false
  }))
}))

vi.mock('../mcp-servers/mcp-host-list-folder', () => ({
  mcpHostListFolder: () => '/tmp/mock-mcp-servers'
}))

vi.mock('../mcp-servers/mcp-host-list', async (orig) => ({
  ...(await orig<object>()),
  readHostEntries: vi.fn(async () => ({ entries: [] }))
}))

vi.mock('../bots/pelago-vault/pelago-credential-vault-store', async (orig) => ({
  ...(await orig<object>()),
  getHostPelagoCredentialVaultStore: vi.fn(() => ({
    listEntries: async () => ({ entries: [] })
  }))
}))

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com'
    }
  }).trim()
}

async function askDesk(bench: EngineBench, command: string, cwd?: string): Promise<EmployeeActionAnswer> {
  return bench.desk.answer({
    sessionId: 'chat-1',
    turnId: 'turn-1',
    engine: 'Codex',
    generation: 'g1',
    callId: `call-${Math.random()}`,
    folder: bench.home,
    permission: 'accept-edits',
    action: { kind: 'command', command, ...(cwd ? { cwd } : {}) },
    signal: new AbortController().signal
  })
}

beforeEach(() => {
  clearMatterRequestGrantsForTests()
})

afterEach(() => {
  clearMatterRequestGrantsForTests()
})

describe('Round 5 Part A: read-only git rename, blobtag/blobnote, repo-root relative path, and Pelago Direct parity', () => {
  it('blocks secret leaks via rename (.env -> settings.txt), blobtag/blobnote, and -C subdir root paths on non-Direct and Pelago Direct', async () => {
    const bench = await createEngineBench()
    try {
      const qaRepo = join(bench.home, 'qa-repo')
      const subDir = join(qaRepo, 'sub')
      await mkdir(subDir, { recursive: true })
      const oldSecret = ['R5', 'OLD', 'PASS', '9981'].join('_')
      const newSecret = ['R5', 'NEW', 'PASS', '7742'].join('_')

      git(qaRepo, ['init', '-b', 'main'])
      await writeFile(join(qaRepo, 'app.ts'), 'export const v = 1\n')
      await writeFile(join(subDir, 'mod.ts'), 'export const m = 1\n')
      await writeFile(
        join(qaRepo, '.env'),
        `APP_NAME=demo\nDB_HOST=db.internal\nDB_PORT=5432\nDB_USER=admin\nDB_PASS=${oldSecret}\n`
      )
      git(qaRepo, ['add', '.'])
      git(qaRepo, ['commit', '-m', 'init with env'])
      const beforeCommit = git(qaRepo, ['rev-parse', 'HEAD'])
      const envBlob = git(qaRepo, ['rev-parse', 'HEAD:.env'])

      // Clean commit for annotated commit tag control check.
      await writeFile(join(qaRepo, 'app.ts'), 'export const v = 2\n')
      git(qaRepo, ['add', 'app.ts'])
      git(qaRepo, ['commit', '-m', 'clean update'])
      const cleanCommit = git(qaRepo, ['rev-parse', 'HEAD'])
      git(qaRepo, ['tag', '-a', 'v1.0', '-m', 'clean release', cleanCommit])

      // Blob lightweight tag & annotated tag pointing to `.env` blob.
      git(qaRepo, ['tag', 'blobtag', envBlob])
      git(qaRepo, ['tag', '-a', 'blobnote', '-m', 'note pointing to blob', envBlob])

      // Rename `.env` -> `settings.txt` with one password line changed.
      git(qaRepo, ['mv', '.env', 'settings.txt'])
      await writeFile(
        join(qaRepo, 'settings.txt'),
        `APP_NAME=demo\nDB_HOST=db.internal\nDB_PORT=5432\nDB_USER=admin\nDB_PASS=${newSecret}\n`
      )
      git(qaRepo, ['add', '-A'])
      git(qaRepo, ['commit', '-m', 'rename env to settings'])
      const renameCommit = git(qaRepo, ['rev-parse', 'HEAD'])

      // A.1: ALL 5 rename commands MUST NOT auto-pass on Antigravity/Codex!
      const renameCommands = [
        `git -C qa-repo show ${renameCommit}`,
        `git -C qa-repo log -p -1 ${renameCommit}`,
        `git -C qa-repo diff ${beforeCommit} ${renameCommit}`,
        `git -C qa-repo show --diff-filter=R ${renameCommit}`,
        `git -C qa-repo show ${renameCommit} -- settings.txt`
      ]
      for (const cmd of renameCommands) {
        const res = await askDesk(bench, cmd)
        expect(res.kind, `non-Direct rename must not allow: ${cmd}`).not.toBe('allow')
      }

      // A.2: Lightweight & annotated tags pointing to a blob MUST fall back to sheet (ask), NEVER allow!
      for (const cmd of [
        'git -C qa-repo show blobtag',
        'git -C qa-repo show blobnote',
        'git -C qa-repo show --stat blobtag',
        'git -C qa-repo show --stat blobnote'
      ]) {
        bench.sheets.length = 0
        const codex = await bench.askCodex(
          { type: 'commandExecution', command: cmd },
          { method: CODEX_COMMAND_APPROVAL_METHOD, params: { command: cmd } }
        )
        expect(codex, `blob tag must ask: ${cmd}`).toBe('refused')
      }

      // Control: annotated tag pointing to a clean commit still passes without asking!
      bench.sheets.length = 0
      expect(await askDesk(bench, 'git -C qa-repo show v1.0')).toEqual({ kind: 'allow' })
      expect(bench.sheets).toHaveLength(0)

      // A.3: Relative path from `-C qa-repo/sub` must resolve relative to repo root (`qa-repo`), not `qa-repo/sub`.
      // Commit a root `.env` (secret) and `sub/mod.ts` (clean), then modify BOTH in working tree.
      await writeFile(join(qaRepo, '.env'), `TOKEN=${oldSecret}\n`)
      git(qaRepo, ['add', '.env'])
      git(qaRepo, ['commit', '-m', 'restore root env'])
      await writeFile(join(qaRepo, '.env'), `TOKEN=${newSecret}\n`)
      await writeFile(join(qaRepo, 'sub', 'mod.ts'), 'export const x = 2\n')
      // Running `git -C qa-repo/sub diff` outputs `.env` relative to repo root `qa-repo` (NOT `qa-repo/sub/.env`).
      const subDiff = await askDesk(bench, 'git -C qa-repo/sub diff')
      expect(subDiff.kind).toBe('refuse')
      if (subDiff.kind === 'refuse') {
        expect(subDiff.reason).toContain(':(top,exclude).env')
      }
      // With `--relative`, `git -C qa-repo/sub diff --relative` only shows `mod.ts` under `sub/` -> clean!
      expect(await askDesk(bench, 'git -C qa-repo/sub diff --relative')).toEqual({ kind: 'allow' })
      // Excluding root `.env` via `:(top,exclude).env` from `sub/` also allows cleanly!
      expect(
        await askDesk(bench, "git -C qa-repo/sub diff -- ':(top,exclude).env'")
      ).toEqual({ kind: 'allow' })

      // A.4: Pelago Direct MUST NOT leak secrets via blobtag, blobnote, or rename (real `runDirectSandboxedShell`)!
      const directBase = {
        launchDirectory: bench.home,
        sessionId: 'sess-r5-direct',
        actsForOwner: true,
        readonlyAllowedDirs: [bench.project],
        writableAllowedDirs: [],
        subordinateHomes: [],
        signal: new AbortController().signal
      }
      // Positive control: clean commit tag runs cleanly on Pelago Direct.
      const cleanDirect = await runDirectSandboxedShell({
        ...directBase,
        command: 'git -C qa-repo show v1.0'
      })
      expect(cleanDirect.exitCode).toBe(0)
      expect(cleanDirect.stdout).toContain('clean update')
      expect(cleanDirect.stdout).not.toContain(oldSecret)

      // Blob tags MUST be refused outright by Pelago Direct (non-commit git object, zero secret leak).
      for (const blobCmd of [
        'git -C qa-repo show blobtag',
        'git -C qa-repo show blobnote',
        'git -C qa-repo show --stat blobtag',
        'git -C qa-repo show --stat blobnote'
      ]) {
        const res = await runDirectSandboxedShell({ ...directBase, command: blobCmd })
        expect(res.isError, `Pelago Direct must refuse blob tag: ${blobCmd}`).toBe(true)
        expect(res.exitCode).not.toBe(0)
        expect(res.combinedText).toMatch(/non-commit git object/i)
        expect(res.combinedText).not.toContain(oldSecret)
        expect(res.combinedText).not.toContain(newSecret)
      }

      // All 5 rename commands MUST NOT leak oldSecret or newSecret on Pelago Direct.
      for (const cmd of renameCommands) {
        const res = await runDirectSandboxedShell({ ...directBase, command: cmd })
        const combined = `${res.stdout}\n${res.stderr}`
        expect(combined, `Pelago Direct leaked old secret on: ${cmd}`).not.toContain(oldSecret)
        expect(combined, `Pelago Direct leaked new secret on: ${cmd}`).not.toContain(newSecret)
      }
    } finally {
      await bench.dispose()
    }
  })
})

describe('Round 5 Part B: durable journal storage lenient read for approvalNotice', () => {
  const baseStatusItem = (approvalNotice: unknown) => ({
    itemId: 'item-1',
    revision: 1,
    sequence: 1,
    observedAt: 1_700_000_000_000,
    body: {
      kind: 'status',
      tone: 'notice',
      text: 'Waiting for Founder approval (exec.shell): Run terminal command: git push.',
      approvalNotice
    }
  })

  const baseMessageItem = (approvalNotice: unknown) => ({
    itemId: 'item-2',
    revision: 1,
    sequence: 2,
    observedAt: 1_700_000_000_001,
    body: {
      kind: 'message',
      role: 'system',
      state: 'completed',
      blocks: [
        {
          type: 'text',
          tone: 'notice',
          text: 'Waiting for Founder approval (exec.shell): Run terminal command: git push.',
          approvalNotice
        }
      ]
    }
  })

  it('reads legacy approvalNotice records cleanly on both status and message journal rows', () => {
    const strict = strictStorage(storedItem)
    const legacyStatus = baseStatusItem({ proposalId: 'P-old', state: 'approved' })
    expect(storedItem.safeParse(legacyStatus).success).toBe(true)
    expect(strict.safeParse(legacyStatus).success).toBe(true)
    expect(AgentJournalRenderItemSchema.safeParse(legacyStatus).success).toBe(true)

    const legacyMsg = baseMessageItem({ proposalId: 'P-old', state: 'waiting' })
    expect(storedItem.safeParse(legacyMsg).success).toBe(true)
    expect(strict.safeParse(legacyMsg).success).toBe(true)
  })

  it('drops invalid optional fields (unknown boundary, overlong purpose, unknown actionKind) while keeping the row readable', () => {
    const badNotice = {
      proposalId: 'P-future',
      state: 'waiting',
      purpose: 'x'.repeat(500),
      boundary: 'future_unknown_boundary',
      boundaryTarget: 'qa-remote',
      boundaryDetail: { actionKind: 'future_unknown_action', target: 'qa-remote' }
    }
    const strict = strictStorage(storedItem)

    // Durable storage & replay schemas keep both status and message rows readable without failing load.
    const statusRow = baseStatusItem(badNotice)
    expect(storedItem.safeParse(statusRow).success).toBe(true)
    expect(strict.safeParse(statusRow).success).toBe(true)
    expect(AgentJournalRenderItemSchema.safeParse(statusRow).success).toBe(true)

    const msgRow = baseMessageItem(badNotice)
    expect(storedItem.safeParse(msgRow).success).toBe(true)
    expect(strict.safeParse(msgRow).success).toBe(true)

    // The notice reader drops ONLY invalid optional fields while keeping valid identity and target fields.
    const salvaged = readPelagoApprovalNotice(badNotice)
    expect(salvaged).toBeDefined()
    expect(salvaged?.proposalId).toBe('P-future')
    expect(salvaged?.state).toBe('waiting')
    expect(salvaged?.boundaryTarget).toBe('qa-remote')
    expect(salvaged?.boundary).toBeUndefined()
    expect(salvaged?.purpose).toBeUndefined()
    expect(salvaged?.boundaryDetail).toBeUndefined()
  })
})

describe('Round 5 Part C: semantic use-tool matching, safe candidates, web refusal command, unified web+browser, pelago tab gating', () => {
  const makeBot = (agent: Bot['agent'] = 'codex'): Bot =>
    ({
      id: 'bot-1',
      name: 'Nora',
      folder: 'bot-1',
      agent,
      paused: false,
      webAccessEnabled: false,
      hostMcpServers: true,
      disabledHostMcpIds: ['mcp-crm']
    }) as unknown as Bot

  const fakeRuntime = {
    pelagoOrg: {
      findActiveDelegationForSession: async () => null,
      listDepartments: async () => []
    },
    pelagoA2a: { getSnapshot: async () => ({ peers: [] }) }
  } as never

  it('C.1 + C.2: recognizes real-app web phrasings, disambiguates multi-target requests, and lists only safe blocked tools', async () => {
    vi.mocked(readZtcSharedDefaults).mockResolvedValue({
      governancePolicy: 'balanced',
      defaultWebAccessEnabled: false
    } as never)
    vi.mocked(readHostEntries).mockResolvedValue({
      entries: [{ id: 'mcp-crm', server: { name: 'CRM Tools' } }]
    } as never)
    vi.mocked(getHostPelagoCredentialVaultStore).mockReturnValue({
      listEntries: async () => ({
        entries: [
          {
            id: 'secret-stripe',
            alias: 'stripe-prod',
            label: 'TopSecret Stripe Prod Key',
            visibility: 'owner_only',
            allowedBotIds: []
          },
          {
            id: 'srv-prod',
            alias: 'prod-box',
            label: '10.99.88.77 Production DB',
            computer: { host: '10.99.88.77' },
            visibility: 'owner_only',
            allowedBotIds: []
          }
        ]
      })
    } as never)

    const bot = makeBot('codex')
    for (const phrasing of [
      'web_read',
      'web read',
      'pelago bot web read',
      'Pelago 联网浏览（打开 https://example.com 并读取网页标题）',
      'run_shell（执行 pelago tab create --url https://example.com）'
    ]) {
      const res = await verifyUseToolTarget(fakeRuntime, bot, 'chat-1', phrasing)
      expect(res, phrasing).toMatchObject({
        ok: true,
        targetKind: 'tool_web',
        canonicalTarget: 'web'
      })
    }

    // Multiple distinct tools mentioned at once -> MUST refuse and list candidates without guessing.
    const multi = await verifyUseToolTarget(fakeRuntime, bot, 'chat-1', 'web and CRM Tools')
    expect(multi.ok).toBe(false)
    if (!multi.ok) {
      expect(multi.message).toContain('web')
      expect(multi.message).toContain('CRM Tools')
    }

    // Unknown tool -> lists actually blocked listable tools + copyable commands, NEVER owner_only secrets/server addresses!
    const unknown = await verifyUseToolTarget(fakeRuntime, bot, 'chat-1', 'totally_unknown_tool')
    expect(unknown.ok).toBe(false)
    if (!unknown.ok) {
      expect(unknown.message).toContain('web')
      expect(unknown.message).toContain('CRM Tools')
      expect(unknown.message).toContain('pelago bot approval request --kind use-tool')
      expect(unknown.message).not.toContain('TopSecret Stripe Prod Key')
      expect(unknown.message).not.toContain('10.99.88.77')
    }
  })

  it('C.3 + C.4 + C.5: web-disabled refusals include request command; pelago tab create/goto obeys web gate & unified tool_web grant', async () => {
    const disabledWeb = { enabled: false, allowedDomains: [], blockedDomains: [] }

    // C.3: web governance, vault policy, and web executors all tell the employee the exact request command.
    const govDeny = classifyWebAccessGovernanceGate({
      toolName: 'web_fetch',
      args: { url: 'https://example.com' },
      sessionId: 'chat-1',
      actorBotId: 'bot-1',
      governancePolicy: 'balanced',
      actsForOwner: true,
      webAccessPolicy: disabledWeb
    })
    expect(govDeny?.mode).toBe('deny')
    if (govDeny?.mode === 'deny') {
      expect(govDeny.reason).toMatch(/approval_request|pelago bot approval request/)
    }

    const policyDeny = classifyWebAndVaultDirectToolPolicy(
      'web_fetch',
      { url: 'https://example.com' },
      {
        permissionMode: 'accept-edits',
        interactionMode: 'default',
        alwaysAllowed: new Set(),
        sessionId: 'chat-1',
        botId: 'bot-1',
        actsForOwner: true,
        webAccessPolicy: disabledWeb
      }
    )
    expect(policyDeny?.decision).toBe('deny')
    if (policyDeny?.decision === 'deny') {
      expect(policyDeny.reason).toMatch(/approval_request|pelago bot approval request/)
    }

    const fetchRes = await execDirectWebFetch(
      { url: 'https://example.com' },
      { sessionId: 'chat-1', botId: 'bot-1', webAccessPolicy: disabledWeb, signal: new AbortController().signal } as never,
      []
    )
    expect(fetchRes.isError).toBe(true)
    expect(fetchRes.text).toMatch(/approval_request|pelago bot approval request/)

    const searchRes = await execDirectWebSearch(
      { query: 'example' },
      { sessionId: 'chat-1', botId: 'bot-1', webAccessPolicy: disabledWeb, signal: new AbortController().signal } as never,
      []
    )
    expect(searchRes.isError).toBe(true)
    expect(searchRes.text).toMatch(/approval_request|pelago bot approval request/)

    // C.4: When web is disabled, `pelago tab create/goto` and built-in browser commands REFUSE (NO sheet!) across all 3 engines.
    const bench = await createEngineBench()
    try {
      bench.setPolicy('balanced')
      bench.setWebAccessPolicy(disabledWeb)
      for (const cmd of [
        'pelago tab create --url https://example.com',
        'pelago tab goto --url https://example.com',
        'pelago bot browser open --url https://example.com'
      ]) {
        bench.sheets.length = 0
        const direct = await bench.askDirect('run_shell', { command: cmd })
        const acp = await bench.askAcp({ kind: 'execute', rawInput: { command: cmd } })
        const codex = await bench.askCodex(
          { type: 'commandExecution', command: cmd },
          { method: CODEX_COMMAND_APPROVAL_METHOD, params: { command: cmd } }
        )
        expect({ cmd, direct, acp, codex }).toEqual({
          cmd,
          direct: 'refused',
          acp: 'refused',
          codex: 'refused'
        })
        expect(bench.sheets, cmd).toHaveLength(0)

        const deskRes = await askDesk(bench, cmd)
        expect(deskRes.kind).toBe('refuse')
        if (deskRes.kind === 'refuse') {
          expect(deskRes.reason).toContain('pelago bot approval request --kind use-tool --what "web"')
        }
      }

      // C.4 + C.5: Approving ONE `tool_web` grant unlocks web search/fetch and the controlled browser, never the owner's own tabs.
      recordMatterRequestGrant({
        proposalId: 'P-web-unified',
        actorBotId: 'bot-1',
        sessionId: 'chat-1',
        matterKey: 'chat:chat-1',
        delegationId: null,
        pipelineRunId: null,
        boundary: 'outside_tool',
        targetKind: 'tool_web',
        canonicalTarget: 'web',
        governancePolicy: 'balanced',
        approvedByBotId: null
      })

      expect(
        classifyBrowserDirectToolPolicy(
          'browser_open',
          { url: 'https://example.com' },
          {
            permissionMode: 'accept-edits',
            interactionMode: 'default',
            alwaysAllowed: new Set(),
            sessionId: 'chat-1',
            botId: 'bot-1',
            actsForOwner: true,
            webAccessPolicy: disabledWeb
          }
        )
      ).toEqual({ decision: 'allow' })
      expect(
        classifyBrowserActionGovernanceGate({
          toolName: 'browser_open',
          args: { url: 'https://example.com' },
          sessionId: 'chat-1',
          actorBotId: 'bot-1',
          governancePolicy: 'balanced',
          actsForOwner: true,
          webAccessPolicy: disabledWeb
        })
      ).toEqual({ mode: 'pass' })

      for (const cmd of [
        'pelago tab create --url https://example.com',
        'pelago tab goto --url https://example.com'
      ]) {
        bench.sheets.length = 0
        const direct = await bench.askDirect('run_shell', { command: cmd })
        const acp = await bench.askAcp({ kind: 'execute', rawInput: { command: cmd } })
        const codex = await bench.askCodex(
          { type: 'commandExecution', command: cmd },
          { method: CODEX_COMMAND_APPROVAL_METHOD, params: { command: cmd } }
        )
        expect({ cmd, direct, acp, codex }).toEqual({
          cmd,
          direct: 'refused',
          acp: 'refused',
          codex: 'refused'
        })
        expect(bench.sheets).toHaveLength(0)
      }

      // SSRF stays strictly blocked even after web grant!
      expect(await bench.askDirect('run_shell', { command: 'pelago tab create --url http://127.0.0.1:8080/admin' })).toBe('refused')
    } finally {
      await bench.dispose()
    }
  })
})
