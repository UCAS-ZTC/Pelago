// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../../shared/ztc-bots/pelago-department-schema'

const mocks = vi.hoisted(() => ({
  readTopic: vi.fn(),
  saveTopic: vi.fn(),
  deleteTopic: vi.fn(),
  fetchDeptMemory: vi.fn(),
  saveDeptMemory: vi.fn(),
  setGroupMeta: vi.fn(),
  addSharedMemory: vi.fn(),
  editSharedMemory: vi.fn(),
  forgetSharedMemory: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args),
    info: (...args: unknown[]) => mocks.toastInfo(...args)
  }
}))

vi.mock('@/components/settings/bots/ztc-shared/ztc-shared-bot-client', () => ({
  readZtcSharedTopic: (...args: unknown[]) => mocks.readTopic(...args),
  saveZtcSharedTopic: (...args: unknown[]) => mocks.saveTopic(...args),
  deleteZtcSharedTopic: (...args: unknown[]) => mocks.deleteTopic(...args),
  addZtcSharedMemory: (...args: unknown[]) => mocks.addSharedMemory(...args),
  editZtcSharedMemory: (...args: unknown[]) => mocks.editSharedMemory(...args),
  forgetZtcSharedMemory: (...args: unknown[]) => mocks.forgetSharedMemory(...args),
  readZtcSharedMemoryHistory: vi.fn(async () => ({ rows: [] })),
  undoZtcSharedMemory: vi.fn(async () => ({ undone: true })),
  fetchCombatMemoryStatus: vi.fn(async () => ({
    autoEnabled: false,
    daytimeCatchup: false,
    lastRunAt: 0,
    lastTriggerKind: null,
    lastOperatorBotId: null,
    lastOperatorBotName: null,
    lastStatus: null
  }))
}))

vi.mock('@/components/pelago-org/pelago-org-client', () => ({
  fetchPelagoDepartmentMemory: (...args: unknown[]) => mocks.fetchDeptMemory(...args),
  savePelagoDepartmentMemory: (...args: unknown[]) => mocks.saveDeptMemory(...args),
  setPelagoGroupMeta: (...args: unknown[]) => mocks.setGroupMeta(...args)
}))

vi.mock('@/lib/bots-changed-window-event', () => ({
  onBotsChanged: () => () => {}
}))

vi.mock('@/components/settings/bots/ztc-shared/PelagoMemorySuggestionsBar', () => ({
  PelagoMemorySuggestionsBar: () => null
}))

import { PelagoDepartmentMemoryTab } from '@/components/pelago-org/PelagoDepartmentMemoryTab'
import { ZtcSharedMemoryTab } from '@/components/settings/bots/ztc-shared/ZtcSharedMemoryTab'
import { ZtcSharedTopicEditor } from '@/components/settings/bots/ztc-shared/ZtcSharedTopicEditor'
import {
  clearScopedDraft,
  draftScopeKey,
  factEditScopedDrafts,
  sha256Base64UrlSync
} from '@/lib/drafts/encrypted-scoped-drafts'
import { ChannelPurposeEditor } from '@/pelago-shell/PelagoChannelPurposeEditor'
import { DepartmentMemoryEditor } from '@/pelago-shell/PelagoDepartmentMemoryEditor'
import { PelagoDraftStatusBanner } from './PelagoDraftStatusBanner'

const sampleDept: PelagoDepartmentRecord = {
  deptId: 'dept-shared-draft',
  name: 'Engineering',
  kind: 'department',
  kindLabel: null,
  parentDeptId: null,
  headBotId: null,
  linkedGroupId: 'grp-eng',
  autoSyncChannel: true,
  charter: null,
  accentToken: 'primary',
  sortOrder: 0,
  modelPolicy: null,
  createdAt: 1,
  updatedAt: 1
}

const sampleGroup = {
  id: 'grp-purpose-test',
  name: 'Launch Squad',
  hostId: 'local'
} as unknown as BotGroup

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
  clearScopedDraft('topic', ['local', '/shared', 'arch.md'])
  clearScopedDraft('dept-memory', ['local', 'dept-shared-draft'])
  clearScopedDraft('channel-purpose', ['local', 'grp-purpose-test'])
  clearScopedDraft('fact-edit', ['local', '/shared', sha256Base64UrlSync('Original fact')])
  clearScopedDraft('fact-edit', ['local', '/shared', sha256Base64UrlSync('Vanished fact')])
})

describe('Pelago unified encrypted drafts across all editors', () => {
  it('renders conflict diff toggle, restored banner, and session-only notice in PelagoDraftStatusBanner', () => {
    const onReload = vi.fn()
    const onOverwrite = vi.fn()
    const onDiscard = vi.fn()

    const { rerender } = render(
      <PelagoDraftStatusBanner
        conflict={{ diskText: 'line A\nline B', diskSignature: 'sig-2' }}
        draftText={'line A\nline C'}
        protection="session-only"
        dirty
        onReloadDisk={onReload}
        onOverwriteMine={onOverwrite}
      />
    )
    expect(document.querySelector('[data-pelago-draft-conflict="true"]')).not.toBeNull()
    expect(document.querySelector('[data-pelago-draft-session-only="true"]')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Compare diff/i }))
    expect(screen.getByText('line B')).toBeTruthy()
    expect(screen.getByText('line C')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Reload disk version/i }))
    expect(onReload).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: /Overwrite with my draft/i }))
    expect(onOverwrite).toHaveBeenCalledOnce()

    rerender(
      <PelagoDraftStatusBanner
        restored={{ savedAt: Date.UTC(2026, 0, 1, 9, 30) }}
        protection="os"
        dirty
        onDiscardRestored={onDiscard}
      />
    )
    expect(document.querySelector('[data-pelago-draft-restored="true"]')).not.toBeNull()
    expect(document.querySelector('[data-pelago-draft-session-only="true"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Discard restored draft/i }))
    expect(onDiscard).toHaveBeenCalledOnce()
  })

  it('protects ZtcSharedTopicEditor across remount, CAS conflict, pendingApproval, and delete cleanup', async () => {
    const sig1 = getDiskBaselineSignature('# v1')
    const sig2 = getDiskBaselineSignature('# v2 external')
    mocks.readTopic.mockResolvedValue({ name: 'arch.md', content: '# v1', signature: sig1 })
    mocks.saveTopic
      .mockResolvedValueOnce({ ok: false, conflict: true, content: '# v2 external', signature: sig2 })
      .mockResolvedValueOnce({ saved: 'arch.md', pendingApproval: true })
      .mockResolvedValueOnce({ ok: true, saved: 'arch.md', signature: getDiskBaselineSignature('# my draft') })
    mocks.deleteTopic.mockResolvedValue({ deleted: true })

    const onSaved = vi.fn(async () => {})
    const first = render(<ZtcSharedTopicEditor topics={['arch.md']} folder="/shared" onSaved={onSaved} />)
    fireEvent.click(screen.getByRole('button', { name: /memory\/arch\.md/i }))
    const box = (await screen.findByLabelText('memory/arch.md')) as HTMLTextAreaElement
    expect(box.value).toBe('# v1')

    fireEvent.change(box, { target: { value: '# my draft' } })
    first.unmount()

    // Remount and reopen topic -> restores draft!
    render(<ZtcSharedTopicEditor topics={['arch.md']} folder="/shared" onSaved={onSaved} />)
    fireEvent.click(screen.getByRole('button', { name: /memory\/arch\.md/i }))
    const restoredBox = (await screen.findByLabelText('memory/arch.md')) as HTMLTextAreaElement
    await waitFor(() => expect(restoredBox.value).toBe('# my draft'))
    expect(document.querySelector('[data-pelago-draft-restored="true"]')).not.toBeNull()

    // Save hits server CAS conflict -> draft preserved, conflict banner shown.
    fireEvent.click(screen.getByRole('button', { name: /Save topic/i }))
    await waitFor(() => expect(document.querySelector('[data-pelago-draft-conflict="true"]')).not.toBeNull())
    expect(restoredBox.value).toBe('# my draft')

    // Overwrite hits pendingApproval -> draft stays intact!
    fireEvent.click(screen.getByRole('button', { name: /Overwrite with my draft/i }))
    await waitFor(() => expect(mocks.saveTopic).toHaveBeenNthCalledWith(2, 'arch.md', '# my draft', undefined, sig2))
    expect(restoredBox.value).toBe('# my draft')

    // Delete clears draft cleanly.
    fireEvent.click(screen.getByRole('button', { name: /Delete topic/i }))
    fireEvent.click(screen.getByRole('button', { name: /Confirm delete/i }))
    await waitFor(() => expect(mocks.deleteTopic).toHaveBeenCalledWith('arch.md', undefined))
  })

  it('shares one live encrypted draft between Org PelagoDepartmentMemoryTab and War-Room DepartmentMemoryEditor', async () => {
    const sig1 = getDiskBaselineSignature('- Base rule')
    const sig2 = getDiskBaselineSignature('- Remote update')
    mocks.fetchDeptMemory.mockResolvedValue({
      deptId: sampleDept.deptId,
      text: '- Base rule',
      signature: sig1
    })
    mocks.saveDeptMemory
      .mockResolvedValueOnce({ ok: false, conflict: true, text: '- Remote update', signature: sig2 })
      .mockResolvedValueOnce({ ok: true, deptId: sampleDept.deptId, text: '- Shared edit', signature: 'sig-3' })

    const orgView = render(
      <PelagoDepartmentMemoryTab
        deptId={sampleDept.deptId}
        deptName={sampleDept.name}
        target={{ kind: 'local' }}
      />
    )
    const orgInput = (await screen.findByRole('textbox')) as HTMLTextAreaElement
    await waitFor(() => expect(orgInput.value).toBe('- Base rule'))
    fireEvent.change(orgInput, { target: { value: '- Shared edit' } })
    orgView.unmount()

    // War-Room editor mounts on same [hostId, deptId] scope and immediately sees the unsaved draft!
    render(
      <DepartmentMemoryEditor
        dept={sampleDept}
        hostId="local"
        target={{ kind: 'local' }}
        offline={false}
      />
    )
    const warroomInput = (await screen.findByRole('textbox')) as HTMLTextAreaElement
    await waitFor(() => expect(warroomInput.value).toBe('- Shared edit'))

    // Save triggers CAS conflict -> overwrite succeeds with latest signature sig2.
    fireEvent.click(screen.getByRole('button', { name: /Save memory/i }))
    await waitFor(() => expect(document.querySelector('[data-pelago-draft-conflict="true"]')).not.toBeNull())
    fireEvent.click(screen.getByRole('button', { name: /Overwrite with my draft/i }))
    await waitFor(() =>
      expect(mocks.saveDeptMemory).toHaveBeenNthCalledWith(
        2,
        { deptId: sampleDept.deptId, text: '- Shared edit', expectedSignature: sig2 },
        { kind: 'local' }
      )
    )
  })

  it('handles ChannelPurposeEditor external updates, CAS conflicts, and pelago-discard-confirmed', async () => {
    const meta1: PelagoGroupMetaRecord = {
      groupId: sampleGroup.id,
      kind: 'squad',
      customKindLabel: null,
      leaderBotId: null,
      purpose: 'Agreement v1',
      updatedAt: 1
    }
    const meta2: PelagoGroupMetaRecord = { ...meta1, purpose: 'Agreement v2 external', updatedAt: 2 }
    mocks.setGroupMeta.mockResolvedValue({
      ok: true,
      groupMeta: { ...meta2, purpose: 'My agreement' },
      purposeSignature: getDiskBaselineSignature('My agreement')
    })

    const { rerender, container } = render(
      <ChannelPurposeEditor
        group={sampleGroup}
        groupMeta={meta1}
        target={{ kind: 'local' }}
        offline={false}
      />
    )
    const box = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'My agreement' } })

    // External groupMeta update while dirty -> conflict banner appears, draft preserved!
    rerender(
      <ChannelPurposeEditor
        group={sampleGroup}
        groupMeta={meta2}
        target={{ kind: 'local' }}
        offline={false}
      />
    )
    expect(container.querySelector('[data-pelago-draft-conflict="true"]')).not.toBeNull()
    expect(box.value).toBe('My agreement')

    // Global Esc discard event clears draft and returns to disk value.
    const dirtySection = container.querySelector('[data-pelago-unsaved-dirty="true"]')
    expect(dirtySection).not.toBeNull()
    dirtySection!.dispatchEvent(new Event('pelago-discard-confirmed'))
    await waitFor(() => expect(box.value).toBe('Agreement v2 external'))
  })

  it('auto-reopens inline fact edit draft on reload and surfaces missing-fact conflict recovery', async () => {
    const parts = ['local', '/shared', sha256Base64UrlSync('Vanished fact')]
    factEditScopedDrafts.set(
      draftScopeKey(parts),
      {
        text: 'Edited vanished fact',
        baselineSignature: getDiskBaselineSignature('Vanished fact'),
        baselineText: 'Vanished fact',
        savedAt: Date.now()
      },
      parts
    )
    mocks.editSharedMemory.mockResolvedValue({
      ok: false,
      conflict: true,
      reason: 'fact_missing_or_changed'
    })
    mocks.addSharedMemory.mockResolvedValue({ alreadyInMemory: false, line: '- Edited vanished fact' })
    const onReload = vi.fn(async () => {})

    render(
      <ZtcSharedMemoryTab
        folder="/shared"
        memory={'- Vanished fact\n'}
        topics={[]}
        onReload={onReload}
      />
    )

    // Auto-reopens inline edit input with persisted draft!
    const editInput = (await screen.findByLabelText('Edit shared memory fact')) as HTMLInputElement
    expect(editInput.value).toBe('Edited vanished fact')

    // Save triggers server conflict -> shows Save as new memory recovery action without losing text!
    fireEvent.click(screen.getByRole('button', { name: 'Save fact' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /Save as new memory/i })).toBeTruthy())
    expect(editInput.value).toBe('Edited vanished fact')

    fireEvent.click(screen.getByRole('button', { name: /Save as new memory/i }))
    await waitFor(() => expect(mocks.addSharedMemory).toHaveBeenCalledWith('Edited vanished fact', undefined))
    expect(factEditScopedDrafts.get(draftScopeKey(parts))).toBeUndefined()
  })
})
