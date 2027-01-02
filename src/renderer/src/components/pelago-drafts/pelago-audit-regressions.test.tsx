// @vitest-environment happy-dom
// Regression tests covering Track 1 Independent Adversarial Code Audit findings (P1-1..P1-7, P2-1..P2-5).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import type * as BotHostsModule from '@/lib/bot-hosts'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../../shared/ztc-bots/pelago-department-schema'

const mocks = vi.hoisted(() => ({
  readHub: vi.fn(),
  saveSoul: vi.fn(),
  readTopic: vi.fn(),
  saveTopic: vi.fn(),
  deleteTopic: vi.fn(),
  fetchDeptMemory: vi.fn(),
  saveDeptMemory: vi.fn(),
  setGroupMeta: vi.fn(),
  addSharedMemory: vi.fn(),
  editSharedMemory: vi.fn(),
  forgetSharedMemory: vi.fn(),
  callBotRpc: vi.fn(),
  refreshBotHostGroups: vi.fn(),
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
  readZtcSharedHub: (...args: unknown[]) => mocks.readHub(...args),
  saveZtcSharedSoul: (...args: unknown[]) => mocks.saveSoul(...args),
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
  setPelagoGroupMeta: (...args: unknown[]) => mocks.setGroupMeta(...args),
  upsertPelagoDepartment: vi.fn(async () => ({})),
  deletePelagoDepartment: vi.fn(async () => ({ deleted: true })),
  syncPelagoDepartmentChannelRpc: vi.fn(async () => ({ channelSync: { groupId: null, status: 'ok', memberCount: 0 } }))
}))

vi.mock('@/lib/bots-changed-window-event', () => ({ onBotsChanged: () => () => {} }))
vi.mock('@/components/settings/bots/ztc-shared/PelagoMemorySuggestionsBar', () => ({
  PelagoMemorySuggestionsBar: () => null
}))
vi.mock('@/components/settings/bots/ztc-shared/PelagoSharedBrainSideRail', () => ({
  PelagoSharedBrainSideRail: () => null
}))
vi.mock('@/lib/bot-hosts', async (importOriginal) => {
  const actual = await importOriginal<typeof BotHostsModule>()
  return {
    ...actual,
    callBotRpc: (...args: unknown[]) => mocks.callBotRpc(...args)
  }
})
vi.mock('@/lib/bot-group-list', () => ({
  refreshBotHostGroups: (...args: unknown[]) => mocks.refreshBotHostGroups(...args),
  useBotGroups: () => []
}))

import { PelagoDepartmentMemorySection } from '@/components/pelago-org/PelagoDepartmentMemorySection'
import { PelagoDepartmentMemoryTab } from '@/components/pelago-org/PelagoDepartmentMemoryTab'
import { PelagoOrgDepartmentInspector } from '@/components/pelago-org/PelagoOrgDepartmentInspector'
import { resolvePelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { registerActiveFactEdit, unregisterActiveFactEdit } from '@/components/settings/bots/ztc-shared/fact-edit-manifest'
import { draftKey, soulDrafts } from '@/components/settings/bots/ztc-shared/shared-hub-drafts'
import { ZtcSharedBotHubCard } from '@/components/settings/bots/ztc-shared/ZtcSharedBotHubCard'
import { ZtcSharedMemoryTab } from '@/components/settings/bots/ztc-shared/ZtcSharedMemoryTab'
import { ZtcSharedTopicEditor } from '@/components/settings/bots/ztc-shared/ZtcSharedTopicEditor'
import { usePelagoDashboardEscape } from '@/components/ztc-dashboard/use-pelago-dashboard-escape'
import { deleteBotGroup } from '@/lib/bot-group-catalog'
import { resetPreCasRemoteHostsForTest } from '@/lib/drafts/cas-compat'
import {
  channelPurposeScopedDrafts,
  clearScopedDraft,
  deptMemoryScopedDrafts,
  draftScopeKey,
  factEditScopedDrafts,
  sha256Base64UrlSync
} from '@/lib/drafts/encrypted-scoped-drafts'
import { ChannelPurposeEditor } from '@/pelago-shell/PelagoChannelPurposeEditor'

const makeDept = (deptId: string, name = 'Engineering'): PelagoDepartmentRecord => ({
  deptId,
  name,
  kind: 'department',
  kindLabel: null,
  parentDeptId: null,
  headBotId: null,
  linkedGroupId: null,
  autoSyncChannel: false,
  charter: null,
  accentToken: 'primary',
  sortOrder: 0,
  modelPolicy: null,
  createdAt: 1,
  updatedAt: 1
})

const makeGroup = (id: string, hostId: string = 'local'): BotGroup =>
  ({
    id,
    name: 'Squad',
    hostId,
    folderWorkspaceId: 'fw-1',
    members: [],
    replyMode: { kind: 'all' },
    createdAt: 1
  }) as unknown as BotGroup

beforeEach(() => {
  vi.clearAllMocks()
  resetPreCasRemoteHostsForTest()
})

afterEach(() => {
  cleanup()
  clearScopedDraft('topic', ['env:old-host', '/shared', 'legacy.md'])
  clearScopedDraft('topic', ['local', '/shared', 'raced.md'])
  clearScopedDraft('dept-memory', ['runtime:old-host', 'dept-old'])
  clearScopedDraft('dept-memory', ['local', 'dept-conflict'])
  clearScopedDraft('dept-memory', ['local', 'dept-discard'])
  clearScopedDraft('dept-memory', ['local', 'dept-hub-a'])
  clearScopedDraft('channel-purpose', ['runtime:old-host', 'grp-old'])
  clearScopedDraft('channel-purpose', ['local', 'grp-hydrate'])
  clearScopedDraft('channel-purpose', ['local', 'grp-delete'])
  clearScopedDraft('soul', ['local', '/crlf/_shared'])
  clearScopedDraft('soul', ['local', '/bcast/_shared'])
})

describe('Pillar 1 Track 1 Audit Regressions', () => {
  it('[P1-1] omits expectedSignature on pre-CAS remote orcad for topic & dept memory, and retries ChannelPurposeEditor without expectedPurposeSignature', async () => {
    const remoteTarget = { kind: 'environment' as const, environmentId: 'old-host' }
    // Topic read without signature => pre-CAS remote host => save omits expectedSignature.
    mocks.readTopic.mockResolvedValue({ name: 'legacy.md', content: '# Old' })
    mocks.saveTopic.mockResolvedValue({ saved: 'legacy.md' })
    render(<ZtcSharedTopicEditor topics={['legacy.md']} folder="/shared" target={remoteTarget} onSaved={vi.fn(async () => {})} />)
    fireEvent.click(screen.getByRole('button', { name: /memory\/legacy\.md/i }))
    const topicBox = (await screen.findByLabelText('memory/legacy.md')) as HTMLTextAreaElement
    fireEvent.change(topicBox, { target: { value: '# Edited on old host' } })
    fireEvent.click(screen.getByRole('button', { name: /Save topic/i }))
    await waitFor(() =>
      expect(mocks.saveTopic).toHaveBeenCalledWith('legacy.md', '# Edited on old host', remoteTarget, undefined)
    )
    cleanup()

    // Department memory read without signature => save omits expectedSignature.
    mocks.fetchDeptMemory.mockResolvedValue({ deptId: 'dept-old', text: 'v1' })
    mocks.saveDeptMemory.mockResolvedValue({ deptId: 'dept-old', text: 'v2' })
    render(<PelagoDepartmentMemoryTab deptId="dept-old" deptName="Old" target={remoteTarget} />)
    const deptBox = (await screen.findByRole('textbox')) as HTMLTextAreaElement
    await waitFor(() => expect(deptBox.value).toBe('v1'))
    fireEvent.change(deptBox, { target: { value: 'v2' } })
    fireEvent.click(screen.getByRole('button', { name: /Save Department Memory/i }))
    await waitFor(() =>
      expect(mocks.saveDeptMemory).toHaveBeenCalledWith({ deptId: 'dept-old', text: 'v2' }, remoteTarget)
    )
    cleanup()

    // ChannelPurposeEditor remote unrecognized-key retry + host caching.
    mocks.setGroupMeta
      .mockRejectedValueOnce(new Error("Unrecognized key(s) in object: 'expectedPurposeSignature'"))
      .mockResolvedValue({ groupMeta: { groupId: 'grp-old', purpose: 'P2' } })
    render(
      <ChannelPurposeEditor
        group={makeGroup('grp-old', 'runtime:old-host')}
        groupMeta={{ groupId: 'grp-old', kind: 'squad', customKindLabel: null, leaderBotId: null, purpose: 'P1', updatedAt: 1 }}
        target={remoteTarget}
        offline={false}
      />
    )
    const purposeBox = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.change(purposeBox, { target: { value: 'P2' } })
    fireEvent.click(screen.getByRole('button', { name: /Save agreement/i }))
    await waitFor(() => expect(mocks.setGroupMeta).toHaveBeenCalledTimes(2))
    expect(mocks.setGroupMeta).toHaveBeenNthCalledWith(2, { groupId: 'grp-old', purpose: 'P2' }, remoteTarget)
  })

  it('[P1-2] keeps conflict banner and disk v2 intact when keepMine overwrite hits pendingApproval or network error', async () => {
    const sig1 = getDiskBaselineSignature('disk-v1')
    const sig2 = getDiskBaselineSignature('disk-v2-external')
    mocks.fetchDeptMemory.mockResolvedValue({ deptId: 'dept-conflict', text: 'disk-v1', signature: sig1 })
    mocks.saveDeptMemory
      .mockResolvedValueOnce({ ok: false, conflict: true, text: 'disk-v2-external', signature: sig2 })
      .mockResolvedValueOnce({ pendingApproval: true, proposal: { proposalId: 'P-1' } })

    render(<PelagoDepartmentMemoryTab deptId="dept-conflict" deptName="Conf" target={{ kind: 'local' }} />)
    const box = (await screen.findByRole('textbox')) as HTMLTextAreaElement
    await waitFor(() => expect(box.value).toBe('disk-v1'))
    fireEvent.change(box, { target: { value: 'my-draft' } })
    fireEvent.click(screen.getByRole('button', { name: /Save Department Memory/i }))

    await waitFor(() => expect(document.querySelector('[data-pelago-draft-conflict="true"]')).not.toBeNull())
    // Click Overwrite -> server returns pendingApproval -> conflict banner MUST remain visible with disk-v2-external!
    fireEvent.click(screen.getByRole('button', { name: /Overwrite with my draft/i }))
    await waitFor(() => expect(mocks.saveDeptMemory).toHaveBeenCalledTimes(2))
    expect(document.querySelector('[data-pelago-draft-conflict="true"]')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Compare diff/i }))
    expect(screen.getByText('disk-v2-external')).toBeTruthy()
    expect(box.value).toBe('my-draft')
  })

  it('[P1-3] clears dept-memory draft on confirmed Discard in PelagoOrgDepartmentInspector and PelagoDepartmentMemorySection', async () => {
    const dept = makeDept('dept-discard', 'Discard Dept')
    mocks.fetchDeptMemory.mockResolvedValue({ deptId: dept.deptId, text: 'initial', signature: getDiskBaselineSignature('initial') })
    const onClose = vi.fn()
    render(
      <PelagoOrgDepartmentInspector
        department={dept}
        bots={[]}
        departments={[dept]}
        terms={resolvePelagoOrgTerminology(undefined)}
        target={{ kind: 'local' }}
        onOpenChannel={vi.fn()}
        onAddSubDept={vi.fn()}
        onChanged={vi.fn(async () => {})}
        onClose={onClose}
      />
    )
    const memoryTab = screen.getByRole('tab', { name: /Department Memory/i })
    fireEvent.mouseDown(memoryTab, { button: 0 })
    fireEvent.click(memoryTab)
    const memBox = (await screen.findByLabelText(/Discard Dept department memory/i)) as HTMLTextAreaElement
    await waitFor(() => expect(memBox.value).toBe('initial'))
    fireEvent.change(memBox, { target: { value: 'dirty edit' } })
    expect(deptMemoryScopedDrafts.get(draftScopeKey(['local', dept.deptId]))?.text).toBe('dirty edit')

    // Switch back to Profile tab -> triggers unsaved banner -> confirm Discard!
    const infoTab = screen.getByRole('tab', { name: /Profile & Members/i })
    fireEvent.mouseDown(infoTab, { button: 0 })
    fireEvent.click(infoTab)
    fireEvent.click(await screen.findByRole('button', { name: /Discard/i }))
    await waitFor(() => expect(deptMemoryScopedDrafts.get(draftScopeKey(['local', dept.deptId]))).toBeUndefined())
    cleanup()

    // Now verify PelagoDepartmentMemorySection clears draft when switching departments with confirmed discard!
    const deptA = makeDept('dept-hub-a', 'Hub A')
    const deptB = makeDept('dept-hub-b', 'Hub B')
    mocks.fetchDeptMemory.mockResolvedValue({ deptId: deptA.deptId, text: 'base', signature: getDiskBaselineSignature('base') })
    const confirmTrue = vi.fn(async () => true)
    const onSelect = vi.fn()
    render(
      <ConfirmationDialogContext.Provider value={confirmTrue}>
        <PelagoDepartmentMemorySection
          hostId="local"
          target={{ kind: 'local' }}
          departments={[deptA, deptB]}
          deptId={null}
          onSelect={onSelect}
        />
      </ConfirmationDialogContext.Provider>
    )
    const hubBox = (await screen.findByLabelText(/Hub A department memory/i)) as HTMLTextAreaElement
    await waitFor(() => expect(hubBox.value).toBe('base'))
    fireEvent.change(hubBox, { target: { value: 'hub dirty' } })
    expect(deptMemoryScopedDrafts.get(draftScopeKey(['local', 'dept-hub-a']))?.text).toBe('hub dirty')
    fireEvent.click(screen.getByRole('button', { name: /Hub B/i }))
    await waitFor(() => expect(deptMemoryScopedDrafts.get(draftScopeKey(['local', 'dept-hub-a']))).toBeUndefined())
    expect(onSelect).toHaveBeenCalledWith('dept-hub-b')
  })

  it('[P1-4 & P1-5] keeps non-conflict inline edit when filtered out, and recovers deleted & page-2 (>50) fact edits via encrypted manifest', async () => {
    mocks.editSharedMemory.mockResolvedValue({ ok: true })
    const onReload = vi.fn(async () => {})

    // P1-4: filter hides edited fact from filteredFacts, yet allFacts still has it -> missingOnDisk MUST stay false!
    render(
      <ZtcSharedMemoryTab
        folder="/p14"
        memory={'- Alpha target fact\n- Beta other fact\n'}
        topics={[]}
        onReload={onReload}
      />
    )
    const editButtons = screen.getAllByRole('button', { name: /Edit shared fact/i })
    fireEvent.click(editButtons[0])
    const editInput = (await screen.findByLabelText('Edit shared memory fact')) as HTMLInputElement
    fireEvent.change(editInput, { target: { value: 'Alpha updated in place' } })

    const searchInput = screen.getByLabelText(/Search shared memory/i)
    fireEvent.change(searchInput, { target: { value: 'Beta' } })
    await waitFor(() => expect(screen.queryByText('Alpha target fact')).toBeNull())
    expect(document.querySelector('[data-pelago-draft-conflict="true"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save fact' }))
    await waitFor(() =>
      expect(mocks.editSharedMemory).toHaveBeenCalledWith('Alpha target fact', 'Alpha updated in place', undefined)
    )
    cleanup()

    // P1-5a: deleted-on-disk fact recovers via encrypted manifest into orphanedEditCard!
    const deletedFact = 'Fact deleted while offline'
    const delParts = ['local', '/p15-del', sha256Base64UrlSync(deletedFact)]
    factEditScopedDrafts.set(
      draftScopeKey(delParts),
      { text: 'Recovered orphan draft', baselineSignature: getDiskBaselineSignature(deletedFact), savedAt: Date.now() },
      delParts
    )
    registerActiveFactEdit('local', '/p15-del', deletedFact)
    render(<ZtcSharedMemoryTab folder="/p15-del" memory={'- Remaining fact\n'} topics={[]} onReload={onReload} />)
    const orphanInput = (await screen.findByLabelText('Edit shared memory fact')) as HTMLInputElement
    expect(orphanInput.value).toBe('Recovered orphan draft')
    expect(screen.getByRole('button', { name: /Save as new memory/i })).toBeTruthy()
    unregisterActiveFactEdit('local', '/p15-del', deletedFact)
    clearScopedDraft('fact-edit', delParts)
    cleanup()

    // P1-5b: fact past page 1 (index 55 > 50) recovers & auto-expands via encrypted manifest!
    const lines = Array.from({ length: 60 }, (_, idx) => `- Fact number ${idx + 1}`).join('\n')
    const deepFact = 'Fact number 56'
    const deepParts = ['local', '/p15-deep', sha256Base64UrlSync(deepFact)]
    factEditScopedDrafts.set(
      draftScopeKey(deepParts),
      { text: 'Fact number 56 edited', baselineSignature: getDiskBaselineSignature(deepFact), savedAt: Date.now() },
      deepParts
    )
    registerActiveFactEdit('local', '/p15-deep', deepFact)
    render(<ZtcSharedMemoryTab folder="/p15-deep" memory={`${lines}\n`} topics={[]} onReload={onReload} />)
    const deepInput = (await screen.findByLabelText('Edit shared memory fact')) as HTMLInputElement
    expect(deepInput.value).toBe('Fact number 56 edited')
    expect(document.querySelector('[data-pelago-draft-conflict="true"]')).toBeNull()
    unregisterActiveFactEdit('local', '/p15-deep', deepFact)
    clearScopedDraft('fact-edit', deepParts)
  })

  it('[P1-7 & P2-4] reflects cross-window SOUL draft updates and ignores CRLF-only differences while keeping raw signature', async () => {
    const rawCrlf = 'Line 1\r\nLine 2'
    const rawSig = getDiskBaselineSignature(rawCrlf)
    mocks.readHub.mockResolvedValue({
      folder: '/crlf/_shared',
      soul: rawCrlf,
      soulSignature: rawSig,
      memory: '',
      topics: [],
      defaults: {},
      sharedSkills: []
    })
    mocks.saveSoul.mockResolvedValue({ ok: true, soulSignature: 'sig-next' })

    const { container } = render(<ZtcSharedBotHubCard activeTab="instructions" />)
    const box = (await screen.findByRole('textbox')) as HTMLTextAreaElement
    // Browser textarea converts CRLF to LF -> changing to LF-only text MUST NOT mark dirty!
    fireEvent.change(box, { target: { value: 'Line 1\nLine 2' } })
    expect(container.querySelector('[data-pelago-unsaved-dirty="true"]')).toBeNull()

    // Cross-window store update (simulating BroadcastChannel update) reflects live in SOUL textarea!
    act(() => {
      soulDrafts.set(draftKey('local', '/crlf/_shared'), {
        text: 'Line 1\nLine 2\nFrom Window B',
        soul: rawCrlf,
        soulSignature: rawSig
      })
    })
    await waitFor(() => expect(box.value).toBe('Line 1\nLine 2\nFrom Window B'))

    // Saving still sends raw CRLF disk signature so server CAS succeeds!
    fireEvent.click(screen.getByRole('button', { name: /Save/i }))
    await waitFor(() =>
      expect(mocks.saveSoul).toHaveBeenCalledWith('Line 1\nLine 2\nFrom Window B', rawSig, undefined)
    )
  })

  it('[P2-1] dispatches pelago-discard-confirmed to ALL visible dirty editors and skips hidden ones', async () => {
    const onEscape = vi.fn()
    const onVisibleA = vi.fn()
    const onVisibleB = vi.fn()
    const onHidden = vi.fn()
    const confirmTrue = vi.fn(async () => true)

    function MultiEditorHarness() {
      usePelagoDashboardEscape({ enabled: true, suppressed: false, onEscape })
      return (
        <>
          <div data-testid="hidden" data-pelago-unsaved-dirty="true" hidden />
          <div data-testid="vis-a" data-pelago-unsaved-dirty="true" />
          <div data-testid="vis-b" data-pelago-unsaved-dirty="true" />
        </>
      )
    }

    render(
      <ConfirmationDialogContext.Provider value={confirmTrue}>
        <MultiEditorHarness />
      </ConfirmationDialogContext.Provider>
    )
    const hiddenEl = screen.getByTestId('hidden')
    const visA = screen.getByTestId('vis-a')
    const visB = screen.getByTestId('vis-b')
    hiddenEl.getClientRects = () => ({ length: 0 }) as unknown as DOMRectList
    visA.getClientRects = () => ({ length: 1 }) as unknown as DOMRectList
    visB.getClientRects = () => ({ length: 1 }) as unknown as DOMRectList
    hiddenEl.addEventListener('pelago-discard-confirmed', onHidden)
    visA.addEventListener('pelago-discard-confirmed', onVisibleA)
    visB.addEventListener('pelago-discard-confirmed', onVisibleB)

    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(onEscape).toHaveBeenCalledOnce())
    expect(onVisibleA).toHaveBeenCalledOnce()
    expect(onVisibleB).toHaveBeenCalledOnce()
    expect(onHidden).not.toHaveBeenCalled()
  })

  it('[P2-2 & P2-3 & P2-5] prevents create-topic clobber, guards ChannelPurpose hydration/optimistic reset, and clears draft on deleteBotGroup', async () => {
    // P2-2: creating topic that appeared concurrently opens existing content instead of clobbering.
    mocks.saveTopic.mockResolvedValueOnce({
      ok: false,
      conflict: true,
      content: '# External content',
      signature: getDiskBaselineSignature('# External content')
    })
    render(<ZtcSharedTopicEditor topics={[]} folder="/shared" onSaved={vi.fn(async () => {})} />)
    fireEvent.click(screen.getByRole('button', { name: /New topic/i }))
    fireEvent.change(screen.getByRole('textbox', { name: /New topic/i }), { target: { value: 'raced' } })
    fireEvent.click(screen.getByRole('button', { name: /^Create$/i }))
    const racedBox = (await screen.findByLabelText('memory/raced.md')) as HTMLTextAreaElement
    expect(racedBox.value).toBe('# External content')
    cleanup()

    // P2-3: clearing draft to "" before groupMeta hydrates is NOT auto-deleted; then after hydration it stays dirty!
    const parts = ['local', 'grp-hydrate']
    const key = draftScopeKey(parts)
    channelPurposeScopedDrafts.set(
      key,
      { text: '', baselineSignature: getDiskBaselineSignature('Existing purpose'), savedAt: Date.now() },
      parts
    )
    const meta: PelagoGroupMetaRecord = {
      groupId: 'grp-hydrate',
      kind: 'squad',
      customKindLabel: null,
      leaderBotId: null,
      purpose: 'Existing purpose',
      updatedAt: 1
    }
    const { rerender } = render(
      <ChannelPurposeEditor group={makeGroup('grp-hydrate')} groupMeta={null} groupMetaLoaded={false} target={{ kind: 'local' }} offline={false} />
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(channelPurposeScopedDrafts.get(key)).toBeDefined()
    rerender(
      <ChannelPurposeEditor group={makeGroup('grp-hydrate')} groupMeta={meta} groupMetaLoaded={true} target={{ kind: 'local' }} offline={false} />
    )
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('')
    expect(channelPurposeScopedDrafts.get(key)?.text).toBe('')

    // P2-5: deleteBotGroup clears channel-purpose draft for deleted group.
    const delParts = ['local', 'grp-delete']
    channelPurposeScopedDrafts.set(
      draftScopeKey(delParts),
      { text: 'Unsaved agreement', baselineSignature: getDiskBaselineSignature(''), savedAt: Date.now() },
      delParts
    )
    mocks.callBotRpc.mockResolvedValueOnce({ deleted: true })
    mocks.refreshBotHostGroups.mockResolvedValueOnce(undefined)
    await deleteBotGroup(makeGroup('grp-delete'))
    expect(channelPurposeScopedDrafts.get(draftScopeKey(delParts))).toBeUndefined()
  })
})
