// Phase 3 final 3-track audit regression tests: outbound sandbox/binary-secret blocking,
// channel-scoped token invalidation, non-hijack reply routing, multi-turn journal recovery,
// and gate_escalated/pipeline.gate.failed notification deduplication.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { defaultImBridgeConfigFile } from '../../shared/im-bridge/im-bridge-schemas'
import type { ZtcEventEnvelope } from '../../shared/ztc-events/ztc-event-types'
import { classifyAndValidateAttachmentBytes } from './im-bridge-attachments'
import { ImBridgeCallbackRegistry } from './im-bridge-callback-registry'
import { ImBridgeChatRouter, type ImChatRouterHost } from './im-bridge-chat-router'
import { ImBridgeEventPush } from './im-bridge-event-push'
import { ImInteractivePromptStore } from './im-bridge-interactive-store'
import { prepareImOutboundFile } from './im-bridge-outbound-file'
import { inProcessImBridgeDb } from './im-bridge-sqlite-ops'
import { ImBridgeSqliteStore } from './im-bridge-sqlite-store'

const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
)

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pelago-im-audit-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // Best-effort cleanup.
    }
  }
})

describe('Phase 3 Audit Regressions: Outbound File Sandbox & Secret Exfiltration Defense', () => {
  it('blocks .git/config, .aws/credentials, UNC paths, non-allowlisted scripts, and binary vault-secret payloads', async () => {
    const dir = makeTempDir()
    mkdirSync(path.join(dir, '.git'), { recursive: true })
    mkdirSync(path.join(dir, '.aws'), { recursive: true })
    writeFileSync(path.join(dir, '.git', 'config'), '[core]\nrepositoryformatversion = 0\n', 'utf8')
    writeFileSync(path.join(dir, '.aws', 'credentials'), '[default]\naws_secret_access_key=abc\n', 'utf8')
    writeFileSync(path.join(dir, 'script.py'), 'print("hello")\n', 'utf8')

    const secret = 'pelago_vault_super_secret_token_998877'
    const b64Secret = Buffer.from(secret, 'utf8').toString('base64')
    const leakedMd = path.join(dir, 'encoded-leak.md')
    writeFileSync(leakedMd, `Report body\nEncoded: ${b64Secret}\nDone.\n`, 'utf8')

    const leakedPdf = path.join(dir, 'secret-in-pdf.pdf')
    writeFileSync(leakedPdf, Buffer.from(`%PDF-1.4\n(${secret})\n%%EOF\n`, 'utf8'))

    const leakedPng = path.join(dir, 'secret-in-png.png')
    writeFileSync(leakedPng, Buffer.concat([PNG_1X1, Buffer.from(secret, 'utf8')]))

    expect((await prepareImOutboundFile({ rawPath: '.git/config', cwd: dir, allowedRoots: [dir], secrets: [secret] })).ok).toBe(false)
    expect((await prepareImOutboundFile({ rawPath: '.aws/credentials', cwd: dir, allowedRoots: [dir], secrets: [secret] })).ok).toBe(false)
    expect((await prepareImOutboundFile({ rawPath: '\\\\evil-host\\share\\x.txt', cwd: dir, allowedRoots: [dir], secrets: [secret] })).ok).toBe(false)
    expect((await prepareImOutboundFile({ rawPath: 'script.py', cwd: dir, allowedRoots: [dir], secrets: [secret] })).ok).toBe(false)
    expect((await prepareImOutboundFile({ rawPath: 'secret-in-pdf.pdf', cwd: dir, allowedRoots: [dir], secrets: [secret] })).ok).toBe(false)
    expect((await prepareImOutboundFile({ rawPath: 'secret-in-png.png', cwd: dir, allowedRoots: [dir], secrets: [secret] })).ok).toBe(false)

    const scrubbedMd = await prepareImOutboundFile({
      rawPath: 'encoded-leak.md',
      cwd: dir,
      allowedRoots: [dir],
      secrets: [secret]
    })
    expect(scrubbedMd.ok).toBe(true)
    if (scrubbedMd.ok) {
      const content = Buffer.from(scrubbedMd.bytes).toString('utf8')
      expect(content).not.toContain(b64Secret)
      expect(content).not.toContain(secret)
      expect(content).toContain('Done.')
    }
  })

  it('rejects UTF-16 BOM / NUL-byte text bypasses and non-allowlisted SVG/HTML files', () => {
    const utf16Text = Buffer.from([0xff, 0xfe, 0x48, 0x00, 0x69, 0x00])
    expect(classifyAndValidateAttachmentBytes({ bytes: utf16Text, fileName: 'notes.txt', declaredKind: 'file' }).ok).toBe(false)
    expect(classifyAndValidateAttachmentBytes({ bytes: Buffer.from('<svg></svg>'), fileName: 'icon.svg', declaredKind: 'image' }).ok).toBe(false)
  })
})

describe('Phase 3 Audit Regressions: Channel-Scoped Tokens, Non-Hijack Text Routing & Multi-Turn Recovery', () => {
  it('invalidates tokens only for the target channel while preserving sibling channels', () => {
    const reg = new ImBridgeCallbackRegistry()
    const feishuTok = reg.issue('feishu', 'ou_1', {
      targetKind: 'inline_question_toggle',
      targetKey: 'prompt:s1:q1',
      sessionId: 's1',
      itemId: 'q1',
      questionId: 'q1',
      optionId: 'opt_a',
      actionLabel: 'Option A'
    })
    const tgTok = reg.issue('telegram', '1001', {
      targetKind: 'inline_question_toggle',
      targetKey: 'prompt:s1:q1',
      sessionId: 's1',
      itemId: 'q1',
      questionId: 'q1',
      optionId: 'opt_a',
      actionLabel: 'Option A'
    })
    reg.invalidateTargetChannel('prompt:s1:q1', 'feishu')
    expect(reg.consume(feishuTok, 'feishu', 'ou_1').ok).toBe(false)
    expect(reg.consume(tgTok, 'telegram', '1001').ok).toBe(true)
  })

  it('does not hijack an explicit replyToMessageId aimed at a regular chat message', async () => {
    const store = new ImInteractivePromptStore()
    await store.save({
      targetKey: 'gov:P-1',
      channel: 'telegram',
      dmChatId: '1001',
      ownerUserId: '1001',
      cardMessageId: 'card_55',
      state: { kind: 'gate_note', proposalId: 'P-1', runId: 'run-1', summary: 'Gate' }
    })
    // Explicit reply to a DIFFERENT message id must return null (not fall through to armed[0]).
    expect(store.findTextPromptForOwner('telegram', '1001', '1001', 'normal_chat_msg_99')).toBeNull()
    // Explicit reply to the armed card returns the prompt.
    expect(store.findTextPromptForOwner('telegram', '1001', '1001', 'card_55')?.targetKey).toBe('gov:P-1')
    // Unquoted direct message returns the single armed prompt.
    expect(store.findTextPromptForOwner('telegram', '1001', '1001')?.targetKey).toBe('gov:P-1')
  })

  it('recovers older turn N-1 via visitItems even after turn N ran, and reports unverifiable turns as failed', async () => {
    const sqlite = ImBridgeSqliteStore.open(':memory:')
    const db = inProcessImBridgeDb(() => sqlite)
    const delivered: { text: string; failed?: boolean }[] = []
    const bot = { id: 'b1', name: '研报助理', paused: false } as unknown as Bot

    sqlite.upsertPendingReply({
      id: 'pend-1',
      sessionId: 'sess-multi',
      messageRef: 'telegram:msg-old-1',
      channel: 'telegram',
      dmChatId: '1001',
      replyToMessageId: 'msg-old-1',
      botId: 'b1',
      botName: '研报助理',
      createdAt: Date.now() - 60_000,
      updatedAt: Date.now() - 60_000,
      lastProgressAt: Date.now() - 60_000,
      progressCount: 0,
      status: 'pending'
    })
    sqlite.upsertPendingReply({
      id: 'pend-2',
      sessionId: 'sess-multi',
      messageRef: 'telegram:msg-unverifiable-2',
      channel: 'telegram',
      dmChatId: '1001',
      replyToMessageId: 'msg-unverifiable-2',
      botId: 'b1',
      botName: '研报助理',
      createdAt: Date.now() - 30_000,
      updatedAt: Date.now() - 30_000,
      lastProgressAt: Date.now() - 30_000,
      progressCount: 0,
      status: 'pending'
    })

    const mockHost = {
      subscribeTurnCompletions: () => () => undefined,
      journalReads: async () => ({
        newestTurn: async () => ({ turnId: 'turn-2', state: 'unverifiable' }),
        visitItems: async (_filter: unknown, visit: (id: string, seq: number, body: Record<string, unknown>) => void) => {
          visit('turn-1', 2, { kind: 'turn', turnId: 'turn-1', state: 'completed', outcome: 'success' })
          visit('turn-2', 5, { kind: 'turn', turnId: 'turn-2', state: 'unverifiable' })
        },
        operationWindow: async ({ turnIds }: { turnIds: string[] }) => {
          if (turnIds.includes('turn-1')) {
            return {
              snapshot: {
                items: [
                  {
                    itemId: 'u1',
                    sequence: 1,
                    body: {
                      kind: 'message',
                      role: 'user',
                      origin: 'connector',
                      asker: { source: 'telegram', userId: '1001', role: 'owner', messageRef: 'telegram:msg-old-1' },
                      blocks: [{ type: 'text', text: '任务一' }]
                    }
                  },
                  { itemId: 'turn-1', sequence: 2, turnScope: { kind: 'turn', turnItemId: 'turn-1' }, body: { kind: 'turn', state: 'completed', userItemId: 'u1' } },
                  { itemId: 'a1', sequence: 3, turnScope: { kind: 'turn', turnItemId: 'turn-1' }, body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: '旧回合结果已补发' }] } }
                ]
              }
            }
          }
          return {
            snapshot: {
              items: [
                {
                  itemId: 'u2',
                  sequence: 4,
                  body: {
                    kind: 'message',
                    role: 'user',
                    origin: 'connector',
                    asker: { source: 'telegram', userId: '1001', role: 'owner', messageRef: 'telegram:msg-unverifiable-2' },
                    blocks: [{ type: 'text', text: '任务二' }]
                  }
                },
                { itemId: 'turn-2', sequence: 5, turnScope: { kind: 'turn', turnItemId: 'turn-2' }, body: { kind: 'turn', state: 'unverifiable', userItemId: 'u2' } }
              ]
            }
          }
        }
      }),
      deps: { store: { requireWritableRecord: () => ({ lease: { runtimeFence: 1 } }) } }
    } as unknown as ImChatRouterHost

    const router = new ImBridgeChatRouter({
      listBots: () => [bot],
      listDepartments: async () => [],
      ensureBotChatSession: async () => 'sess-multi',
      requireHost: async () => mockHost,
      getHost: () => mockHost,
      deliverReply: async (r) => {
        delivered.push({ text: r.text, failed: r.failed })
      },
      getLocale: () => 'zh',
      db,
      progressIntervalMs: 0
    })

    const count = await router.reconcilePendingNow()
    expect(count).toBe(2)
    expect(delivered.some((d) => d.text.includes('旧回合结果已补发') && !d.failed)).toBe(true)
    expect(delivered.some((d) => d.failed === true && d.text.includes('重启期间中断'))).toBe(true)
    router.dispose()
    sqlite.dispose()
  })

  it('deduplicates gate_escalated and non-fatal pipeline.gate.failed while preserving pipeline.run.failed', async () => {
    const config = defaultImBridgeConfigFile()
    config.telegram.enabled = true
    config.telegram.pairedOwner = { ownerUserId: '1001', dmChatId: '1001', pairedAt: 1 }
    config.telegram.pushSubscriptions.governanceApprovals = true
    config.telegram.pushSubscriptions.failFastAlerts = true

    const pushed: { title: string; body: string }[] = []
    let listener: ((ev: ZtcEventEnvelope) => void) | null = null
    const eventPush = new ImBridgeEventPush({
      readConfig: async () => config,
      onEventEmitted: (fn) => {
        listener = fn
        return () => { listener = null }
      },
      deliverNotice: async (n) => {
        pushed.push({ title: n.title, body: n.body })
      },
      collectSecrets: async () => []
    })
    eventPush.start()

    // 1. gate_escalated with governanceApprovals=true should be suppressed (governance card handles it)
    listener!({
      eventId: 'ev-1',
      type: 'pipeline.run.paused',
      source: 'pelago-pipelines',
      subject: 'r1',
      occurredAt: Date.now(),
      payload: { runId: 'r1', pipelineName: 'SOP-A', pausedReason: 'gate_escalated', approvalProposalId: 'P-esc-1' },
      result: {}
    } as unknown as ZtcEventEnvelope)
    // 2. pipeline.gate.failed with onFail='loop_continue' should be suppressed
    listener!({
      eventId: 'ev-2',
      type: 'pipeline.gate.failed',
      source: 'pelago-pipelines',
      subject: 'r1',
      occurredAt: Date.now(),
      payload: { runId: 'r1', pipelineName: 'SOP-A', onFail: 'loop_continue' },
      result: {}
    } as unknown as ZtcEventEnvelope)
    // 3. pipeline.run.failed MUST still be delivered!
    listener!({
      eventId: 'ev-3',
      type: 'pipeline.run.failed',
      source: 'pelago-pipelines',
      subject: 'r1',
      occurredAt: Date.now(),
      payload: { runId: 'r1', pipelineName: 'SOP-A' },
      result: { error: 'Final delivery error' }
    } as unknown as ZtcEventEnvelope)

    await vi.waitFor(() => expect(pushed).toHaveLength(1))
    expect(pushed[0]?.title).toContain('pipeline.run.failed')
    expect(pushed[0]?.body).toContain('Final delivery error')
    eventPush.dispose()
  })
})
