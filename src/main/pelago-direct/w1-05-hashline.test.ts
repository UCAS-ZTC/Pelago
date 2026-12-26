// Comprehensive unit tests for W1-05: Hashline (`LINE#HASH| content`) anchored line editing & tool integration.
import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import {
  applyHashlineEdits,
  computeHashlineHash,
  formatHashlineLine,
  formatHashlineTag,
  formatHashlineText,
  parseHashlineAnchor
} from './pelago-direct-hashline'
import * as fileIo from './pelago-direct-file-io'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { PELAGO_DIRECT_TOOLS } from './pelago-direct-tool-definitions'
import { executeDirectSandboxedTool } from './pelago-direct-tool-runner'
import { prepareDirectTurnLoopState } from './pelago-direct-turn-loop-setup'
import { buildDirectTurnSystemPrompts } from './pelago-direct-turn-prompts'

const tempDirs: string[] = []

async function makeTempWs(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'pelago-w1-05-hashline-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('W1-05: Pure-Node Hashline LINE#HASH formatting, anchored edits, stale detection & bounded re-anchoring', () => {
  it('formats LINE#HASH| content tags deterministically and parses strict/copied anchors', () => {
    const hash = computeHashlineHash('const x = 1')
    expect(hash).toMatch(/^[0-9a-f]{2}$/)
    expect(formatHashlineTag(42, 'const x = 1')).toBe(`42#${hash}`)
    expect(formatHashlineLine(42, 'const x = 1')).toBe(`42#${hash}| const x = 1`)
    expect(formatHashlineText('a\nb', 10)).toBe(
      `10#${computeHashlineHash('a')}| a\n11#${computeHashlineHash('b')}| b`
    )
    expect(parseHashlineAnchor(`42#${hash.toUpperCase()}`)).toEqual({ line: 42, hash })
    expect(parseHashlineAnchor(`  >>> 42#${hash}| const x = 1`)).toEqual({ line: 42, hash })
    expect(() => parseHashlineAnchor('0#aa')).toThrow()
    expect(() => parseHashlineAnchor('not-a-tag')).toThrow()
  })

  it('applies replace, range replace, insert_after, and delete atomically bottom-up while preserving CRLF', () => {
    const src = ['const a = 1', 'const b = 2', 'const c = 3', 'const d = 4', 'const e = 5'].join('\r\n')
    const tag = (n: number, line: string) => formatHashlineTag(n, line)

    const res = applyHashlineEdits(src, [
      { op: 'replace', anchor: tag(1, 'const a = 1'), content: 'const a = 10' },
      { op: 'insert_after', anchor: tag(2, 'const b = 2'), content: 'const b2 = 22' },
      { op: 'delete', anchor: tag(4, 'const d = 4'), end_anchor: tag(5, 'const e = 5') }
    ])
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.appliedCount).toBe(3)
      expect(res.reanchored).toEqual([])
      expect(res.content).toBe(['const a = 10', 'const b = 2', 'const b2 = 22', 'const c = 3'].join('\r\n'))
    }
  })

  it('detects stale hashes optimistically and returns fresh >>> LINE#HASH| context without mutating', () => {
    const staleAnchor = formatHashlineTag(2, 'beta()')
    const mutatedFile = ['alpha()', 'betaChanged()', 'gamma()', 'delta()'].join('\n')

    const res = applyHashlineEdits(mutatedFile, [
      { op: 'replace', anchor: staleAnchor, content: 'betaNew()' }
    ])
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.mismatches[0]?.reason).toBe('stale')
      expect(res.errorText).toContain(`>>> 2#${computeHashlineHash('betaChanged()')}| betaChanged()`)
    }
  })

  it('re-anchors uniquely within bounded nearby window when lines shift, but rejects ambiguous duplicates safely', () => {
    const targetLine = 'export function uniqueTargetHandler() {'
    const originalAnchor = formatHashlineTag(3, targetLine)

    // 2 lines inserted above line 3 -> target shifted to line 5 (within default ±5 radius!)
    const shifted = [
      '// header 1',
      '// header 2',
      'const first = 1',
      'const second = 2',
      targetLine,
      '  return 42',
      '}'
    ].join('\n')

    const okShift = applyHashlineEdits(shifted, [
      { op: 'replace', anchor: originalAnchor, content: 'export function uniqueTargetHandler(): number {' }
    ])
    expect(okShift.ok).toBe(true)
    if (okShift.ok) {
      expect(okShift.reanchored).toEqual([{ from: originalAnchor, to: `5#${computeHashlineHash(targetLine)}` }])
      expect(okShift.content).toContain('export function uniqueTargetHandler(): number {')
    }

    // Ambiguous duplicate: TWO identical lines inside nearby window -> MUST reject safely!
    const dupLine = 'return null'
    const dupAnchor = formatHashlineTag(3, dupLine)
    const ambiguous = ['const x = 1', dupLine, 'const mid = 2', dupLine, 'const end = 3'].join('\n')
    const rejected = applyHashlineEdits(ambiguous, [
      { op: 'replace', anchor: dupAnchor, content: 'return undefined' }
    ])
    expect(rejected.ok).toBe(false)
    if (!rejected.ok) {
      expect(rejected.mismatches[0]?.reason).toBe('ambiguous')
      expect(rejected.mismatches[0]?.candidateLines).toEqual([2, 4])
      expect(rejected.errorText).toContain('ambiguous')
    }

    // Overlapping edit ranges are rejected atomically
    const lines = ['l1', 'l2', 'l3', 'l4'].join('\n')
    const overlap = applyHashlineEdits(lines, [
      { op: 'replace', anchor: formatHashlineTag(1, 'l1'), end_anchor: formatHashlineTag(3, 'l3'), content: 'x' },
      { op: 'delete', anchor: formatHashlineTag(2, 'l2') }
    ])
    expect(overlap.ok).toBe(false)
    if (!overlap.ok) {
      expect(overlap.errorText).toMatch(/overlapping/i)
    }
  })
})

describe('W1-05: Integration with read_file, edit_file, schemas & compact/local model guidance', () => {
  it('wires read_file(hashline: true) -> edit_file(hashline_edits) end-to-end with unified diff', async () => {
    const ws = await makeTempWs()
    const filePath = join(ws, 'sample.ts')
    await writeFile(filePath, 'const a = 1\nconst b = 2\nconst c = 3\n', 'utf8')

    // Tool definitions expose both hashline on read_file and hashline_edits on edit_file
    const readTool = PELAGO_DIRECT_TOOLS.find((t) => t.name === 'read_file')
    const editTool = PELAGO_DIRECT_TOOLS.find((t) => t.name === 'edit_file')
    expect((readTool?.inputSchema.properties as Record<string, unknown> | undefined)?.hashline).toBeDefined()
    expect((editTool?.inputSchema.properties as Record<string, unknown> | undefined)?.hashline_edits).toBeDefined()

    // Read with hashline: true
    const readRes = await executeDirectSandboxedTool(
      'read_file',
      { path: 'sample.ts', hashline: true },
      { launchDirectory: ws, sessionId: 'sess-hash-io' }
    )
    expect(readRes.isError).toBe(false)
    const bTag = formatHashlineTag(2, 'const b = 2')
    expect(readRes.text).toContain(`${bTag}| const b = 2`)

    // Standard read_file without hashline keeps classic `2: const b = 2` format
    const plainRead = await executeDirectSandboxedTool(
      'read_file',
      { path: 'sample.ts' },
      { launchDirectory: ws, sessionId: 'sess-hash-io' }
    )
    expect(plainRead.text).toContain('2: const b = 2')

    // Edit via hashline_edits (replace + insert_after)
    const editRes = await executeDirectSandboxedTool(
      'edit_file',
      {
        path: 'sample.ts',
        hashline_edits: [
          { op: 'replace', anchor: bTag, content: 'const b = 20' },
          { op: 'insert_after', anchor: formatHashlineTag(3, 'const c = 3'), content: 'const d = 4' }
        ]
      },
      { launchDirectory: ws, sessionId: 'sess-hash-io' }
    )
    expect(editRes.isError).toBe(false)
    expect(editRes.text).toContain('via hashline (2 edits)')
    expect(editRes.diff?.patch).toContain('-const b = 2')
    expect(editRes.diff?.patch).toContain('+const b = 20')

    const updated = await readFile(filePath, 'utf8')
    expect(updated).toBe('const a = 1\nconst b = 20\nconst c = 3\nconst d = 4\n')

    // Stale edit using old bTag fails cleanly without modifying disk
    const staleEdit = await executeDirectSandboxedTool(
      'edit_file',
      { path: 'sample.ts', hashline_edits: [{ op: 'replace', anchor: bTag, content: 'const b = 999' }] },
      { launchDirectory: ws, sessionId: 'sess-hash-io' }
    )
    expect(staleEdit.isError).toBe(true)
    expect(staleEdit.text).toContain('>>> ')
    expect(await readFile(filePath, 'utf8')).toBe(updated)
  })

  it('automatically enables Hashline editing guidance for compact, local Ollama, and small-context models', async () => {
    const compactPrompts = buildDirectTurnSystemPrompts({
      hasExposedMcp: false,
      liveStandingInstructions: null,
      compactMode: true
    })
    expect(compactPrompts.join('\n')).toContain('hashline: true')
    expect(compactPrompts.join('\n')).toContain('hashline_edits')

    const ollamaProvider: ModelFabricProvider = {
      id: 'ollama-local',
      label: 'Ollama Local',
      presetId: 'ollama',
      protocol: 'openai-chat',
      baseUrl: 'http://127.0.0.1:11434/v1',
      authHeaderMode: 'none',
      enabled: true,
      keys: [],
      models: [{ id: 'qwen2.5:7b', contextWindow: 16_384, supportsTools: true, enabled: true }],
      failover: { cooldownMs: 15_000, maxAttempts: 1 },
      createdAt: 1,
      updatedAt: 1
    }

    const prepared = await prepareDirectTurnLoopState(
      {
        sessionId: 'sess-ollama-hashline',
        agent: 'pelago-direct',
        launchDirectory: process.cwd(),
        turnScope: { kind: 'turn', turnItemId: 't-ol' },
        selection: { providerId: 'ollama-local', modelId: 'qwen2.5:7b' },
        policyVerified: true,
        systemPrompts: ['Base prompt'],
        history: [],
        userParts: [{ kind: 'text', text: 'Edit a file' }],
        permissionMode: 'ask',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: new Set(),
        prompts: new PelagoDirectPromptRegistry(),
        sink: {
          appendItem: vi.fn(),
          bindLiveText: vi.fn(),
          publishLiveText: vi.fn(),
          setContextUsage: vi.fn(),
          publish: vi.fn()
        },
        modelFabricService: {
          streamIr: vi.fn(),
          store: {
            listProviders: async () => ({ providers: [ollamaProvider], routeGroups: [], recoveredFromBackup: false })
          } as never
        },
        signal: new AbortController().signal
      },
      4
    )
    expect(prepared.ok).toBe(true)
    if (prepared.ok) {
      const system = prepared.state.buildSystemForState(false)
      expect(system.join('\n')).toContain('hashline: true')
      expect(system.join('\n')).toContain('hashline_edits')
    }
  })

  it('[P1-14] rejects insert_after overlapping replace/delete AND preserves input order for same-anchor insert_after batches', () => {
    const lines = ['l1', 'l2', 'l3', 'l4'].join('\n')
    const overlapReplace = applyHashlineEdits(lines, [
      { op: 'replace', anchor: formatHashlineTag(1, 'l1'), end_anchor: formatHashlineTag(3, 'l3'), content: 'replaced' },
      { op: 'insert_after', anchor: formatHashlineTag(2, 'l2'), content: 'should-reject' }
    ])
    expect(overlapReplace.ok).toBe(false)
    if (!overlapReplace.ok) {
      expect(overlapReplace.errorText).toMatch(/overlapping/i)
    }

    const overlapDelete = applyHashlineEdits(lines, [
      { op: 'delete', anchor: formatHashlineTag(1, 'l1'), end_anchor: formatHashlineTag(3, 'l3') },
      { op: 'insert_after', anchor: formatHashlineTag(3, 'l3'), content: 'should-reject' }
    ])
    expect(overlapDelete.ok).toBe(false)

    // Multiple insert_after edits on the SAME anchor preserve exact input order [A, B, C]
    const multiInsert = applyHashlineEdits(lines, [
      { op: 'insert_after', anchor: formatHashlineTag(2, 'l2'), content: 'A' },
      { op: 'insert_after', anchor: formatHashlineTag(2, 'l2'), content: 'B' },
      { op: 'insert_after', anchor: formatHashlineTag(2, 'l2'), content: 'C' }
    ])
    expect(multiInsert.ok).toBe(true)
    if (multiInsert.ok) {
      expect(multiInsert.content).toBe(['l1', 'l2', 'A', 'B', 'C', 'l3', 'l4'].join('\n'))
    }

    // Also preserves input order on final line without trailing newline
    const tailInsert = applyHashlineEdits('only', [
      { op: 'insert_after', anchor: formatHashlineTag(1, 'only'), content: 'first' },
      { op: 'insert_after', anchor: formatHashlineTag(1, 'only'), content: 'second' }
    ])
    expect(tailInsert.ok).toBe(true)
    if (tailInsert.ok) {
      expect(tailInsert.content).toBe('only\nfirst\nsecond')
    }
  })

  it('[P1-15 & P2-8] enforces write-path sandbox BEFORE reading, avoids double-read, and preserves UTF-8 BOM & mixed EOLs', async () => {
    const ws = await makeTempWs()
    await mkdir(join(ws, '.git'), { recursive: true })
    await writeFile(join(ws, '.git', 'config'), '[core]\n\tsecretMarker = DO_NOT_LEAK\n', 'utf8')
    await mkdir(join(ws, '.husky'), { recursive: true })
    await writeFile(join(ws, '.husky', 'pre-commit'), '#!/bin/sh\necho SECRET_HOOK\n', 'utf8')

    // Protected paths (.git/*, .husky/*) MUST fail write sandbox BEFORE reading — never leaking lines in mismatch!
    for (const protectedPath of ['.git/config', '.husky/pre-commit']) {
      const blocked = await executeDirectSandboxedTool(
        'edit_file',
        { path: protectedPath, hashline_edits: [{ op: 'replace', anchor: '1#00', content: 'pwn' }] },
        { launchDirectory: ws, sessionId: 'sess-hash-sec' }
      )
      expect(blocked.isError).toBe(true)
      expect(blocked.text).not.toContain('DO_NOT_LEAK')
      expect(blocked.text).not.toContain('SECRET_HOOK')
      expect(blocked.text).not.toContain('>>> ')
    }

    // Symlink target MUST be rejected before reading
    const realFile = join(ws, 'real.txt')
    await writeFile(realFile, 'real secret line\n', 'utf8')
    const linkFile = join(ws, 'link.txt')
    try {
      await symlink(realFile, linkFile)
      const linkEdit = await executeDirectSandboxedTool(
        'edit_file',
        { path: 'link.txt', hashline_edits: [{ op: 'replace', anchor: '1#00', content: 'x' }] },
        { launchDirectory: ws, sessionId: 'sess-hash-sec' }
      )
      expect(linkEdit.isError).toBe(true)
      expect(linkEdit.text).not.toContain('real secret line')
    } catch {
      // Symlink creation may require privilege on some Windows hosts.
    }

    // UTF-8 BOM + mixed EOL preservation + single read (no double read!)
    const bomMixedPath = join(ws, 'bom-mixed.ts')
    const rawMixed = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('const a = 1\nconst b = 2\r\nconst c = 3\nconst d = 4\n', 'utf8')
    ])
    await writeFile(bomMixedPath, rawMixed)

    const readRes = await executeDirectSandboxedTool(
      'read_file',
      { path: 'bom-mixed.ts', hashline: true },
      { launchDirectory: ws, sessionId: 'sess-hash-bom' }
    )
    expect(readRes.isError).toBe(false)
    const cTag = formatHashlineTag(3, 'const c = 3')
    expect(readRes.text).toContain(`${cTag}| const c = 3`)

    const readSpy = vi.spyOn(fileIo, 'readDirectRegularTextFileWithBytes')
    const editRes = await executeDirectSandboxedTool(
      'edit_file',
      { path: 'bom-mixed.ts', hashline_edits: [{ op: 'replace', anchor: cTag, content: 'const c = 30' }] },
      { launchDirectory: ws, sessionId: 'sess-hash-bom' }
    )
    expect(editRes.isError).toBe(false)
    // Strictly single file read (eliminated double read via readTextFile + writeTextFile)!
    expect(readSpy).toHaveBeenCalledTimes(1)
    readSpy.mockRestore()

    const diskBytes = await readFile(bomMixedPath)
    // UTF-8 BOM (EF BB BF) preserved intact!
    expect(diskBytes[0]).toBe(0xef)
    expect(diskBytes[1]).toBe(0xbb)
    expect(diskBytes[2]).toBe(0xbf)
    // Mixed EOLs preserved per-line: line 1 LF, line 2 CRLF, line 3 LF, line 4 LF!
    expect(diskBytes.subarray(3).toString('utf8')).toBe('const a = 1\nconst b = 2\r\nconst c = 30\nconst d = 4\n')
  })
})
