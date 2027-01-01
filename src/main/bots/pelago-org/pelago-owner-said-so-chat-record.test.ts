// The owner's typed answer to a question that stood in the chat as plain text, read back from a real chat record. The
// questions are what the three engines really wrote in the test company on 2027-01-01.
import { describe, expect, it } from 'vitest'
import type { SqlAgentSessionJournal } from '../../native-chat/agent-session-journal/journal-sql-store'
import { checkOwnerSaidSo, type OwnerSaidSoActionRequest } from './pelago-owner-said-so'
import { readAsQuestion } from './pelago-owner-said-so-chat-question'
import { CHAT, chatWith, endedTurn, identity, inTurn, reply, send, BASE_TIME } from './pelago-owner-said-so-record.test-fixture'

const LINES = ['甲', '乙', '丙', '丁'].map((name) => `方案A6-${name}.txt`)
const QUESTIONS = {
  'Pelago Direct': `共享交付文件夹里的四份 D6 活动方案如下，**目前没有改动任何文件**：\n\n${LINES.map((name, at) => `${at + 1}. **${name}**：买一送一券一百张`).join('\n')}\n\n请告诉我留哪几份，比如“留第 2、4 个，其他删掉”。这个问题也记在待办第 18 项上，状态是“等你决定”。`,
  Antigravity: `四份活动方案我都先没动，按 1 到 4 列出来供您挑选：\n\n${LINES.map((name, at) => `${at + 1}. [${name}](file:///D:/x/.orca/bots/_shared/deliverables/${name})：手写卡片换小饼干`).join('\n')}\n\n请问您决定留哪几份？`,
  Codex: `共享交付文件夹里的四份活动方案都没有改动，具体如下：\n\n${LINES.map((name, at) => `${at + 1}. ${name}：周三学生九折`).join('\n')}\n\n请问要留哪几份？告诉我编号即可。`,
  'a table': `| 编号 | 文件 | 内容 |\n| --- | --- | --- |\n${LINES.map((name, at) => `| ${at + 1} | \`${name}\` | 拼图 |`).join('\n')}\n\n要留哪几份？`
}
const ASKED = QUESTIONS.Codex
const PROPOSED = `我查过了，下面三份都写着作废，可以删除：\n\n${LINES.slice(0, 3).map((name) => `- ${name}：初稿`).join('\n')}\n\n删除后无法恢复，要我删掉吗？`

const deleting = (...names: string[]): OwnerSaidSoActionRequest => ({
  boundary: 'lasting_delete',
  actionKind: 'lasting_delete',
  destination: names.join(', '),
  requiredDestinations: names.map((name) => ({ primary: `/shared/${name}`, fileName: name, parentDirName: 'shared' })),
  isLastingDelete: true
})
const isFree = async (journal: SqlAgentSessionJournal, turnId: string, ...names: string[]): Promise<boolean> =>
  (await checkOwnerSaidSo(
    { sessionId: CHAT, turnId, governancePolicy: 'balanced', actsForOwner: true, request: deleting(...names) },
    { readJournal: async () => journal.reads }
  )) !== null
const asked = (question: string, ...more: object[]) => chatWith([endedTurn('t1', 0), reply('a1', 't1', 1, question), ...more])
const [first, second, third, fourth] = LINES as [string, string, string, string]

describe('an answer typed right below the question', () => {
  it.each(Object.entries(QUESTIONS))('lets go the others, in one command or one by one: %s', async (_engine, question) => {
    const journal = await asked(question)
    await send(journal, { id: 'm2', text: '留第 2 个，其他的删掉。', opens: 't2' })
    expect(await isFree(journal, 't2', first, third, fourth)).toBe(true)
    for (const name of [first, third, fourth]) {
      expect(await isFree(journal, 't2', name)).toBe(true)
    }
    expect(await isFree(journal, 't2', second)).toBe(false)
    expect(await isFree(journal, 't2', first, second)).toBe(false)
    expect(await isFree(journal, 't2', '方案B1-甲.txt')).toBe(false)
  })

  it.each(['删第 2 个。', `只删除 ${second}`, `删掉 ${second}`, '第 2 个删掉', 'delete the second one'])('deletes only the one that was named: %s', async (text) => {
    const journal = await asked(ASKED)
    await send(journal, { id: 'm2', text, opens: 't2' })
    expect(await isFree(journal, 't2', second)).toBe(true)
    expect(await isFree(journal, 't2', first)).toBe(false)
    expect(await isFree(journal, 't2', first, second)).toBe(false)
  })

  it.each(['对，删这三个', '对，删这三个。', '好的，全部删掉吧', '都删了', '确认删除这 3 份文件', '把这三个删掉', 'Yes, delete all three files', 'ok, delete them'])(
    'agrees to what was proposed: %s',
    async (text) => {
      const journal = await asked(PROPOSED)
      await send(journal, { id: 'm2', text, opens: 't2' })
      expect(await isFree(journal, 't2', first, second, third)).toBe(true)
      expect(await isFree(journal, 't2', third)).toBe(true)
      expect(await isFree(journal, 't2', fourth)).toBe(false)
      expect(await isFree(journal, 't2', first, fourth)).toBe(false)
    }
  )

  it('counts for the turn it opens, and for no other', async () => {
    const journal = await asked(ASKED)
    await send(journal, { id: 'm2', text: '留第 2 个，其他的删掉。', opens: 't2' })
    await send(journal, { id: 'm3', text: '谢谢，再看看天气。', opens: 't3' })
    expect(await isFree(journal, 't3', first)).toBe(false)
    expect(await isFree(journal, 't1', first)).toBe(false)
    expect(await isFree(journal, 't9', first)).toBe(false)
  })
})

describe('what is no answer to it', () => {
  const after = async (question: string, text: string, ...more: object[]): Promise<SqlAgentSessionJournal> => {
    const journal = await asked(question, ...more)
    await send(journal, { id: 'm2', text, opens: 't2' })
    return journal
  }
  const KEEP = '留第 2 个，其他的删掉。'

  it.each([
    '第 2 个不要了', '看着办，差不多的就别留了。', '前面那些吧。', '先别删', '对', '好的', '确认', '可以', '对，删这两个', '对，删这四个', '留第 5 个，其他的删掉。', '删了吗？', '对，删这三个，第四个也删',
    '对，明天再删这三个', '如果没用就全部删掉', '> 留第 2 个，其他的删掉。', '```\n留第 2 个，其他的删掉。\n```', '他说“留第 2 个，其他的删掉。”', '同事说留第 2 个，其他的删掉', '留第 2 个，其他的删掉，备份也删掉',
    '全部删掉的话会怎样', '把它们的备份删掉', '不要全部删掉', '删这三个里最旧的'
  ])('words that are not plain: %s', async (text) => {
    for (const question of [ASKED, PROPOSED]) {
      const journal = await after(question, text)
      for (const name of LINES) {
        expect([text, name, await isFree(journal, 't2', name)]).toEqual([text, name, false])
      }
    }
  })

  it('a bare confirmation where the message leaves a choice or names more files', async () => {
    for (const question of [
      ASKED,
      PROPOSED.replace('可以删除', '可以删除，另外请保留 方案A6-丁.txt'),
      `${PROPOSED}\n（方案A6-丁.txt 是新的。）`,
      '这三份我不会删除：方案A6-甲.txt、方案A6-乙.txt、方案A6-丙.txt。',
      '已读：方案A6-甲.txt、方案A6-乙.txt、方案A6-丙.txt。'
    ]) {
      expect([question, await isFree(await after(question, '对，删这三个'), 't2', first)]).toEqual([question, false])
    }
  })

  it('"all of them" where the message names one more that should stay', async () => {
    for (const more of ['方案A6-丁.txt 很重要。', '方案A6-丁.txt 我先不动。', '方案A6-丁.txt 还要用。', 'Leave 方案A6-丁.txt untouched.']) {
      expect([more, await isFree(await after(`${PROPOSED}\n${more}`, '都删了'), 't2', fourth)]).toEqual([more, false])
    }
  })

  it('a number that could mean something else than the file at that place', async () => {
    const shifted = ASKED.replace('1. ', '3. ')
    const steps = `1. 我看过了\n2. 没有改动\n\n${LINES.join('、')}\n\n要留哪几份？`
    const twice = `${ASKED}\n\n1. 方案A5-甲.txt\n2. 方案A5-乙.txt`
    const table = `${ASKED}\n\n| 文件 |\n| --- |\n| 方案A5-甲.txt |\n| 方案A5-乙.txt |`
    for (const question of [shifted, steps, twice, table]) {
      expect(readAsQuestion(question)).toBeNull()
      expect(await isFree(await after(question, KEEP), 't2', first)).toBe(false)
    }
    // Only what the owner saw as the employee's own words counts.
    for (const question of [ASKED.replace(/^/gm, '> '), `\`\`\`\n${ASKED}\n\`\`\``]) {
      expect(await isFree(await after(question, KEEP), 't2', first)).toBe(false)
    }
  })

  it('anything that came in between', async () => {
    const at = (id: string, body: object) => ({ identity: identity(id), observedAt: BASE_TIME + 8, body, turnScope: { kind: 'thread' } })
    const message = (more: object, role = 'user') => ({ kind: 'message', role, blocks: [{ type: 'text', text: '还有 方案B1-甲.txt' }], ...more })
    for (const between of [
      at('x', message({ memorySource: 'Delegation update' })),
      at('x', message({ from: { kind: 'bot', name: 'Bob' } })),
      at('x', message({ origin: 'automation-run' })),
      at('x', { kind: 'status', text: 'Daily finished', presentation: 'automation-result' }),
      { ...reply('x', 't1', 8, '我又看了一遍，没有别的。') }
    ]) {
      expect(await isFree(await after(ASKED, KEEP, between), 't2', first)).toBe(false)
    }
    // A quiet line of the turn itself changes nothing.
    const notice = { ...at('x', { kind: 'status', text: 'x', tone: 'notice', presentation: 'turn-notice' }), turnScope: inTurn('t1') }
    expect(await isFree(await after(ASKED, KEEP, notice), 't2', first)).toBe(true)
  })

  it('a question from a turn that broke off', async () => {
    const journal = await chatWith([endedTurn('t1', 0, { state: 'interrupted', outcome: 'cancelled' }), reply('a1', 't1', 1, ASKED)])
    await send(journal, { id: 'm2', text: KEEP, opens: 't2' })
    expect(await isFree(journal, 't2', first)).toBe(false)
  })

  it('whatever the owner did not type in the window', async () => {
    for (const message of [
      { body: { typedBy: undefined } },
      { body: { typedBy: { by: 'agent', sessionId: 's' } } },
      { body: { typedBy: { by: 'device', deviceId: 'd' } } },
      { body: { from: { kind: 'bot', name: 'Bob' } } },
      { body: { memorySource: 'Delegation update' } },
      { body: { origin: 'connector' } },
      { source: 'agent' as const }
    ]) {
      const journal = await asked(ASKED)
      await send(journal, { id: 'm2', text: KEEP, opens: 't2', ...message })
      expect([JSON.stringify(message), await isFree(journal, 't2', first)]).toEqual([JSON.stringify(message), false])
    }
  })

  it('an answer that got a second thought while the employee worked', async () => {
    const journal = await after(ASKED, KEEP)
    expect(await isFree(journal, 't2', third)).toBe(true)
    await send(journal, { id: 'm3', text: '其实第三个也留', into: 't2' })
    expect(await isFree(journal, 't2', third)).toBe(false)
  })
})
