// Unit tests for Pelago Direct multimodal image-ref security/magic-byte verification & 0-token context compaction.
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { PELAGO_DIRECT_AGENT } from './pelago-direct-agent-definition'
import {
  detectImageMagicMime,
  hasDirectDispatchContent,
  resolveDirectUserMessageParts
} from './pelago-direct-attachments'
import {
  journalItemsToIrMessagesWithMeta,
  scrubReplayedIrMessages
} from './pelago-direct-journal-replay'

const TINY_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
])

const tempDirs: string[] = []
afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
})

describe('pelago-direct multimodal attachments & context compaction', () => {
  it('verifies PNG magic bytes, rejects fake text files renamed to .png, blocks SSRF URLs and external paths when actsForOwner=false', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'pelago-direct-ws-'))
    const outside = await mkdtemp(join(tmpdir(), 'pelago-direct-out-'))
    tempDirs.push(workspace, outside)

    const validPng = join(workspace, 'shot.png')
    const fakePng = join(workspace, 'fake.png')
    const outsidePng = join(outside, 'secret.png')
    await writeFile(validPng, TINY_PNG)
    await writeFile(fakePng, 'API_SECRET=not-a-real-png-header-at-all')
    await writeFile(outsidePng, TINY_PNG)

    expect(detectImageMagicMime(TINY_PNG)).toBe('image/png')
    expect(detectImageMagicMime(Buffer.from('plain text file'))).toBeNull()
    expect(hasDirectDispatchContent([{ type: 'image-ref', path: validPng }])).toBe(true)

    const res = await resolveDirectUserMessageParts(
      [
        { type: 'image-ref', path: validPng },
        { type: 'image-ref', path: fakePng },
        { type: 'image-ref', path: outsidePng },
        { type: 'image-ref', url: 'http://127.0.0.1:8080/internal.png' }
      ],
      { launchDirectory: workspace, actsForOwner: false, signal: new AbortController().signal }
    )
    expect(res.parts).toHaveLength(2)
    expect(res.parts[0]).toEqual({ kind: 'text', text: 'Please inspect the attached image(s).' })
    expect(res.parts[1]).toEqual({
      kind: 'image',
      mediaType: 'image/png',
      data: TINY_PNG.toString('base64')
    })
    expect(res.warnings).toHaveLength(3)
    expect(res.warnings.join(' ')).toMatch(/non-image/i)
    expect(res.warnings.join(' ')).toMatch(/outside workspace/i)
    expect(res.warnings.join(' ')).toMatch(/external image URL/i)
  })

  it('compacts overflowed journal history into a structured digest preserving early goals and touched files', () => {
    const items: Pick<AgentJournalRenderItem, 'itemId' | 'body' | 'agentId'>[] = [
      {
        itemId: 'u1',
        body: {
          kind: 'message',
          role: 'user',
          blocks: [{ type: 'text', text: 'GOAL: Keep zero npm deps and preserve Windows paths.' }]
        }
      },
      {
        itemId: 't1',
        body: {
          kind: 'tool-call',
          name: 'edit_file',
          callId: 'c1',
          input: { path: 'src/main/app.ts' },
          state: 'completed',
          output: { head: 'ok '.repeat(120), byteLength: 360, digest: 'd1', truncated: false }
        }
      },
      {
        itemId: 'a1',
        body: {
          kind: 'message',
          role: 'assistant',
          blocks: [{ type: 'text', text: `Updated src/main/app.ts. ${'x'.repeat(1200)}` }]
        }
      },
      {
        itemId: 'u2',
        body: {
          kind: 'message',
          role: 'user',
          blocks: [
            { type: 'text', text: 'Now check the screenshot.' },
            { type: 'image-ref', path: 'C:\\Users\\demo\\shot.png' }
          ]
        }
      },
      {
        itemId: 'a2',
        body: {
          kind: 'message',
          role: 'assistant',
          blocks: [{ type: 'text', text: 'Reviewed screenshot cleanly.' }]
        }
      }
    ]

    const result = journalItemsToIrMessagesWithMeta(items, { maxBytes: 1400 })
    expect(result.compactedMessages).toBeGreaterThan(0)
    expect(result.messages[0]?.role).toBe('user')
    const firstText = result.messages[0]?.parts
      .filter((p) => p.kind === 'text')
      .map((p) => p.text)
      .join('\n')
    expect(firstText).toContain('[Compacted Earlier Session Context')
    expect(firstText).toContain('GOAL: Keep zero npm deps')
    expect(firstText).toContain('src/main/app.ts')
    // Latest turns and image-ref placeholder survive intact.
    const allText = result.messages
      .flatMap((m) => m.parts.filter((p) => p.kind === 'text').map((p) => p.text))
      .join('\n')
    expect(allText).toContain('[Attached image: shot.png]')
  })

  it('preserves recent assistant tool turns after compaction digest and scrubs vault secrets from replay', () => {
    const fakeSecret = ['vault', 'secret', '998877665544'].join('_')
    const items: Pick<AgentJournalRenderItem, 'itemId' | 'body' | 'agentId'>[] = [
      {
        itemId: 'u1',
        body: {
          kind: 'message',
          role: 'user',
          blocks: [{ type: 'text', text: `Inspect repo with ${fakeSecret} ${'a'.repeat(900)}` }]
        }
      },
      {
        itemId: 't1',
        body: {
          kind: 'tool-call',
          name: 'read_file',
          callId: 'c1',
          input: { path: 'src/a.ts' },
          state: 'completed',
          output: { head: 'ok '.repeat(200), byteLength: 600, digest: 'd1', truncated: false }
        }
      },
      {
        itemId: 't2',
        body: {
          kind: 'tool-call',
          name: 'read_file',
          callId: 'c2',
          input: { path: 'src/latest.ts' },
          state: 'completed',
          output: {
            head: `latest_result_${fakeSecret}`,
            byteLength: 40,
            digest: 'd2',
            truncated: false
          }
        }
      }
    ]
    const replay = journalItemsToIrMessagesWithMeta(items, { maxBytes: 1200 })
    expect(replay.compactedMessages).toBeGreaterThan(0)
    // Digest (user) followed directly by kept assistant tool_call + tool_result (must not be dropped!).
    expect(replay.messages.some((m) => m.role === 'assistant')).toBe(true)
    expect(replay.messages.some((m) => m.parts.some((p) => p.kind === 'tool_result'))).toBe(true)
    const scrubbed = scrubReplayedIrMessages(replay.messages, [fakeSecret])
    expect(JSON.stringify(scrubbed)).not.toContain(fakeSecret)
  })

  it('declares imagePrompts=true, allows owner attachment-store images, blocks cross-session store snooping when actsForOwner=false, and handles mixed path+url blocks', async () => {
    expect(PELAGO_DIRECT_AGENT.capabilities.imagePrompts).toBe(true)

    const workspace = await mkdtemp(join(tmpdir(), 'pelago-direct-ws-'))
    const attachRoot = await mkdtemp(join(tmpdir(), 'pelago-direct-attach-'))
    const uploadDir = join(attachRoot, '11111111-2222-3333-4444-555555555555')
    await mkdir(uploadDir, { recursive: true })
    const stagedPng = join(uploadDir, 'pasted.png')
    const localPng = join(workspace, 'local.png')
    await writeFile(stagedPng, TINY_PNG)
    await writeFile(localPng, TINY_PNG)
    tempDirs.push(workspace, attachRoot)

    // Owner turn can read staged chat attachment outside workspace.
    const ownerRes = await resolveDirectUserMessageParts([{ type: 'image-ref', path: stagedPng }], {
      launchDirectory: workspace,
      actsForOwner: true,
      signal: new AbortController().signal
    })
    expect(ownerRes.warnings).toEqual([])
    expect(ownerRes.parts.some((p) => p.kind === 'image' && p.mediaType === 'image/png')).toBe(true)

    // Non-owner turn cannot snoop external attachment-store paths outside its launchDirectory.
    const nonOwnerRes = await resolveDirectUserMessageParts(
      [
        { type: 'image-ref', path: stagedPng },
        { type: 'image-ref', path: localPng, url: 'orca-preview://local.png' }
      ],
      {
        launchDirectory: workspace,
        actsForOwner: false,
        signal: new AbortController().signal
      }
    )
    expect(nonOwnerRes.warnings).toHaveLength(1)
    expect(nonOwnerRes.warnings[0]).toMatch(/outside workspace boundary/i)
    expect(nonOwnerRes.parts.some((p) => p.kind === 'image' && p.mediaType === 'image/png')).toBe(
      true
    )
  })
})
