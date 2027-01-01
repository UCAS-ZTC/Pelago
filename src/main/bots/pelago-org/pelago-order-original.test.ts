import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type {
  PelagoDelegationRecord,
  PelagoDelegationSharedFile
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { botNames, orderContextOf } from './pelago-delegation-order'
import { buildPelagoDirectivePrompt } from './pelago-delegation-prompts'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'
import { askedForLines } from './pelago-order-original'

const NOW = 1_800_000_000_000
const ASKED = '做物品清单（Excel，数量、单价、金额用公式），底稿是 D:\\mine\\fair.md。'
const HANDED_ON = '金额和合计用公式，数量照附件。'
const LEAD = { id: 'exec', name: '执行处主管', folder: 'exec' } as unknown as Bot
const copy = (path: string, sourcePath: string): PelagoDelegationSharedFile =>
  ({ name: 'fair.md', path, sourcePath, sizeBytes: 1 }) as PelagoDelegationSharedFile

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const clean of cleanups.splice(0).toReversed()) {
    clean()
  }
})

function orders() {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-original-'))
  const store = PelagoOrgStore.open(join(dir, 'org.sqlite'))
  cleanups.push(
    () => rmSync(dir, { recursive: true, force: true }),
    () => store.dispose()
  )
  const hand = (
    from: string | null, to: string, body: string, parent: PelagoDelegationRecord | null, file: PelagoDelegationSharedFile
  ): PelagoDelegationRecord => {
    const made = store.createDelegation(
      {
        batchId: null, parentDelegationId: parent?.delegationId ?? null, issuerBotId: from, issuerSessionId: null,
        assigneeBotId: to, title: '物品清单', body, acceptanceCriteria: null, notifyPolicy: 'each', grantScopes: [],
        depth: (parent?.depth ?? 0) + 1, maxRevisions: 3, timeoutMs: 60_000
      } as Parameters<PelagoOrgStore['createDelegation']>[0],
      NOW
    )
    return store.updateDelegation(made.delegationId, { sharedFilesJson: JSON.stringify([file]) }, NOW)!
  }
  const owner = hand(null, 'chief', ASKED, null, copy('C:\\chief\\fair.md', 'D:\\mine\\fair.md'))
  const lead = hand('chief', 'exec', HANDED_ON, owner, copy('C:\\exec\\fair.md', 'C:\\chief\\fair.md'))
  const member = hand('exec', 'servers', '数椅子。', lead, copy('C:\\servers\\fair.md', 'C:\\exec\\fair.md'))
  return { store, remote: inProcessPelagoOrg(() => store), owner, lead, member }
}

describe('what the owner asked for', () => {
  it('stands beside the result when it is judged, with what the owner said later', async () => {
    const { store, remote, owner, lead } = orders()
    store.saveOrderNote([owner.delegationId], {
      noteId: 'n', kind: 'change', fromBotId: 'chief', text: '照改。', ownerWords: '人数改成 60 人。', outside: false, createdAt: NOW
    })
    const text = (await askedForLines(remote, lead)).join('\n')
    expect(text).toContain('数量、单价、金额用公式')
    expect(text).toContain('Later: 人数改成 60 人。')
    expect(text).not.toContain(HANDED_ON)
    // The one who judges has a copy of the owner's file, and may not look where the owner keeps it.
    expect(text).toContain('C:\\chief\\fair.md')
    expect(text).not.toContain('D:\\mine')
  })

  it('names the file where each level has its own copy', async () => {
    const { remote, member } = orders()
    const text = buildPelagoDirectivePrompt(member, LEAD, {
      useNativeCollabTools: true,
      order: { context: await orderContextOf(remote, member), nameOf: botNames([LEAD]) }
    })
    expect(text).toContain('底稿是 C:\\servers\\fair.md')
    expect(text).not.toContain('D:\\mine')
    expect(text).toContain('got lost on the way to your part')
  })

  it('is left out when the owner judges or the matter is not theirs, and never stops a result', async () => {
    const { store, remote, owner } = orders()
    expect(await askedForLines(remote, owner)).toEqual([])
    const own = store.createDelegation({ ...owner, issuerBotId: 'chief', batchId: null, parentDelegationId: null } as never, NOW)
    expect(await askedForLines(remote, own)).toEqual([])
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const broken = { getDelegation: async () => { throw new Error('busy') }, listOrderNotes: async () => [] }
    expect(await askedForLines(broken as never, { ...own, parentDelegationId: 'p' })).toEqual([])
  })
})
