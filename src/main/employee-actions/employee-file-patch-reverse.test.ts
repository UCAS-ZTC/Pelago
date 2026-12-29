import { describe, expect, it } from 'vitest'
import {
  recoverFromAcpDiff,
  recoverFromCodexAdd,
  recoverFromCodexDelete,
  recoverFromCodexUpdate
} from './employee-file-diff-recover'
import { reverseUnifiedPatch } from './employee-file-patch-reverse'

const LIMIT = 2 * 1024 * 1024

describe('reverseUnifiedPatch', () => {
  it('reverses single-hunk, multi-hunk, and zero-context patches exactly', () => {
    const before = 'line1\nline2\nline3\nline4\nline5\nline6\n'
    const after = 'line1\nLINE2\nline3\nline4\ninserted\nline6\n'
    const patch = [
      '@@ -1,6 +1,6 @@',
      ' line1',
      '-line2',
      '+LINE2',
      ' line3',
      ' line4',
      '-line5',
      '+inserted',
      ' line6',
      ''
    ].join('\n')
    const res = reverseUnifiedPatch(Buffer.from(after, 'utf8'), patch, LIMIT)
    expect(res).toEqual({ kind: 'bytes', bytes: Buffer.from(before, 'utf8') })

    const zeroCtxAfter = 'a\nc\nd\n'
    const zeroCtxPatch = '@@ -2,1 +1,0 @@\n-b\n@@ -3,0 +3,1 @@\n+d\n'
    const res2 = reverseUnifiedPatch(Buffer.from(zeroCtxAfter, 'utf8'), zeroCtxPatch, LIMIT)
    expect(res2).toEqual({ kind: 'bytes', bytes: Buffer.from('a\nb\nc\n', 'utf8') })
  })

  it('preserves trailing-newline transitions accurately', () => {
    // Removed trailing newline on EOF.
    const r1 = reverseUnifiedPatch(
      Buffer.from('a\nb', 'utf8'),
      '@@ -1,2 +1,2 @@\n a\n-b\n+b\n\\ No newline at end of file\n',
      LIMIT
    )
    expect(r1).toEqual({ kind: 'bytes', bytes: Buffer.from('a\nb\n', 'utf8') })

    // Added trailing newline on EOF.
    const r2 = reverseUnifiedPatch(
      Buffer.from('a\nb\n', 'utf8'),
      '@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+b\n',
      LIMIT
    )
    expect(r2).toEqual({ kind: 'bytes', bytes: Buffer.from('a\nb', 'utf8') })

    // Neither had trailing newline.
    const r3 = reverseUnifiedPatch(
      Buffer.from('new', 'utf8'),
      '@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n\\ No newline at end of file\n',
      LIMIT
    )
    expect(r3).toEqual({ kind: 'bytes', bytes: Buffer.from('old', 'utf8') })
  })

  it('preserves UTF-8 BOM and consistent Windows CRLF endings', () => {
    const bom = Buffer.from([0xef, 0xbb, 0xbf])
    const live = Buffer.concat([bom, Buffer.from('alpha\r\nBETA\r\ngamma\r\n', 'utf8')])
    const patch = '@@ -1,3 +1,3 @@\n alpha\n-beta\n+BETA\n gamma\n'
    const res = reverseUnifiedPatch(live, patch, LIMIT)
    expect(res).toEqual({
      kind: 'bytes',
      bytes: Buffer.concat([bom, Buffer.from('alpha\r\nbeta\r\ngamma\r\n', 'utf8')])
    })
  })

  it('fails closed on mismatched live content, bad line counts, mixed EOL, binary, or oversized files', () => {
    expect(
      reverseUnifiedPatch(
        Buffer.from('different\n', 'utf8'),
        '@@ -1 +1 @@\n-old\n+expected\n',
        LIMIT
      )
    ).toMatchObject({ kind: 'irreversible', reason: 'diff_mismatch' })

    expect(
      reverseUnifiedPatch(
        Buffer.from('a\nb\n', 'utf8'),
        '@@ -1,2 +1,3 @@\n a\n+b\n',
        LIMIT
      )
    ).toMatchObject({ kind: 'irreversible', reason: 'diff_mismatch' })

    // Mixed CRLF/LF on disk refuses LF normalization guessing.
    expect(
      reverseUnifiedPatch(
        Buffer.from('a\r\nb\n', 'utf8'),
        '@@ -1,2 +1,2 @@\n a\n-old\n+b\n',
        LIMIT
      )
    ).toMatchObject({ kind: 'irreversible', reason: 'diff_mismatch' })

    // Binary file on disk or binary patch marker.
    expect(
      reverseUnifiedPatch(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]), '@@ -1 +1 @@\n-a\n+b\n', LIMIT)
    ).toMatchObject({ kind: 'irreversible', reason: 'not_text' })

    expect(
      reverseUnifiedPatch(Buffer.from('hello\n', 'utf8'), 'GIT binary patch\nliteral 4\n', LIMIT)
    ).toMatchObject({ kind: 'irreversible', reason: 'not_text' })

    // Exceeds maxBytes.
    expect(
      reverseUnifiedPatch(Buffer.from('hello\n', 'utf8'), '@@ -1 +1 @@\n-1234567890\n+hello\n', 8)
    ).toMatchObject({ kind: 'irreversible', reason: 'exceeds_max_bytes' })
  })
})

describe('ACP and Codex diff recovery helpers', () => {
  it('verifies ACP create, modify, delete, and rejects mismatched live content', () => {
    expect(
      recoverFromAcpDiff(
        { oldText: null, newText: 'created\n' },
        { kind: 'ok', bytes: Buffer.from('created\n', 'utf8') },
        false,
        LIMIT
      )
    ).toEqual({ kind: 'missing' })

    expect(
      recoverFromAcpDiff(
        { oldText: 'before\n', newText: 'after\n' },
        { kind: 'ok', bytes: Buffer.from('after\n', 'utf8') },
        false,
        LIMIT
      )
    ).toEqual({ kind: 'bytes', bytes: Buffer.from('before\n', 'utf8') })

    expect(
      recoverFromAcpDiff(
        { oldText: 'deleted content\n', newText: '' },
        { kind: 'missing' },
        true,
        LIMIT
      )
    ).toEqual({ kind: 'bytes', bytes: Buffer.from('deleted content\n', 'utf8') })

    expect(
      recoverFromAcpDiff(
        { oldText: 'before\n', newText: 'after\n' },
        { kind: 'ok', bytes: Buffer.from('tampered\n', 'utf8') },
        false,
        LIMIT
      )
    ).toMatchObject({ kind: 'irreversible', reason: 'diff_mismatch' })
  })

  it('verifies Codex add, delete, update and fails closed on empty delete diff or live mismatch', () => {
    expect(
      recoverFromCodexAdd('hello\r\nworld\r\n', { kind: 'ok', bytes: Buffer.from('hello\r\nworld\r\n') }, LIMIT)
    ).toEqual({ kind: 'missing' })

    expect(
      recoverFromCodexAdd('@@ -0,0 +1,2 @@\n+a\n+b\n', { kind: 'ok', bytes: Buffer.from('a\nb\n') }, LIMIT)
    ).toEqual({ kind: 'missing' })

    expect(
      recoverFromCodexAdd('wrong', { kind: 'ok', bytes: Buffer.from('actual') }, LIMIT)
    ).toMatchObject({ kind: 'irreversible', reason: 'diff_mismatch' })

    expect(recoverFromCodexDelete('gone', { kind: 'missing' }, LIMIT)).toEqual({
      kind: 'bytes',
      bytes: Buffer.from('gone', 'utf8')
    })

    // Empty delete diff fails closed so omitted binary diffs never restore a 0-byte file.
    expect(recoverFromCodexDelete('', { kind: 'missing' }, LIMIT)).toMatchObject({
      kind: 'irreversible',
      reason: 'not_seen_before'
    })

    expect(
      recoverFromCodexDelete('gone', { kind: 'ok', bytes: Buffer.from('still here') }, LIMIT)
    ).toMatchObject({ kind: 'irreversible', reason: 'diff_mismatch' })

    expect(
      recoverFromCodexUpdate('@@ -1 +1 @@\n-old\n+new\n', { kind: 'ok', bytes: Buffer.from('new\n') }, LIMIT)
    ).toEqual({ kind: 'bytes', bytes: Buffer.from('old\n', 'utf8') })
  })
})
