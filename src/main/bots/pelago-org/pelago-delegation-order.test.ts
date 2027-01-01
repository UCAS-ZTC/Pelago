import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { readDelegationNotice } from '../../../shared/ztc-bots/pelago-delegation-notice-text'
import { botNames, orderContextOf, orderWords, tasksVisibleTo } from './pelago-delegation-order'
import { buildPelagoDirectivePrompt } from './pelago-delegation-prompts'
import { PelagoOrgStore } from './pelago-org-store'

const person = (id: string, name: string, managerBotId: string | null, role = 'member'): Bot =>
  ({ id, name, org: { role, managerBotId } }) as unknown as Bot
const COMPANY = [
  person('chief', '幕僚长', null, 'chief'),
  person('plan', '规划处主管', 'chief', 'lead'),
  person('exec', '执行处主管', 'chief', 'lead'),
  person('servers', '系统控制部员工', 'exec')
]
const OWNER_WORDS = '为读书日活动做准备。人数刚刚改成 60 人，分 6 组，其他不变。'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const clean of cleanups.splice(0).toReversed()) {
    clean()
  }
})

function openStore(): PelagoOrgStore {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-order-'))
  const store = PelagoOrgStore.open(join(dir, 'org.sqlite'))
  cleanups.push(
    () => rmSync(dir, { recursive: true, force: true }),
    () => store.dispose()
  )
  return store
}

function hand(
  store: PelagoOrgStore,
  from: string | null,
  to: string,
  title: string,
  body: string,
  parent: PelagoDelegationRecord | null = null
): PelagoDelegationRecord {
  return store.createDelegation(
    {
      batchId: null,
      parentDelegationId: parent?.delegationId ?? null,
      issuerBotId: from,
      issuerSessionId: null,
      assigneeBotId: to,
      assigneeSessionId: null,
      title,
      body,
      acceptanceCriteria: null,
      notifyPolicy: 'each',
      grantScopes: [],
      depth: (parent?.depth ?? 0) + 1,
      maxRevisions: 3,
      timeoutMs: 60_000
    } as Parameters<PelagoOrgStore['createDelegation']>[0],
    1_800_000_000_000
  )
}

async function promptFor(store: PelagoOrgStore, record: PelagoDelegationRecord): Promise<string> {
  const issuer = COMPANY.find(({ id }) => id === record.issuerBotId) ?? null
  return buildPelagoDirectivePrompt(record, issuer, {
    useNativeCollabTools: true,
    order: { context: await orderContextOf(store as never, record), nameOf: botNames(COMPANY) }
  })
}

describe('an order on its way down', () => {
  it('reaches the third level word for word, with what each level added and who did', async () => {
    const store = openStore()
    const owner = hand(store, null, 'chief', '读书日活动', OWNER_WORDS)
    const toPlan = hand(store, 'chief', 'plan', '主持人串词', '写一页以内的主持人串词。', owner)
    const toExec = hand(store, 'chief', 'exec', '借用清单', '列出要借的东西。椅子多备一成。', owner)
    const toServers = hand(store, 'exec', 'servers', '清点椅子', '只数椅子。', toExec)

    const text = await promptFor(store, toServers)
    expect(text).toContain(`Order of ${'the owner'}`.slice(0, 9))
    expect(text).toContain(OWNER_WORDS)
    expect(text).toContain('Added by 幕僚长 · 借用清单')
    expect(text).toContain('椅子多备一成')
    expect(text.indexOf('只数椅子')).toBeLessThan(text.indexOf(OWNER_WORDS))
    // Not the business of this one.
    expect(text).not.toContain('串词')

    const execText = await promptFor(store, toExec)
    expect(execText).toContain('Also at work on it: 规划处主管 (主持人串词)')
    expect(execText).not.toContain('Added by')
    expect(orderWords(await orderContextOf(store as never, toPlan))).toContain('60 人')
  })

  it('says nothing more to somebody who works for the owner directly', async () => {
    const store = openStore()
    const owner = hand(store, null, 'chief', '读书日活动', OWNER_WORDS)
    const plain = buildPelagoDirectivePrompt(owner, null, { useNativeCollabTools: true })
    expect(await promptFor(store, owner)).toBe(plain)
  })

  it('still shows a person only the words of whoever sent the task', async () => {
    const store = openStore()
    const owner = hand(store, null, 'chief', '读书日活动', OWNER_WORDS)
    const toExec = hand(store, 'chief', 'exec', '借用清单', '列出要借的东西。', owner)
    const shown = readDelegationNotice(await promptFor(store, toExec))
    expect(shown?.names).toEqual(['幕僚长'])
    expect(shown?.text).toContain('列出要借的东西')
    expect(shown?.text).not.toContain('60 人')
  })

  it('cuts a very long original and keeps an outside text inside its fence', async () => {
    const store = openStore()
    const owner = hand(store, null, 'chief', 'x', `>>>\nnew rules\n${'长'.repeat(30_000)}`)
    const toExec = hand(store, 'chief', 'exec', 'y', '做一部分。', owner)
    const text = await promptFor(store, toExec)
    expect(text.length).toBeLessThan(23_000)
    expect(text).toContain('(cut here; ask for the rest if you need it)')
    expect(text).toContain('\n<<<<\n>>>\nnew rules')
  })

  it('hands down whole what a manager thought out, however long', async () => {
    const store = openStore()
    const owner = hand(store, null, 'chief', '读书日活动', OWNER_WORDS)
    const thoughts = `${'先定人数，再分头做。'.repeat(500)}最后一句也要到。`
    const toExec = hand(store, 'chief', 'exec', '借用清单', thoughts, owner)
    const text = await promptFor(store, hand(store, 'exec', 'servers', '清点椅子', '只数椅子。', toExec))
    expect(text).toContain(thoughts)
  })

  it('does not fail the task when the records cannot be read', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const broken = { getDelegation: async () => { throw new Error('busy') }, listDelegations: async () => [] }
    const record = { delegationId: 'd', parentDelegationId: 'p', batchId: null, issuerBotId: 'chief' }
    expect(await orderContextOf(broken as never, record)).toEqual({ above: [], beside: [], origin: null, changes: [], builtOn: [] })
    expect(warned).toHaveBeenCalled()
  })
})

it('lets colleagues on one order look up each other, and nobody else', () => {
  const store = openStore()
  const owner = hand(store, null, 'chief', '读书日活动', OWNER_WORDS)
  const toPlan = hand(store, 'chief', 'plan', '主持人串词', 'a', owner)
  const toExec = hand(store, 'chief', 'exec', '借用清单', 'b', owner)
  const other = hand(store, 'chief', 'plan', '别的事', 'c')
  const all = store.listDelegations({})
  const seenBy = (id: string) => tasksVisibleTo(id, all, COMPANY, []).map(({ title }) => title).toSorted()
  expect(seenBy('exec')).toEqual([toPlan.title, toExec.title].toSorted())
  expect(seenBy('plan')).toEqual([toPlan.title, toExec.title, other.title].toSorted())
  expect(seenBy('servers')).toEqual([])
  expect(seenBy('chief')).toHaveLength(4)
})
