// Tasks of one batch are often made within one millisecond. Accepting the batch read them by their last change, so the
// one that reported last came first.
import { expect, it } from 'vitest'
import { PelagoOrgStore } from './pelago-org-store'

it('lists the tasks of a batch in the order they were handed out, also those of the same moment', () => {
  const store = PelagoOrgStore.open(':memory:')
  try {
    const titles = Array.from({ length: 12 }, (_, index) => `Task ${index}`)
    for (const title of titles) {
      store.createDelegation(
        { batchId: 'b', issuerBotId: 'lead', assigneeBotId: 'member', title, body: 'Do it' },
        1_000
      )
    }
    const whole = store.listBatchDelegations({
      batchId: 'b',
      issuerBotId: 'lead',
      parentDelegationId: null
    })
    expect(whole.map(({ title }) => title)).toEqual(titles)

    whole.forEach(({ delegationId }, index) =>
      store.updateDelegation(delegationId, { status: 'submitted' }, 2_000 + index)
    )
    const listed = store.listDelegations({ batchId: 'b' })
    expect(listed.map(({ title }) => title)).toEqual(titles)
    expect(store.listDelegations({ botId: 'member' })[0]?.title).toBe('Task 11')
  } finally {
    store.dispose()
  }
})
