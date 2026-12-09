// Security-boundary & state-machine invariant tests for Pelago Direct sandbox, tools, prompts & loop.
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  AgentJournalItemBody,
  AgentJournalRenderItem
} from '../../shared/agent-session/journal/agent-session-journal-types'
import {
  decideAgentLaunchMode,
  downgradeAgentLaunchModeForHost
} from '../agent-launch/agent-launch-mode'
import type { ModelFabricStreamEvent } from '../model-fabric/model-fabric-stream-ir-types'
import { journalItemsToIrMessages } from './pelago-direct-journal-replay'
import {
  boundUtf8HeadTail,
  buildDirectJournalPayload,
  buildDirectLlmToolText,
  DIRECT_JOURNAL_CAP_BYTES,
  DIRECT_LLM_RESULT_BYTES,
  DIRECT_PREVIEW_BYTES,
  scrubDirectToolText
} from './pelago-direct-output-sanitizer'
import {
  PathSandboxError,
  resolveSandboxedDeletePath,
  resolveSandboxedReadPath,
  resolveSandboxedWritePath
} from './pelago-direct-path-sandbox'
import {
  buildDirectApprovalItem,
  PelagoDirectPromptRegistry
} from './pelago-direct-prompt-registry'
import { buildSealedDirectShellEnv, runDirectSandboxedShell } from './pelago-direct-shell-runner'
import { isAgentSessionProviderHandleLink } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { buildDirectProviderHandleLink } from './pelago-direct-session-turn'
import type { PelagoDirectEventSink } from './pelago-direct-stream-iteration'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'
import { executeDirectSandboxedTool } from './pelago-direct-tool-runner'
import { nativeChatPreferenceFor } from '../../shared/agent-launch/choices/structured-native-chat-launch-route'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { createStructuredAgentSessionOwnerProbe } from '../runtime/agent-session/ownership/structured-agent-session-owner-probe'
import { parsePelagoDirectModelOptionId } from './pelago-direct-model-catalog'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'

const tempDirs: string[] = []
async function makeSandbox(): Promise<{ root: string; sibling: string }> {
  const base = await mkdtemp(join(tmpdir(), 'pelago-direct-test-'))
  tempDirs.push(base)
  const root = join(base, 'repo')
  const sibling = join(base, 'repo2')
  await mkdir(root, { recursive: true })
  await mkdir(sibling, { recursive: true })
  return { root, sibling }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('pelago-direct path sandbox & file tools', () => {
  it('blocks traversal, sibling prefix, absolute outside, NUL/device, reserved names, and symlink escapes', async () => {
    const { root, sibling } = await makeSandbox()
    await writeFile(join(root, 'ok.txt'), 'hello\nworld\n', 'utf8')
    const outsideFile = join(sibling, 'secret.txt')
    await writeFile(outsideFile, 'outside', 'utf8')

    await expect(resolveSandboxedReadPath(root, '../repo2/secret.txt')).rejects.toThrow(
      PathSandboxError
    )
    await expect(resolveSandboxedReadPath(root, outsideFile)).rejects.toThrow(PathSandboxError)
    await expect(resolveSandboxedReadPath(root, 'ok.txt\u0000.png')).rejects.toThrow(
      PathSandboxError
    )
    await expect(resolveSandboxedReadPath(root, '\\\\.\\COM1')).rejects.toThrow(PathSandboxError)
    await expect(resolveSandboxedReadPath(root, '\\\\?\\C:\\Windows\\win.ini')).rejects.toThrow(
      PathSandboxError
    )
    await expect(resolveSandboxedReadPath(root, '//?/C:/Windows/win.ini')).rejects.toThrow(
      PathSandboxError
    )
    await expect(resolveSandboxedWritePath(root, 'ok.txt ')).rejects.toThrow(PathSandboxError)
    await expect(resolveSandboxedDeletePath(root, '.')).rejects.toThrow(PathSandboxError)
    await mkdir(join(root, 'subdir'))
    await expect(resolveSandboxedDeletePath(root, 'subdir')).rejects.toThrow(PathSandboxError)

    if (process.platform === 'win32') {
      await expect(resolveSandboxedWritePath(root, 'CON')).rejects.toThrow(PathSandboxError)
      await expect(resolveSandboxedWritePath(root, 'notes.md:ads')).rejects.toThrow(
        PathSandboxError
      )
      await expect(resolveSandboxedReadPath(root, 'ok.txt::$DATA')).rejects.toThrow(
        PathSandboxError
      )
      await expect(resolveSandboxedReadPath(root, `${root[0]}:ok.txt`)).rejects.toThrow(
        PathSandboxError
      )
      const otherDrive = root[0]?.toUpperCase() === 'Z' ? 'Y:\\outside.txt' : 'Z:\\outside.txt'
      await expect(resolveSandboxedReadPath(root, otherDrive)).rejects.toThrow(PathSandboxError)
    }

    const linkDir = join(root, 'escape-dir')
    let linked = false
    try {
      await symlink(sibling, linkDir, process.platform === 'win32' ? 'junction' : 'dir')
      linked = true
    } catch {
      linked = false
    }
    if (linked) {
      await expect(resolveSandboxedReadPath(root, 'escape-dir/secret.txt')).rejects.toThrow(
        PathSandboxError
      )
      await expect(resolveSandboxedWritePath(root, 'escape-dir/pwn.txt')).rejects.toThrow(
        PathSandboxError
      )
      await expect(resolveSandboxedDeletePath(root, 'escape-dir')).rejects.toThrow(PathSandboxError)
    }
  })

  it('executes write/edit/read/list/grep/delete within sandbox and emits unified diffs', async () => {
    const { root } = await makeSandbox()
    const ctx = { launchDirectory: root, sessionId: 's1' }
    const wrote = await executeDirectSandboxedTool(
      'write_file',
      { path: 'src/app.ts', content: 'const a = 1\nconst b = 1\n' },
      ctx
    )
    expect(wrote.isError).toBe(false)
    expect(wrote.diff?.path).toBe('src/app.ts')
    expect(wrote.diff?.patch).toContain('+const a = 1')

    const dup = await executeDirectSandboxedTool(
      'edit_file',
      { path: 'src/app.ts', old_text: '= 1', new_text: '= 2' },
      ctx
    )
    expect(dup.isError).toBe(true)

    const all = await executeDirectSandboxedTool(
      'edit_file',
      { path: 'src/app.ts', old_text: '= 1', new_text: '= 2', replace_all: true },
      ctx
    )
    expect(all.isError).toBe(false)
    expect(all.diff?.patch).toContain('-const a = 1')
    expect(all.diff?.patch).toContain('+const a = 2')

    const sliced = await executeDirectSandboxedTool(
      'read_file',
      { path: 'src/app.ts', start_line: 2, end_line: 2 },
      ctx
    )
    expect(sliced.text).toContain('2: const b = 2')

    const badRange = await executeDirectSandboxedTool(
      'read_file',
      { path: 'src/app.ts', start_line: 3, end_line: 1 },
      ctx
    )
    expect(badRange.isError).toBe(true)

    await writeFile(join(root, 'bin.dat'), Buffer.from([0x89, 0x50, 0x00, 0x47]))
    const bin = await executeDirectSandboxedTool('read_file', { path: 'bin.dat' }, ctx)
    expect(bin.isError).toBe(true)

    const listed = await executeDirectSandboxedTool('list_files', { query: 'app.ts' }, ctx)
    expect(listed.isError).toBe(false)
    expect(listed.text).toContain('src/app.ts')

    const hit = await executeDirectSandboxedTool(
      'grep',
      { pattern: 'const b = 2', path: 'src' },
      ctx
    )
    expect(hit.isError).toBe(false)
    expect(hit.text).toContain('src/app.ts:2:')

    const del = await executeDirectSandboxedTool('delete_file', { path: 'src/app.ts' }, ctx)
    expect(del.isError).toBe(false)
  })
})

describe('pelago-direct sanitizer, sealed shell env & policy matrix', () => {
  it('scrubs vault secrets & secret-like tokens while keeping benign env lines and bounding sizes', () => {
    const vaultSecret = 'pelago-vault-super-secret-98765'
    const input = [
      'APP_PORT=3000',
      'NODE_ENV=production',
      `raw=${vaultSecret}`,
      'url=https://api.example.com/v1?key=AIzaSySecretKeyValue123456789012345',
      'auth=Bearer sk-proj-abcdefghijklmnopqrstuv123456' // ztc-privacy-allow
    ].join('\n')
    const scrubbed = scrubDirectToolText(input, ['pelago-vault', vaultSecret])
    expect(scrubbed).toContain('APP_PORT=3000')
    expect(scrubbed).toContain('NODE_ENV=production')
    expect(scrubbed).not.toContain(vaultSecret)
    expect(scrubbed).not.toContain('98765')
    expect(scrubbed).not.toContain('AIzaSySecretKeyValue')
    expect(scrubbed).not.toContain('sk-proj-abcdefghijkl')
    expect(
      Buffer.byteLength(boundUtf8HeadTail('a'.repeat(500), 40).text, 'utf8')
    ).toBeLessThanOrEqual(40)
    expect(boundUtf8HeadTail('abc', Number.NaN).text).toBe('')

    const huge = 'x'.repeat(120 * 1024)
    const previewPayload = buildDirectJournalPayload(huge, [], { preview: true })
    expect(Buffer.byteLength(previewPayload.head, 'utf8')).toBeLessThanOrEqual(DIRECT_PREVIEW_BYTES)
    expect(previewPayload.truncated).toBe(true)
    const payload = buildDirectJournalPayload(huge)
    expect(Buffer.byteLength(payload.head, 'utf8')).toBeLessThanOrEqual(DIRECT_JOURNAL_CAP_BYTES)
    expect(payload.truncated).toBe(true)
    expect(payload.byteLength).toBe(120 * 1024)
    expect(payload.digest).toBeTruthy()
    expect(Buffer.byteLength(buildDirectLlmToolText(huge), 'utf8')).toBeLessThanOrEqual(
      DIRECT_LLM_RESULT_BYTES
    )
  })

  it('seals shell env against vendor keys & vault secrets in real process execution', async () => {
    const { root } = await makeSandbox()
    const secretVal = 'my-secret-byok-token-abc12345'
    const sealed = await buildSealedDirectShellEnv({
      sessionId: 's-env',
      baseEnv: {
        ...process.env,
        ANTHROPIC_API_KEY: 'sk-ant-should-not-leak',
        OPENAI_API_KEY: 'sk-openai-should-not-leak',
        PELAGO_MODEL_FABRIC_TOKEN: 'mf-token-should-not-leak',
        CUSTOM_ALIAS_VAR: secretVal,
        SAFE_MARKER: 'keep-me-42'
      },
      vaultSecrets: [secretVal]
    })
    expect(sealed.ANTHROPIC_API_KEY).toBeUndefined()
    expect(sealed.OPENAI_API_KEY).toBeUndefined()
    expect(sealed.PELAGO_MODEL_FABRIC_TOKEN).toBeUndefined()
    expect(sealed.CUSTOM_ALIAS_VAR).toBeUndefined()
    expect(sealed.SAFE_MARKER).toBe('keep-me-42')

    const cmd =
      process.platform === 'win32'
        ? 'Write-Output "S=$env:SAFE_MARKER|A=$env:ANTHROPIC_API_KEY|C=$env:CUSTOM_ALIAS_VAR"'
        : 'printf "S=%s|A=%s|C=%s" "$SAFE_MARKER" "$ANTHROPIC_API_KEY" "$CUSTOM_ALIAS_VAR"'
    const run = await runDirectSandboxedShell({
      launchDirectory: root,
      sessionId: 's-env',
      command: cmd,
      baseEnv: {
        ...process.env,
        ANTHROPIC_API_KEY: 'sk-ant-nope',
        CUSTOM_ALIAS_VAR: secretVal,
        SAFE_MARKER: 'ok7'
      },
      vaultSecrets: [secretVal]
    })
    expect(run.isError).toBe(false)
    expect(run.stdout).toContain('S=ok7|A=|C=')
    expect(run.combinedText).not.toContain(secretVal)
  })

  it('enforces reply-only, look-around, plan, ask, accept-edits, full-access and allow_always cache', () => {
    const empty = new Set<string>()
    expect(
      classifyDirectToolPolicy(
        'read_file',
        { path: 'a' },
        {
          permissionMode: 'full-access',
          interactionMode: 'default',
          readOnlyMode: 'reply-only',
          alwaysAllowed: empty
        }
      ).decision
    ).toBe('deny')
    expect(
      classifyDirectToolPolicy(
        'run_shell',
        { command: 'git status' },
        {
          permissionMode: 'ask',
          interactionMode: 'default',
          readOnlyMode: 'look-around',
          alwaysAllowed: empty
        }
      ).decision
    ).toBe('allow')
    expect(
      classifyDirectToolPolicy(
        'run_shell',
        { command: 'git push origin main' },
        {
          permissionMode: 'full-access',
          interactionMode: 'default',
          readOnlyMode: 'look-around',
          alwaysAllowed: empty
        }
      ).decision
    ).toBe('deny')
    expect(
      classifyDirectToolPolicy(
        'write_file',
        { path: 'a.ts' },
        {
          permissionMode: 'full-access',
          interactionMode: 'plan',
          readOnlyMode: null,
          alwaysAllowed: empty
        }
      ).decision
    ).toBe('deny')
    expect(
      classifyDirectToolPolicy(
        'ask_user_question',
        { question: 'Proceed?' },
        {
          permissionMode: 'ask',
          interactionMode: 'plan',
          readOnlyMode: null,
          alwaysAllowed: empty
        }
      ).decision
    ).toBe('allow')
    const askWrite = classifyDirectToolPolicy(
      'write_file',
      { path: 'a.ts' },
      {
        permissionMode: 'ask',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: empty
      }
    )
    expect(askWrite.decision).toBe('ask')
    if (askWrite.decision === 'ask') {
      const cached = new Set([askWrite.approvalKey])
      expect(
        classifyDirectToolPolicy(
          'write_file',
          { path: 'b.ts' },
          {
            permissionMode: 'ask',
            interactionMode: 'default',
            readOnlyMode: null,
            alwaysAllowed: cached
          }
        ).decision
      ).toBe('allow')
    }
    expect(
      classifyDirectToolPolicy(
        'edit_file',
        { path: 'a.ts' },
        {
          permissionMode: 'accept-edits',
          interactionMode: 'default',
          readOnlyMode: null,
          alwaysAllowed: empty
        }
      ).decision
    ).toBe('allow')
    expect(
      classifyDirectToolPolicy(
        'delete_file',
        { path: 'a.ts' },
        {
          permissionMode: 'accept-edits',
          interactionMode: 'default',
          readOnlyMode: null,
          alwaysAllowed: empty
        }
      ).decision
    ).toBe('ask')
    expect(
      classifyDirectToolPolicy(
        'run_shell',
        { command: 'git diff --no-index /etc/passwd /dev/null' },
        {
          permissionMode: 'full-access',
          interactionMode: 'default',
          readOnlyMode: 'look-around',
          alwaysAllowed: empty
        }
      ).decision
    ).toBe('deny')
    const askShell = classifyDirectToolPolicy(
      'run_shell',
      { command: 'git status' },
      {
        permissionMode: 'ask',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: empty
      }
    )
    expect(askShell.decision).toBe('ask')
    if (askShell.decision === 'ask') {
      expect(
        classifyDirectToolPolicy(
          'run_shell',
          { command: 'git status; rm -rf .' },
          {
            permissionMode: 'ask',
            interactionMode: 'default',
            readOnlyMode: null,
            alwaysAllowed: new Set([askShell.approvalKey])
          }
        ).decision
      ).toBe('ask')
    }
    expect(
      classifyDirectToolPolicy(
        'delete_file',
        { path: 'a.ts' },
        {
          permissionMode: 'full-access',
          interactionMode: 'default',
          readOnlyMode: null,
          alwaysAllowed: empty
        }
      ).decision
    ).toBe('allow')
  })
})

describe('pelago-direct prompt CAS, journal replay & turn loop', () => {
  it('omits subject on approval cards and enforces CAS claim/reject/cancel semantics', async () => {
    const card = buildDirectApprovalItem({ toolName: 'edit_file', title: 'Edit', detail: 'a.ts' })
    expect(card.subject).toBeUndefined()

    const reg = new PelagoDirectPromptRegistry()
    const w = reg.createApproval()
    reg.bindItem(w.requestId, 'item-1')

    const invalid = await reg.resolveByItemId(
      'item-1',
      { kind: 'option', optionId: 'bogus_opt' },
      async () => true
    )
    expect(invalid).toBe('invalid-response')
    const rejected = await reg.resolveByItemId(
      'item-1',
      { kind: 'option', optionId: 'allow_once' },
      async () => false
    )
    expect(rejected).toBe('commit-rejected')

    let release!: () => void
    const gate = new Promise<void>((r) => {
      release = r
    })
    const first = reg.resolveByItemId(
      'item-1',
      { kind: 'option', optionId: 'allow_once' },
      async () => {
        await gate
        return true
      }
    )
    // Cancelling mid-commit defers instead of splitting durable journal state and waiter outcome.
    reg.cancelAll()
    const second = await reg.resolveByItemId(
      'item-1',
      { kind: 'option', optionId: 'reject_once' },
      async () => true
    )
    expect(second).toBe('already-claimed')
    release()
    expect(await first).toBe('resolved')
    expect(await w.promise).toEqual({ kind: 'allow_once' })
  })

  it('replays paired tool calls, skips running calls, and trims oldest without orphan tool_result', () => {
    const mkItem = (seq: number, body: AgentJournalItemBody): AgentJournalRenderItem => ({
      itemId: `i-${seq}`,
      revision: 1,
      sequence: seq,
      observedAt: 1000 + seq,
      turnScope: { kind: 'turn', turnItemId: 't1' },
      body
    })
    const items: AgentJournalRenderItem[] = [
      mkItem(1, {
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'text', text: 'A'.repeat(200) }]
      }),
      mkItem(2, {
        kind: 'tool-call',
        name: 'read_file',
        callId: 'c1',
        input: { path: 'x' },
        state: 'completed',
        output: { head: 'B'.repeat(200), byteLength: 200, truncated: false, digest: 'd1' }
      }),
      mkItem(3, {
        kind: 'tool-call',
        name: 'read_file',
        callId: 'c2',
        input: { path: 'y' },
        state: 'running'
      }),
      mkItem(4, { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Latest q' }] }),
      mkItem(5, {
        kind: 'message',
        role: 'assistant',
        blocks: [{ type: 'text', text: 'Done' }],
        state: 'completed'
      })
    ]
    const full = journalItemsToIrMessages(items)
    expect(full.flatMap((m) => m.parts).some((p) => p.kind === 'tool_call' && p.id === 'c2')).toBe(
      false
    )
    const hugeArgs = journalItemsToIrMessages([
      mkItem(1, { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'write big' }] }),
      mkItem(2, {
        kind: 'tool-call',
        name: 'write_file',
        callId: 'c-big',
        input: { path: 'big.ts', content: 'z'.repeat(8192) },
        state: 'completed',
        output: { head: 'ok', byteLength: 2, truncated: false, digest: 'd2' }
      })
    ])
    const bigCall = hugeArgs.flatMap((m) => m.parts).find((p) => p.kind === 'tool_call')
    expect(bigCall?.kind === 'tool_call' && JSON.parse(bigCall.argsJson)).toMatchObject({
      path: 'big.ts',
      _truncated: true
    })
    const trimmed = journalItemsToIrMessages(items, { maxBytes: 180 })
    expect(trimmed[0]?.role).toBe('user')
    expect(trimmed[0]?.parts.some((p) => p.kind === 'tool_result')).toBe(false)
  })

  it('streams live text, pauses edit_file on approval card, emits diff, and honors pre-iteration budget lock', async () => {
    const { root } = await makeSandbox()
    await writeFile(join(root, 'note.txt'), 'old line\n', 'utf8')
    const recorded: { id: string; body: AgentJournalItemBody }[] = []
    let seq = 0
    const prompts = new PelagoDirectPromptRegistry()
    const sink: PelagoDirectEventSink = {
      appendItem: (_identity, body, _meta, onCommit) => {
        seq += 1
        const itemId = `item-${seq}`
        recorded.push({ id: itemId, body })
        onCommit?.(
          {
            itemId,
            revision: 1,
            sequence: seq,
            observedAt: 1000 + seq,
            turnScope: { kind: 'turn', turnItemId: 't1' },
            body
          },
          'e1'
        )
        if (body.kind === 'approval') {
          expect(body.subject).toBeUndefined()
          queueMicrotask(() => {
            void prompts.resolveByItemId(
              itemId,
              { kind: 'option', optionId: 'allow_once' },
              async () => true
            )
          })
        }
      },
      publish: () => ({ accepted: true }),
      bindLiveText: () => () => undefined,
      publishLiveText: () => ({ accepted: true })
    }

    let callNum = 0
    const mkStream = (events: ModelFabricStreamEvent[]) => ({
      providerId: 'openai-main',
      modelId: 'gpt-4.1-mini',
      protocol: 'openai-chat' as const,
      events: (async function* () {
        for (const ev of events) {
          yield ev
        }
      })(),
      getUsage: () => ({
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 0,
        cacheCreationTokens: 0
      })
    })

    const res = await runPelagoDirectTurnLoop({
      sessionId: 's-loop',
      agent: 'claude',
      launchDirectory: root,
      turnScope: { kind: 'turn', turnItemId: 't1' },
      selection: { providerId: 'openai-main', modelId: 'gpt-4.1-mini' },
      systemPrompts: ['You are helpful.'],
      history: [],
      userParts: [{ kind: 'text', text: 'Update note.txt' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts,
      sink,
      signal: new AbortController().signal,
      modelFabricService: {
        streamIr: async (_meta, ir) => {
          callNum += 1
          if (callNum === 1) {
            return mkStream([
              { kind: 'block_start', blockKey: 't0', blockKind: 'text' },
              { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Editing now.' },
              {
                kind: 'block_start',
                blockKey: 'c0',
                blockKind: 'tool_call',
                callId: 'call-1',
                name: 'edit_file'
              },
              {
                kind: 'block_stop',
                blockKey: 'c0',
                argsJson: JSON.stringify({
                  path: 'note.txt',
                  old_text: 'old line',
                  new_text: 'new line'
                })
              }
            ])
          }
          expect(ir.messages.at(-1)?.parts[0]).toMatchObject({
            kind: 'tool_result',
            callId: 'call-1',
            isError: false
          })
          return mkStream([
            { kind: 'block_delta', blockKey: 't1', deltaType: 'text', text: 'All updated!' }
          ])
        }
      }
    })

    expect(res.outcome).toBe('completed')
    expect(res.iterations).toBe(2)
    expect(res.executedModel).toBe('openai-main/gpt-4.1-mini')
    expect(await readFile(join(root, 'note.txt'), 'utf8')).toBe('new line\n')
    expect(recorded.some((r) => r.body.kind === 'diff' && r.body.path === 'note.txt')).toBe(true)
    expect(
      recorded.some(
        (r) =>
          r.body.kind === 'message' &&
          r.body.role === 'assistant' &&
          r.body.model === 'openai-main/gpt-4.1-mini'
      )
    ).toBe(true)

    let checks = 0
    const locked = await runPelagoDirectTurnLoop({
      sessionId: 's-lock',
      agent: 'claude',
      launchDirectory: root,
      turnScope: { kind: 'turn', turnItemId: 't2' },
      selection: { providerId: 'openai-main', modelId: 'gpt-4.1-mini' },
      systemPrompts: [],
      history: [],
      userParts: [{ kind: 'text', text: 'hi' }],
      permissionMode: 'full-access',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink,
      signal: new AbortController().signal,
      checkBudgetHardLocked: () => {
        checks += 1
        return checks === 1 ? 'Daily budget cap reached' : null
      },
      modelFabricService: {
        streamIr: async () => {
          throw new Error('must not call streamIr when budget hard-locked')
        }
      }
    })
    expect(locked.outcome).toBe('failed')
    expect(locked.iterations).toBe(0)
    expect(locked.errorMessage).toContain('Daily budget cap reached')
  })

  it('enforces inProcess owner-probe self-SIGKILL guard, first-slash model parsing & chat-only preference', async () => {
    expect(nativeChatPreferenceFor({ agentDefaultSurface: 'terminal' }, 'pelago-direct')).toBe(true)
    expect(
      nativeChatPreferenceFor(
        { agentDefaultSurface: 'terminal', nativeChatProviders: { 'pelago-direct': false } },
        'pelago-direct'
      )
    ).toBe(true)
    expect(parsePelagoDirectModelOptionId('openrouter/anthropic/claude-sonnet-4')).toEqual({
      providerId: 'openrouter',
      modelId: 'anthropic/claude-sonnet-4'
    })
    const loc = {
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      wslDistro: null,
      workspaceId: 'w1',
      workspaceKind: 'folder' as const
    }
    const probe = createStructuredAgentSessionOwnerProbe(LOCAL_EXECUTION_HOST_ID)
    const directRecovering = {
      sessionId: 's-pd',
      provider: 'pelago-direct',
      location: loc,
      lease: {
        ownerProcess: {
          pid: process.pid,
          hostId: LOCAL_EXECUTION_HOST_ID,
          spawnToken: 'tok',
          processStartTimeMs: null
        },
        reservedSpawnToken: null,
        claimStatus: 'live',
        handoffStage: 'recovering'
      }
    } as AgentSessionRecord
    expect(await probe(directRecovering)).toEqual({ outcome: 'exit-observed' })
    const directLive: AgentSessionRecord = {
      ...directRecovering,
      lease: { ...directRecovering.lease, handoffStage: null, unreconciled: false }
    }
    expect(await probe(directLive)).toEqual({
      outcome: 'identity-matched',
      matchedOn: ['held-child']
    })
    const directRemote: AgentSessionRecord = {
      ...directRecovering,
      sessionId: 's-pd-rem',
      location: { ...loc, executionHostId: 'runtime:other' },
      lease: {
        ...directRecovering.lease,
        handoffStage: null,
        ownerProcess: {
          pid: process.pid,
          hostId: 'runtime:other',
          spawnToken: 'tok',
          processStartTimeMs: null
        }
      }
    }
    expect((await probe(directRemote)).outcome).toBe('indeterminate')
    const regQ = new PelagoDirectPromptRegistry()
    const qw = regQ.createQuestion(undefined, {
      allowFreeText: true,
      optionLabels: new Map([['a', 'Alpha']])
    })
    regQ.bindItem(qw.requestId, 'q-item-1')
    expect(await regQ.dismissByItemId('q-item-1', async () => true)).toBe('resolved')
    expect(await qw.promise).toEqual({ kind: 'cancelled' })
    expect(parsePelagoDirectModelOptionId('@group/bad')).toBeNull()
    expect(parsePelagoDirectModelOptionId('pelago-group/smart-pool')).toEqual({
      providerId: 'pelago-group',
      modelId: 'smart-pool'
    })

    // Chained, wrapped, quoted, and attached git escapes must be denied in look-around; rev ranges stay allowed.
    const la = {
      permissionMode: 'ask' as const,
      interactionMode: 'default' as const,
      readOnlyMode: 'look-around' as const,
      alwaysAllowed: new Set<string>(),
      platform: 'linux' as const
    }
    for (const evil of [
      'orca bot list && git diff --no-index /etc/passwd /dev/null',
      "sh -c 'git diff --no-index /etc/passwd /dev/null'",
      "'git' diff --no-index /etc/passwd /dev/null",
      'git log -C/etc',
      'git diff foo/..',
      'git show HEAD:../secret',
      'git diff C:foo bar',
      'git diff \\\\server\\share\\x'
    ]) {
      expect(classifyDirectToolPolicy('run_shell', { command: evil }, la).decision).toBe('deny')
    }
    expect(classifyDirectToolPolicy('run_shell', { command: 'git diff main..HEAD' }, la)).toEqual({
      decision: 'allow'
    })

    // chatOnly agent must never downgrade to terminal mode or emit inverted error copy.
    expect(() =>
      decideAgentLaunchMode({
        placement: { agent: 'pelago-direct' },
        settings: {},
        surface: 'terminal'
      })
    ).toThrow(/chat-only/i)
    expect(() =>
      decideAgentLaunchMode({
        placement: { agent: 'pelago-direct', on: 'remote-box' },
        settings: {}
      })
    ).toThrow(/chat-only/i)
    expect(
      isAgentSessionProviderHandleLink(buildDirectProviderHandleLink('s-1', 1, null).link)
    ).toBe(true)
    expect(() =>
      downgradeAgentLaunchModeForHost(
        { mode: 'structured', preferred: 'structured', reason: 'user_default', detail: '' },
        null,
        undefined,
        { phase: 'created-workspace', agent: 'pelago-direct' }
      )
    ).toThrow(/chat-only/i)
  })
})
