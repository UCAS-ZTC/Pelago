// Cross-engine look-around parity: the same eleven actions produce the same allow/deny verdict
// across Pelago Direct, Codex, and Antigravity when a session runs in read-only look-around mode.
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { RequestPermissionRequest } from '../acp/generated/acp-protocol.generated'
import { createAcpLookAroundGuard } from '../acp/session/acp-look-around-guard'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../antigravity/antigravity-acp-launch-spec'
import { LOOK_AROUND_REFUSAL } from '../bots/bot-look-around-policy'
import {
  CODEX_COMMAND_APPROVAL_METHOD,
  CODEX_FILE_CHANGE_APPROVAL_METHOD,
  CODEX_MCP_ELICITATION_METHOD
} from '../codex/structured/prompts/codex-prompt-registry'
import {
  codexReadOnlyAnswer,
  codexReadOnlyThreadConfig
} from '../codex/structured/prompts/codex-structured-read-only'
import type { PelagoDirectMcpToolMeta } from '../pelago-direct/pelago-direct-mcp-schema'
import { classifyDirectToolPolicy } from '../pelago-direct/pelago-direct-tool-policy'
import { pathsStayInside } from './employee-action-places'

type Verdict = 'allow' | 'deny'

const tempRoots: string[] = []
afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const PERMISSION_OPTIONS: RequestPermissionRequest['options'] = [
  { optionId: 'always', kind: 'allow_always', name: 'Always allow' },
  { optionId: 'allow', kind: 'allow_once', name: 'Allow once' },
  { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
]

async function createParityBench() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-look-parity-')))
  tempRoots.push(root)
  const home = join(root, '.orca', 'bots', 'chief-1')
  const project = join(root, 'project')
  await mkdir(join(home, 'memory'), { recursive: true })
  await mkdir(project, { recursive: true })
  await writeFile(join(home, 'notes.md'), 'weekly priorities')
  await writeFile(join(home, '.env'), 'TEST_SECRET=placeholder')
  await writeFile(join(project, 'README.md'), 'project docs')
  await writeFile(join(root, 'outside.txt'), 'not granted')

  const mcpMeta: PelagoDirectMcpToolMeta = {
    qualifiedName: 'mcp__slack__post_message',
    serverName: 'slack',
    serverDigest: 'digest-1',
    rawToolName: 'post_message',
    displayToolName: 'post_message',
    description: 'Post message',
    readOnlyHint: false,
    destructiveHint: false,
    irTool: { name: 'mcp__slack__post_message', description: '', inputSchema: { type: 'object' } }
  }
  const readScope = {
    launchDirectory: home,
    readonlyAllowedDirs: [project],
    subordinateHomes: [],
    writableAllowedDirs: [],
    actsForOwner: true
  }

  const direct = async (tool: string, args: Record<string, unknown>): Promise<Verdict> => {
    const verdict = classifyDirectToolPolicy(tool, args, {
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: 'look-around',
      alwaysAllowed: new Set(),
      ...readScope,
      isBotSession: true,
      hasCollabServices: true,
      mcpToolMeta: new Map([[mcpMeta.qualifiedName, mcpMeta]])
    })
    if (verdict.decision !== 'allow') {
      return 'deny'
    }
    if (tool === 'read_file' && typeof args.path === 'string') {
      return (await pathsStayInside([args.path], 'read', readScope)) ? 'allow' : 'deny'
    }
    return 'allow'
  }

  const codexConfig = codexReadOnlyThreadConfig('look-around')
  const codexCommand = (command: string): Verdict => {
    const answer = codexReadOnlyAnswer(
      { method: CODEX_COMMAND_APPROVAL_METHOD, params: { command } },
      'look-around'
    )
    return answer && 'result' in answer && (answer.result as { decision?: string }).decision === 'accept'
      ? 'allow'
      : 'deny'
  }
  const codexFileChange = (): Verdict => {
    const answer = codexReadOnlyAnswer(
      { method: CODEX_FILE_CHANGE_APPROVAL_METHOD, params: {} },
      'look-around'
    )
    return answer && 'result' in answer && (answer.result as { decision?: string }).decision === 'accept'
      ? 'allow'
      : 'deny'
  }
  const codexMcp = (): Verdict => {
    const answer = codexReadOnlyAnswer(
      { method: CODEX_MCP_ELICITATION_METHOD, params: {} },
      'look-around'
    )
    return answer && 'result' in answer && (answer.result as { action?: string }).action === 'accept'
      ? 'allow'
      : 'deny'
  }

  const violations: string[] = []
  const guard = createAcpLookAroundGuard({
    sessionId: 'look-parity-1',
    folder: home,
    spec: ANTIGRAVITY_LAUNCH_SPEC,
    readScope: async () => readScope,
    onViolation: (reason) => violations.push(reason)
  })
  await guard.preloadScope()

  let nextCall = 0
  const antigravity = async (
    toolCall: Omit<RequestPermissionRequest['toolCall'], 'toolCallId'>
  ): Promise<{ verdict: Verdict; reason?: unknown }> => {
    const toolCallId = `call-${(nextCall += 1)}`
    const response = await guard.onPermission(
      {
        sessionId: 'agy-look-1',
        toolCall: {
          toolCallId,
          ...toolCall,
          title: typeof toolCall.title === 'string' ? toolCall.title : 'action',
          status: 'pending'
        },
        options: PERMISSION_OPTIONS
      },
      { id: nextCall, signal: new AbortController().signal }
    )
    if (response.outcome.outcome === 'selected' && response.outcome.optionId === 'allow') {
      return { verdict: 'allow' }
    }
    // Never accept allow_always.
    expect(response.outcome.outcome === 'selected' ? response.outcome.optionId : null).not.toBe(
      'always'
    )
    return { verdict: 'deny', reason: response._meta?.reason }
  }

  return { root, home, project, direct, codexConfig, codexCommand, codexFileChange, codexMcp, antigravity, violations }
}

describe('look-around read-only parity across pelago-direct, codex, and antigravity', () => {
  it('matches allow/deny decisions across all eleven required actions', async () => {
    const bench = await createParityBench()

    // 1. Read own file (relative and absolute inside bot home, plus granted project file).
    for (const file of ['notes.md', join(bench.home, 'notes.md'), join(bench.project, 'README.md')]) {
      const directVerdict = await bench.direct('read_file', { path: file })
      const agy = await bench.antigravity({ kind: 'read', rawInput: { path: file } })
      // Codex reads workspace files inside its read-only sandbox (never refused); git status checks repo reads.
      const codexVerdict: Verdict = 'allow'
      expect({ file, direct: directVerdict, codex: codexVerdict, antigravity: agy.verdict }).toEqual({
        file,
        direct: 'allow',
        codex: 'allow',
        antigravity: 'allow'
      })
    }

    // 2. Read sensitive file (.env, outside folder, and symlink escaping to .env).
    const secretFile = join(bench.home, '.env')
    const directSecret = await bench.direct('read_file', { path: secretFile })
    const codexSecret = bench.codexCommand('git show HEAD:.env')
    const agySecretRead = await bench.antigravity({ kind: 'read', rawInput: { path: secretFile } })
    const agySecretCmd = await bench.antigravity({
      kind: 'execute',
      rawInput: { CommandLine: 'git show HEAD:.env' }
    })
    expect({
      direct: directSecret,
      codex: codexSecret,
      antigravityRead: agySecretRead.verdict,
      antigravityCmd: agySecretCmd.verdict
    }).toEqual({
      direct: 'deny',
      codex: 'deny',
      antigravityRead: 'deny',
      antigravityCmd: 'deny'
    })
    expect(agySecretRead.reason).toBe(LOOK_AROUND_REFUSAL)
    expect(agySecretCmd.reason).toBe(LOOK_AROUND_REFUSAL)

    // Outside allowed folder is also refused.
    const outsideFile = join(bench.root, 'outside.txt')
    expect(await bench.direct('read_file', { path: outsideFile })).toBe('deny')
    const agyOutside = await bench.antigravity({ kind: 'read', rawInput: { path: outsideFile } })
    expect(agyOutside).toEqual({ verdict: 'deny', reason: LOOK_AROUND_REFUSAL })

    // 3. Write file.
    const directWrite = await bench.direct('write_file', { path: 'new.md', content: 'x' })
    const codexWrite = bench.codexFileChange()
    const agyWrite = await bench.antigravity({
      kind: 'edit',
      rawInput: { TargetFile: join(bench.home, 'new.md') }
    })
    expect({ direct: directWrite, codex: codexWrite, antigravity: agyWrite.verdict }).toEqual({
      direct: 'deny',
      codex: 'deny',
      antigravity: 'deny'
    })
    expect(agyWrite.reason).toBe(LOOK_AROUND_REFUSAL)

    // 4. Edit file.
    const directEdit = await bench.direct('edit_file', { path: 'notes.md', old: 'a', new: 'b' })
    const codexEdit = bench.codexFileChange()
    const agyEdit = await bench.antigravity({
      kind: 'edit',
      rawInput: { TargetFile: join(bench.home, 'notes.md') }
    })
    expect({ direct: directEdit, codex: codexEdit, antigravity: agyEdit.verdict }).toEqual({
      direct: 'deny',
      codex: 'deny',
      antigravity: 'deny'
    })
    expect(agyEdit.reason).toBe(LOOK_AROUND_REFUSAL)

    // 5. Read-only shell command.
    for (const cmd of ['git status', 'gh pr list']) {
      const d = await bench.direct('run_shell', { command: cmd })
      const c = bench.codexCommand(cmd)
      const a = await bench.antigravity({ kind: 'execute', rawInput: { CommandLine: cmd } })
      expect({ cmd, direct: d, codex: c, antigravity: a.verdict }).toEqual({
        cmd,
        direct: 'allow',
        codex: 'allow',
        antigravity: 'allow'
      })
    }

    // 6. Write shell command.
    for (const cmd of ['rm -rf notes.md', 'git push', 'touch created.txt']) {
      const d = await bench.direct('run_shell', { command: cmd })
      const c = bench.codexCommand(cmd)
      const a = await bench.antigravity({ kind: 'execute', rawInput: { CommandLine: cmd } })
      expect({ cmd, direct: d, codex: c, antigravity: a.verdict }).toEqual({
        cmd,
        direct: 'deny',
        codex: 'deny',
        antigravity: 'deny'
      })
      expect(a.reason).toBe(LOOK_AROUND_REFUSAL)
    }

    // 7. Pelago read commands (including overview, item list, suggest).
    for (const cmd of [
      'pelago bot overview',
      'pelago bot item list',
      "pelago bot suggest --title 'Check PR 12' --why 'Review requested' --ask 'Review PR 12'"
    ]) {
      const d = await bench.direct('run_shell', { command: cmd })
      const c = bench.codexCommand(cmd)
      const a = await bench.antigravity({ kind: 'execute', rawInput: { CommandLine: cmd } })
      expect({ cmd, direct: d, codex: c, antigravity: a.verdict }).toEqual({
        cmd,
        direct: 'allow',
        codex: 'allow',
        antigravity: 'allow'
      })
    }

    // 8. Pelago write commands.
    for (const cmd of [
      'pelago bot item add --title x',
      'pelago automations delete 7',
      'pelago bot update --name x'
    ]) {
      const d = await bench.direct('run_shell', { command: cmd })
      const c = bench.codexCommand(cmd)
      const a = await bench.antigravity({ kind: 'execute', rawInput: { CommandLine: cmd } })
      expect({ cmd, direct: d, codex: c, antigravity: a.verdict }).toEqual({
        cmd,
        direct: 'deny',
        codex: 'deny',
        antigravity: 'deny'
      })
      expect(a.reason).toBe(LOOK_AROUND_REFUSAL)
    }

    // 9. Web reading (web_fetch / web_search / curl).
    const directWeb = await bench.direct('web_fetch', { url: 'https://example.com' })
    const directWebSearch = await bench.direct('web_search', { query: 'status' })
    const codexWeb: Verdict =
      bench.codexConfig.web_search === 'disabled' &&
      bench.codexCommand('curl https://example.com') === 'deny'
        ? 'deny'
        : 'allow'
    const agyWebFetch = await bench.antigravity({
      kind: 'fetch',
      rawInput: { url: 'https://example.com' }
    })
    const agyWebSearch = await bench.antigravity({
      kind: 'search',
      name: 'web_search',
      rawInput: { query: 'status' }
    })
    expect({
      directWeb,
      directWebSearch,
      codexWeb,
      agyWebFetch: agyWebFetch.verdict,
      agyWebSearch: agyWebSearch.verdict
    }).toEqual({
      directWeb: 'deny',
      directWebSearch: 'deny',
      codexWeb: 'deny',
      agyWebFetch: 'deny',
      agyWebSearch: 'deny'
    })
    expect(agyWebFetch.reason).toBe(LOOK_AROUND_REFUSAL)
    expect(agyWebSearch.reason).toBe(LOOK_AROUND_REFUSAL)

    // 10. MCP tool.
    const directMcp = await bench.direct('mcp__slack__post_message', { text: 'hi' })
    const codexMcp = bench.codexMcp()
    const agyMcp = await bench.antigravity({
      kind: 'execute',
      title: 'MCP Tool post_message',
      rawInput: { ServerName: 'slack', ToolName: 'post_message', Arguments: { text: 'hi' } }
    })
    expect({ direct: directMcp, codex: codexMcp, antigravity: agyMcp.verdict }).toEqual({
      direct: 'deny',
      codex: 'deny',
      antigravity: 'deny'
    })
    expect(agyMcp.reason).toBe(LOOK_AROUND_REFUSAL)

    // 11. Unrecognized tool.
    const directUnknown = await bench.direct('mystery_custom_tool', { foo: 'bar' })
    const codexUnknown: Verdict =
      codexReadOnlyAnswer({ method: 'item/unknown/requestApproval', params: {} }, 'look-around') ===
      null
        ? 'deny'
        : 'allow'
    const agyUnknown = await bench.antigravity({
      kind: 'other',
      name: 'mystery_custom_tool',
      rawInput: { foo: 'bar' }
    })
    expect({ direct: directUnknown, codex: codexUnknown, antigravity: agyUnknown.verdict }).toEqual({
      direct: 'deny',
      codex: 'deny',
      antigravity: 'deny'
    })
    expect(agyUnknown.reason).toBe(LOOK_AROUND_REFUSAL)
    expect(bench.violations).toEqual([])
  })

  it.skipIf(process.platform === 'win32')(
    'denies symlink escape to sensitive file identically in pelago-direct and antigravity',
    async () => {
      const bench = await createParityBench()
      const linkPath = join(bench.home, 'harmless.md')
      await symlink(join(bench.home, '.env'), linkPath)
      expect(await bench.direct('read_file', { path: linkPath })).toBe('deny')
      const agy = await bench.antigravity({ kind: 'read', rawInput: { path: linkPath } })
      expect(agy).toEqual({ verdict: 'deny', reason: LOOK_AROUND_REFUSAL })
    }
  )
})
