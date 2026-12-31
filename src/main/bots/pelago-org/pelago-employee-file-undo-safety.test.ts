// Real-SQLite & real-file tests (Part 2): restart persistence, missing/pruned/oversized snapshots,
// symlink swaps, Chinese/space/case paths, shared/department folders, 1- & 2-level delegations,
// permission/mode boundaries, strict-mode zero-approval, UI rollback compatibility, and write/edit hints.
import { mkdir, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { createPelagoDirectExecutionGovernanceBridge } from '../../pelago-direct/pelago-direct-exec-governance'
import {
  previewPelagoAuditRollback,
  rollbackPelagoAuditRecordWithDetail
} from './pelago-governance-rollback'
import {
  createUndoTestHarness,
  runDirectTool,
  sha256,
  type UndoTestHarness
} from './pelago-employee-file-undo-test-harness'

let h: UndoTestHarness

beforeEach(async () => {
  h = await createUndoTestHarness()
})

afterEach(async () => {
  await h.dispose()
})

describe('Restart, missing snapshots, symlinks, casing/Unicode, and shared/department folders', () => {
  it('18. restores exact earlier file after full SQLite store close and reopen (app restart)', async () => {
    const runtime1 = h.makeRuntime()
    const filePath = join(h.homeA, 'persisted.txt')
    await writeFile(filePath, 'before restart v0', 'utf8')

    const t1 = h.makeDirectCtx(runtime1, h.bots[0]!, h.homeA, { turnId: 'turn-1' })
    await runDirectTool(t1, 'write_file', { path: 'persisted.txt', content: 'edit 1' })
    await runDirectTool(t1, 'write_file', { path: 'persisted.txt', content: 'edit 2' })

    h.reopenStore()
    const runtime2 = h.makeRuntime()
    const t2 = h.makeDirectCtx(runtime2, h.bots[0]!, h.homeA, { turnId: 'turn-2' })
    const res = await runDirectTool(t2, 'undo_file_change', { path: 'persisted.txt' })
    expect(res.isError).toBe(false)
    expect(await readFile(filePath, 'utf8')).toBe('before restart v0')
  })

  it('19. reports honestly when earliest snapshot in a multi-edit batch was cleaned up and tells exact furthest step', async () => {
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'pruned.txt')
    await writeFile(filePath, 'v0 earliest', 'utf8')
    const t1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-1' })
    await runDirectTool(t1, 'write_file', { path: 'pruned.txt', content: 'v1 middle' })
    await runDirectTool(t1, 'write_file', { path: 'pruned.txt', content: 'v2 latest' })

    const v0Blob = join(h.userData, 'pelago-rollback-blobs', `${sha256(Buffer.from('v0 earliest'))}.blob`)
    await unlink(v0Blob)

    const t2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-2' })
    const defaultRes = await runDirectTool(t2, 'undo_file_change', { path: 'pruned.txt' })
    expect(defaultRes.isError).toBe(true)
    expect(defaultRes.text).toMatch(/step 1|--steps 1|steps: 1/i)
    expect(await readFile(filePath, 'utf8')).toBe('v2 latest')

    const step1 = await runDirectTool(t2, 'undo_file_change', { path: 'pruned.txt', steps: 1 })
    expect(step1.isError).toBe(false)
    expect(await readFile(filePath, 'utf8')).toBe('v1 middle')
  })

  it('20. reports honestly when file has no snapshot (oversized >100 MB or never recorded)', async () => {
    const runtime = h.makeRuntime()
    const unrecorded = join(h.homeA, 'never-recorded.txt')
    await writeFile(unrecorded, 'untouched', 'utf8')
    const ctx = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-1' })

    const noneRes = await runDirectTool(ctx, 'undo_file_change', { path: 'never-recorded.txt' })
    expect(noneRes.isError).toBe(true)
    expect(noneRes.text).toMatch(/no recorded|snapshot/i)

    const hugePath = join(h.homeA, 'huge.pptx')
    await writeFile(hugePath, 'stub', 'utf8')
    h.getStore().appendAudit({
      actorKind: 'bot',
      actorBotId: 'bot-a',
      actorBotName: 'Nora',
      action: 'exec.file_write',
      targetId: 'huge.pptx',
      summary: 'Updated huge.pptx',
      reason: 'Snapshot exceeded 100 MB limit (irreversible)',
      beforeJson: JSON.stringify({
        kind: 'exec_file_before',
        existed: true,
        path: hugePath,
        displayPath: 'huge.pptx',
        zoneKind: 'bot_workspace',
        sha256: null,
        byteLength: 105 * 1024 * 1024,
        irreversible: true,
        snapshotOmittedReason: 'exceeds_max_bytes'
      }),
      afterJson: JSON.stringify({
        kind: 'exec_file_after',
        op: 'overwrite',
        existed: true,
        path: hugePath,
        displayPath: 'huge.pptx',
        zoneKind: 'bot_workspace',
        sha256: sha256(Buffer.from('stub')),
        byteLength: 4,
        sessionId: 'chat-bot-a-1',
        turnId: 'turn-huge'
      })
    })
    const oversizedRes = await runDirectTool(ctx, 'undo_file_change', { path: 'huge.pptx' })
    expect(oversizedRes.isError).toBe(true)
    expect(oversizedRes.text).toMatch(/100 MB/i)
  })

  it('21. refuses symlink swap on target file even with even_if_changed=true and never touches outside target', async () => {
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'victim.txt')
    const outsideSecret = join(h.outsideDir, 'precious.txt')
    await writeFile(filePath, 'v0 safe', 'utf8')
    await writeFile(outsideSecret, 'DO NOT TOUCH', 'utf8')

    const t1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-1' })
    await runDirectTool(t1, 'write_file', { path: 'victim.txt', content: 'v1 safe' })

    await unlink(filePath)
    await symlink(outsideSecret, filePath)

    const t2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-2' })
    const res = await runDirectTool(t2, 'undo_file_change', { path: 'victim.txt', even_if_changed: true })
    expect(res.isError).toBe(true)
    expect(res.text).toMatch(/symbolic link|symlink|escapes workspace/i)
    expect(await readFile(outsideSecret, 'utf8')).toBe('DO NOT TOUCH')

    // Also block an intra-workspace symlink swap targeting another regular file in the same folder.
    const sibling = join(h.homeA, 'sibling.txt')
    await writeFile(sibling, 'SIBLING INTACT', 'utf8')
    await unlink(filePath)
    await symlink(sibling, filePath)
    const innerRes = await runDirectTool(t2, 'undo_file_change', { path: 'victim.txt', even_if_changed: true })
    expect(innerRes.isError).toBe(true)
    expect(innerRes.text).toMatch(/symbolic link|symlink/i)
    expect(await readFile(sibling, 'utf8')).toBe('SIBLING INTACT')
  })

  it('22. handles Chinese filenames, spaces, and case-variant lookup cleanly', async () => {
    const runtime = h.makeRuntime()
    const zhRel = '项目 报告/2026 销售 汇总.txt'
    const zhPath = join(h.homeA, zhRel)
    await mkdir(join(h.homeA, '项目 报告'), { recursive: true })
    await writeFile(zhPath, '原始数据 100', 'utf8')

    const t1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-1' })
    await runDirectTool(t1, 'write_file', { path: zhRel, content: '改错的数据 999' })

    const t2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-2' })
    expect((await runDirectTool(t2, 'undo_file_change', { path: zhRel })).isError).toBe(false)
    expect(await readFile(zhPath, 'utf8')).toBe('原始数据 100')

    const mixedPath = join(h.homeA, 'Q4_Report.TXT')
    await writeFile(mixedPath, 'original case bytes', 'utf8')
    await runDirectTool(t1, 'write_file', { path: 'Q4_Report.TXT', content: 'changed case bytes' })
    const caseRes = await runDirectTool(t2, 'undo_file_change', { path: 'q4_report.txt' })
    expect(caseRes.isError).toBe(false)
    expect(await readFile(mixedPath, 'utf8')).toBe('original case bytes')
  })

  it('23. works in both company shared deliverables and department deliverables folders', async () => {
    const runtime = h.makeRuntime()
    const sharedFile = join(h.sharedDir, 'company-brief.txt')
    const deptFile = join(h.deptDir, 'ops-checklist.txt')
    await writeFile(sharedFile, 'shared v0', 'utf8')
    await writeFile(deptFile, 'dept v0', 'utf8')

    const t1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-1' })
    await runDirectTool(t1, 'edit_file', { path: sharedFile, old_text: 'shared v0', new_text: 'shared v1' })
    await runDirectTool(t1, 'edit_file', { path: deptFile, old_text: 'dept v0', new_text: 'dept v1' })

    const t2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-2' })
    expect((await runDirectTool(t2, 'undo_file_change', { path: sharedFile })).isError).toBe(false)
    expect((await runDirectTool(t2, 'undo_file_change', { path: deptFile })).isError).toBe(false)
    expect(await readFile(sharedFile, 'utf8')).toBe('shared v0')
    expect(await readFile(deptFile, 'utf8')).toBe('dept v0')
  })
})

describe('Delegation undo, permissions, strict-mode zero approval, edge cases, and hints', () => {
  it('24. lets a superior undo changes made by a subordinate under their delegation, but refuses unrelated subordinate edits', async () => {
    const runtime = h.makeRuntime()
    const del = h.getStore().createDelegation({
      issuerBotId: 'bot-a',
      issuerSessionId: 'chat-bot-a-1',
      assigneeBotId: 'bot-sub',
      assigneeSessionId: 'chat-bot-sub-del1',
      title: 'Update Q4 sheet',
      body: 'Edit shared doc'
    })
    const delFile = join(h.deptDir, 'delegated-doc.txt')
    await writeFile(delFile, 'before delegation', 'utf8')

    const subCtx = h.makeDirectCtx(runtime, h.bots[2]!, h.homeSub, {
      sessionId: 'chat-bot-sub-del1',
      turnId: 'sub-turn-1'
    })
    await runDirectTool(subCtx, 'edit_file', { path: delFile, old_text: 'before delegation', new_text: 'sub edit 1' })
    const subCtx2 = h.makeDirectCtx(runtime, h.bots[2]!, h.homeSub, {
      sessionId: 'chat-bot-sub-del1',
      turnId: 'sub-turn-2'
    })
    await runDirectTool(subCtx2, 'edit_file', { path: delFile, old_text: 'sub edit 1', new_text: 'sub edit 2' })
    expect(h.getStore().listFileAudits(5)[0]?.delegationId).toBe(del.delegationId)

    const mgrCtx = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, {
      sessionId: 'chat-bot-a-1',
      turnId: 'mgr-turn-2'
    })
    const mgrUndo = await runDirectTool(mgrCtx, 'undo_file_change', { path: delFile })
    expect(mgrUndo.isError).toBe(false)
    expect(await readFile(delFile, 'utf8')).toBe('before delegation')

    const otherFile = join(h.deptDir, 'sub-own-work.txt')
    await writeFile(otherFile, 'v0', 'utf8')
    const subOwnCtx = h.makeDirectCtx(runtime, h.bots[2]!, h.homeSub, {
      sessionId: 'chat-bot-sub-other',
      turnId: 'sub-own-1'
    })
    await runDirectTool(subOwnCtx, 'edit_file', { path: otherFile, old_text: 'v0', new_text: 'sub independent' })
    const mgrRefused = await runDirectTool(mgrCtx, 'undo_file_change', { path: otherFile })
    expect(mgrRefused.isError).toBe(true)
    expect(await readFile(otherFile, 'utf8')).toBe('sub independent')
  })

  it('25. blocks secrets, identity files, other bot homes, outside paths, external triggers, read-only/plan/ask modes, and paused bots', async () => {
    const runtime = h.makeRuntime()
    for (const protectedName of ['.env', 'SOUL.md', 'bot.json', 'MEMORY.md', 'AGENTS.md']) {
      await writeFile(join(h.homeA, protectedName), 'protected', 'utf8')
    }
    await writeFile(join(h.homeB, 'private.txt'), 'liam secret', 'utf8')
    await writeFile(join(h.outsideDir, 'ext.txt'), 'external', 'utf8')
    await writeFile(join(h.homeA, 'ok.txt'), 'v0', 'utf8')

    const normal = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 't1' })
    await runDirectTool(normal, 'write_file', { path: 'ok.txt', content: 'v1' })

    for (const badPath of [
      '.env',
      'SOUL.md',
      'bot.json',
      'MEMORY.md',
      'AGENTS.md',
      join(h.homeB, 'private.txt'),
      join(h.outsideDir, 'ext.txt')
    ]) {
      const r = await runDirectTool(normal, 'undo_file_change', { path: badPath })
      expect(r.isError, badPath).toBe(true)
    }

    expect((await runDirectTool(h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { actsForOwner: false }), 'undo_file_change', { path: 'ok.txt' })).isError).toBe(true)
    expect((await runDirectTool(h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { readOnlyMode: 'look-around' }), 'undo_file_change', { path: 'ok.txt' })).isError).toBe(true)
    expect((await runDirectTool(h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { readOnlyMode: 'reply-only' }), 'undo_file_change', { path: 'ok.txt' })).isError).toBe(true)
    expect((await runDirectTool(h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { interactionMode: 'plan' }), 'undo_file_change', { path: 'ok.txt' })).isError).toBe(true)
    expect((await runDirectTool(h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { interactionMode: 'ask' }), 'undo_file_change', { path: 'ok.txt' })).isError).toBe(true)

    h.bots[0]!.paused = true
    expect((await runDirectTool(normal, 'undo_file_change', { path: 'ok.txt' })).isError).toBe(true)
    h.bots[0]!.paused = false
    expect(await readFile(join(h.homeA, 'ok.txt'), 'utf8')).toBe('v1')
  })

  it('26. undoes approval-gated strict-mode edits WITHOUT asking for approval, and preserves UI rollback button behavior', async () => {
    h.setPolicy('approval')
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'strict.txt')
    await writeFile(filePath, 'strict v0', 'utf8')

    const t1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 't1' })
    const editRes = await runDirectTool(t1, 'write_file', { path: 'strict.txt', content: 'strict v1' })
    expect(editRes.isError).toBe(false)
    expect(h.getApprovalCount()).toBe(1)

    const t2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 't2' })
    const undoRes = await runDirectTool(t2, 'undo_file_change', { path: 'strict.txt' })
    expect(undoRes.isError).toBe(false)
    expect(h.getApprovalCount()).toBe(1)
    expect(await readFile(filePath, 'utf8')).toBe('strict v0')

    const undoAudit = h.getStore().listFileAudits(5)[0]!
    const preview = await previewPelagoAuditRollback(runtime, undoAudit)
    expect(preview.status).toBe('clean')
    const uiRes = await rollbackPelagoAuditRecordWithDetail(runtime, undoAudit)
    expect(uiRes.rollbackDetail.kind).toBe('file_restored')
    expect(await readFile(filePath, 'utf8')).toBe('strict v1')
  })

  it('27. handles 2-level delegation chain (M -> S1 -> S2) so top manager can undo grandchild subordinate edit', async () => {
    const grandBot = { id: 'bot-grand', name: 'Owen', folder: 'bot-grand', agent: 'pelago-direct', paused: false } as Bot
    const homeGrand = join(h.userData, 'bots', 'bot-grand')
    await mkdir(homeGrand, { recursive: true })
    h.bots.push(grandBot)
    const runtime = h.makeRuntime()

    const d1 = h.getStore().createDelegation({
      issuerBotId: 'bot-a',
      issuerSessionId: 'chat-bot-a-1',
      assigneeBotId: 'bot-sub',
      assigneeSessionId: 'chat-bot-sub-d1',
      title: 'Parent task',
      body: 'Delegate down'
    })
    h.getStore().createDelegation({
      parentDelegationId: d1.delegationId,
      issuerBotId: 'bot-sub',
      issuerSessionId: 'chat-bot-sub-d1',
      assigneeBotId: 'bot-grand',
      assigneeSessionId: 'chat-bot-grand-d2',
      title: 'Child task',
      body: 'Edit shared report'
    })

    const sharedFile = join(h.sharedDir, 'chain-doc.txt')
    await writeFile(sharedFile, 'v0 chain', 'utf8')
    const grandCtx = h.makeDirectCtx(runtime, grandBot, homeGrand, {
      sessionId: 'chat-bot-grand-d2',
      turnId: 'grand-t1'
    })
    await runDirectTool(grandCtx, 'edit_file', { path: sharedFile, old_text: 'v0 chain', new_text: 'v1 by grandchild' })

    const topCtx = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { sessionId: 'chat-bot-a-1', turnId: 'top-t2' })
    expect((await runDirectTool(topCtx, 'undo_file_change', { path: sharedFile })).isError).toBe(false)
    expect(await readFile(sharedFile, 'utf8')).toBe('v0 chain')
  })

  it('28. detects conflict when file was externally deleted after bot edit, and restores with even_if_changed', async () => {
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'ext-del.txt')
    await writeFile(filePath, 'v0', 'utf8')
    const t1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 't1' })
    await runDirectTool(t1, 'write_file', { path: 'ext-del.txt', content: 'v1' })

    await unlink(filePath)
    const t2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 't2' })
    const blocked = await runDirectTool(t2, 'undo_file_change', { path: 'ext-del.txt' })
    expect(blocked.isError).toBe(true)
    expect(blocked.text).toMatch(/deleted|removed|changed/i)

    const forced = await runDirectTool(t2, 'undo_file_change', { path: 'ext-del.txt', even_if_changed: true })
    expect(forced.isError).toBe(false)
    expect(await readFile(filePath, 'utf8')).toBe('v0')
  })

  it('29. detects conflict when a deleted file was externally recreated before undo, and restores with even_if_changed', async () => {
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'recreated.txt')
    await writeFile(filePath, 'v0 original', 'utf8')
    const t1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 't1' })
    await runDirectTool(t1, 'delete_file', { path: 'recreated.txt' })

    await writeFile(filePath, 'recreated by owner', 'utf8')
    const t2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 't2' })
    const blocked = await runDirectTool(t2, 'undo_file_change', { path: 'recreated.txt' })
    expect(blocked.isError).toBe(true)
    expect(await readFile(filePath, 'utf8')).toBe('recreated by owner')

    const forced = await runDirectTool(t2, 'undo_file_change', { path: 'recreated.txt', even_if_changed: true })
    expect(forced.isError).toBe(false)
    expect(await readFile(filePath, 'utf8')).toBe('v0 original')
  })

  it('30. blocks parent-directory symlink swap even with even_if_changed=true', async () => {
    const runtime = h.makeRuntime()
    const subDir = join(h.homeA, 'nested')
    await mkdir(subDir, { recursive: true })
    const filePath = join(subDir, 'item.txt')
    await writeFile(filePath, 'v0', 'utf8')
    await writeFile(join(h.outsideDir, 'item.txt'), 'OUTSIDE DO NOT OVERWRITE', 'utf8')

    const t1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 't1' })
    await runDirectTool(t1, 'write_file', { path: 'nested/item.txt', content: 'v1' })

    await rm(subDir, { recursive: true, force: true })
    await symlink(h.outsideDir, subDir)

    const t2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 't2' })
    const res = await runDirectTool(t2, 'undo_file_change', { path: 'nested/item.txt', even_if_changed: true })
    expect(res.isError).toBe(true)
    expect(await readFile(join(h.outsideDir, 'item.txt'), 'utf8')).toBe('OUTSIDE DO NOT OVERWRITE')
  })

  it('31. interleaving edits to another file in the same turn still groups all edits of target file into one batch', async () => {
    const runtime = h.makeRuntime()
    await writeFile(join(h.homeA, 'a.txt'), 'a0', 'utf8')
    await writeFile(join(h.homeA, 'b.txt'), 'b0', 'utf8')

    const t1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-mix' })
    await runDirectTool(t1, 'write_file', { path: 'a.txt', content: 'a1' })
    await runDirectTool(t1, 'write_file', { path: 'b.txt', content: 'b1' })
    await runDirectTool(t1, 'write_file', { path: 'a.txt', content: 'a2' })

    const t2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-undo' })
    expect((await runDirectTool(t2, 'undo_file_change', { path: 'a.txt' })).isError).toBe(false)
    expect(await readFile(join(h.homeA, 'a.txt'), 'utf8')).toBe('a0')
    expect(await readFile(join(h.homeA, 'b.txt'), 'utf8')).toBe('b1')
  })

  it('32. edit_file and write_file return concise undo hints tailored to Direct vs Employee CLI', async () => {
    const runtime = h.makeRuntime()
    await writeFile(join(h.homeA, 'hint.txt'), 'hello world', 'utf8')

    const directCtx = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 't1' })
    const wRes = await runDirectTool(directCtx, 'write_file', { path: 'hint.txt', content: 'hello pelago' })
    expect(wRes.text).toContain('undo_file_change')
    const eRes = await runDirectTool(directCtx, 'edit_file', { path: 'hint.txt', old_text: 'pelago', new_text: 'team' })
    expect(eRes.text).toContain('undo_file_change')

    const cliCtx = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 't2', invokedViaEmployeeCli: true })
    const cliRes = await runDirectTool(cliCtx, 'write_file', { path: 'hint.txt', content: 'hello cli' })
    expect(cliRes.text).toContain('pelago bot doc undo')
  })

  it('33. handles legacy audit record with no turnId/sessionId by safely undoing 1 step', async () => {
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'legacy.txt')
    await writeFile(filePath, Buffer.from('legacy v0', 'utf8'))
    const bridge = createPelagoDirectExecutionGovernanceBridge(runtime)
    const before = await bridge.capturePreFileSnapshot({
      absPath: filePath,
      displayPath: 'legacy.txt',
      isExternalSharedMutation: false,
      isBotHomeSession: true
    })
    await writeFile(filePath, 'legacy v1', 'utf8')
    h.getStore().appendAudit({
      actorKind: 'bot',
      actorBotId: 'bot-a',
      actorBotName: 'Nora',
      action: 'exec.file_write',
      targetId: 'legacy.txt',
      summary: 'Updated legacy.txt',
      beforeJson: JSON.stringify(before),
      afterJson: JSON.stringify({
        kind: 'exec_file_after',
        op: 'overwrite',
        existed: true,
        path: filePath,
        displayPath: 'legacy.txt',
        zoneKind: 'bot_workspace',
        sha256: sha256(Buffer.from('legacy v1', 'utf8')),
        byteLength: 9
      })
    })
    const ctx = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 't-new' })
    expect((await runDirectTool(ctx, 'undo_file_change', { path: 'legacy.txt' })).isError).toBe(false)
    expect(await readFile(filePath, 'utf8')).toBe('legacy v0')
  })

  it('34. stops steps traversal cleanly when crossing an intervening edit by another employee', async () => {
    const runtime = h.makeRuntime()
    const sharedFile = join(h.sharedDir, 'interleaved.txt')
    await writeFile(sharedFile, 'v0', 'utf8')

    await runDirectTool(h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'a1' }), 'edit_file', { path: sharedFile, old_text: 'v0', new_text: 'v1 Nora' })
    await runDirectTool(h.makeDirectCtx(runtime, h.bots[1]!, h.homeB, { turnId: 'b1' }), 'edit_file', { path: sharedFile, old_text: 'v1 Nora', new_text: 'v2 Liam' })
    await runDirectTool(h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'a2' }), 'edit_file', { path: sharedFile, old_text: 'v2 Liam', new_text: 'v3 Nora' })

    const ctxAUndo = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'a3' })
    const crossBlocked = await runDirectTool(ctxAUndo, 'undo_file_change', { path: sharedFile, steps: 2 })
    expect(crossBlocked.isError).toBe(true)
    expect(crossBlocked.text).toContain('Liam')
    expect(await readFile(sharedFile, 'utf8')).toBe('v3 Nora')

    const step1 = await runDirectTool(ctxAUndo, 'undo_file_change', { path: sharedFile, steps: 1 })
    expect(step1.isError).toBe(false)
    expect(await readFile(sharedFile, 'utf8')).toBe('v2 Liam')
  })

  it('35. reports honest error when ALL snapshots in a batch were deleted from the blob store', async () => {
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'all-pruned.txt')
    await writeFile(filePath, 'v0 lost', 'utf8')
    const t1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 't1' })
    await runDirectTool(t1, 'write_file', { path: 'all-pruned.txt', content: 'v1 lost' })
    await runDirectTool(t1, 'write_file', { path: 'all-pruned.txt', content: 'v2 live' })

    await unlink(join(h.userData, 'pelago-rollback-blobs', `${sha256(Buffer.from('v0 lost'))}.blob`))
    await unlink(join(h.userData, 'pelago-rollback-blobs', `${sha256(Buffer.from('v1 lost'))}.blob`))

    const t2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 't2' })
    const res = await runDirectTool(t2, 'undo_file_change', { path: 'all-pruned.txt' })
    expect(res.isError).toBe(true)
    expect(res.text).toMatch(/cleaned up|expired|missing|not the original/i)
    expect(await readFile(filePath, 'utf8')).toBe('v2 live')
  })
})
