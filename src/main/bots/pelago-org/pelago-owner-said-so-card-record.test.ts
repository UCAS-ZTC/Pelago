// The owner's answer on a card, read back from a real chat record: the card is no message, so a fake record hid for weeks
// that no answer on a card ever counted.
import { expect, it } from 'vitest'
import type { SqlAgentSessionJournal } from '../../native-chat/agent-session-journal/journal-sql-store'
import { checkOwnerSaidSo, type OwnerSaidSoActionRequest } from './pelago-owner-said-so'
import { BASE_TIME, CHAT, chatWith, identity, inTurn, turn } from './pelago-owner-said-so-record.test-fixture'

const card = (id: string, turnId: string, at: number, other: string) => ({
  identity: identity(id),
  observedAt: BASE_TIME + at,
  body: {
    kind: 'question',
    question: '要留哪几份？',
    options: ['甲', '乙', '丙'].map((name, index) => ({ id: `${index + 1}`, label: `方案-${name}.txt` })),
    freeTextQuestionId: 'q1',
    resolution: {
      state: 'resolved',
      selectedOptionId: 'question-group:x',
      answers: [{ questionId: 'q1', optionIds: [], other }],
      resolvedBy: 'desktop-renderer',
      resolvedAt: BASE_TIME + at + 1
    }
  },
  turnScope: inTurn(turnId)
})

const deleting = (name: string): OwnerSaidSoActionRequest => ({
  boundary: 'lasting_delete',
  actionKind: 'lasting_delete',
  destination: `/shared/${name}`,
  requiredDestinations: [{ primary: `/shared/${name}`, fileName: name, parentDirName: 'shared' }],
  isLastingDelete: true
})
const isFree = async (journal: SqlAgentSessionJournal, turnId: string, name: string): Promise<boolean> =>
  (await checkOwnerSaidSo(
    { sessionId: CHAT, turnId, governancePolicy: 'balanced', actsForOwner: true, request: deleting(name) },
    { readJournal: async () => journal.reads }
  )) !== null

it('finds the answer of this turn, and only of this turn', async () => {
  const journal = await chatWith([
    turn('t1', 0),
    card('card-1', 't1', 1, '留第 2 个，其他的删掉。'),
    turn('t2', 10),
    card('card-2', 't2', 11, '留第 1 个，其他的删掉。')
  ])
  expect(await isFree(journal, 't1', '方案-甲.txt')).toBe(true)
  expect(await isFree(journal, 't1', '方案-乙.txt')).toBe(false)
  expect(await isFree(journal, 't2', '方案-乙.txt')).toBe(true)
  expect(await isFree(journal, 't2', '方案-甲.txt')).toBe(false)
  expect(await isFree(journal, 't3', '方案-甲.txt')).toBe(false)
})
