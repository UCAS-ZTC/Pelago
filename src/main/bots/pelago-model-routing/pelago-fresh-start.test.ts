// What keeps a chat in its thread although it rests: read from the company's real store.
import { afterEach, beforeEach, expect, it } from 'vitest'
import { commandGone, commandRunsOn } from '../../pelago-tools/background/background-commands'
import { inProcessPelagoOrg } from '../pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../pelago-org/pelago-org-store'
import { hasOpenWorkInChat } from './pelago-fresh-start'

let store: PelagoOrgStore
beforeEach(() => {
  store = PelagoOrgStore.open(':memory:')
})
afterEach(() => store.dispose())

const isOpen = () => {
  const org = inProcessPelagoOrg(() => store)
  return hasOpenWorkInChat(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these are the members it reads.
    { pelagoOrg: { store: () => org, listDelegations: (filter: object) => org.listDelegations(filter), listProposals: (...args: []) => org.listProposals(...args) } } as never,
    'lead',
    'chat-lead'
  )
}
const task = (issuer: string, assignee: string) =>
  store.createDelegation({
    issuerBotId: issuer,
    issuerSessionId: `chat-${issuer}`,
    assigneeBotId: assignee,
    assigneeSessionId: `chat-${assignee}`,
    title: 'List',
    body: 'Make the list.'
  })

it('is nothing in a chat of which nothing is out', async () => {
  expect(await isOpen()).toBe(false)
  task('chief', 'writer')
  expect(await isOpen()).toBe(false)
})

it('is work handed out from it, and its own order until that is accepted', async () => {
  task('lead', 'writer')
  expect(await isOpen()).toBe(true)
  store.dispose()
  store = PelagoOrgStore.open(':memory:')
  task('chief', 'lead')
  expect(await isOpen()).toBe(true)
})

it('is a command that still runs', async () => {
  commandRunsOn({ sessionId: 'chat-lead', id: 'build', label: 'build', startedAt: 1 })
  expect(await isOpen()).toBe(true)
  commandGone('chat-lead', 'build')
  expect(await isOpen()).toBe(false)
})

it('is also what cannot be read', async () => {
  const locked = async () => {
    throw new Error('locked')
  }
  const broken = { pelagoOrg: { listDelegations: locked, listProposals: async () => [], store: () => ({ hasOpenQuestionForSession: async () => false }) } }
  await expect(hasOpenWorkInChat(broken as never, 'lead', 'chat-lead')).rejects.toThrow('locked')
})
