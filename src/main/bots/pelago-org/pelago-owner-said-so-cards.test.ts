// The owner's answer on a question card, with the cards as employees really wrote them (test company, 2027-01-01).
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { classifyShellBoundary } from '../../pelago-direct/pelago-direct-shell-boundary'
import { extractVerifiedQuestionAnswersFromJournal } from './pelago-owner-said-so-questions'
import { matchOwnerSaidSo } from './pelago-owner-said-so-rules'

const BOTS = resolve('/pelago/.orca/bots')
const SHARED = join(BOTS, '_shared', 'deliverables')
const HOME = join(BOTS, 'bot-4')

const ANTIGRAVITY = [
  '方案A1-甲.txt — 午后两点至五点，咖啡加甜点八八折。',
  '方案A1-乙.txt — 工作日早餐套餐配餐包仅需十五元。',
  '方案A1-丙.txt — 拉花体验课每周末下午开讲，限八人。',
  '方案A1-丁.txt — 桂花拿铁全新上市，尝鲜价九元九。'
]
const DIRECT = ['甲', '乙', '丙', '丁'].map((name, at) => `${at + 1}　方案D2-${name}`)
const ASKED = '共享交付文件夹里的这四份活动方案，请问你要保留哪几份？'

/** What the card stores once the owner typed `other` or ticked `ticked`. */
function card(labels: readonly string[], other: string | null, ticked: readonly number[] = [], question = ASKED) {
  const options = labels.map((label, at) => ({ id: `o${at + 1}`, label }))
  return {
    itemId: 'card',
    observedAt: 1,
    body: {
      kind: 'question',
      question,
      options: [],
      questions: [{ id: 'q1', question, header: question, multiSelect: true, options, freeTextQuestionId: 'q1' }],
      resolution: {
        state: 'resolved',
        selectedOptionId: 'question-group:x',
        answers: [{ questionId: 'q1', optionIds: ticked.map((at) => `o${at}`), ...(other ? { other } : {}) }],
        resolvedBy: 'desktop-renderer',
        resolvedAt: 2
      }
    }
  } as unknown as AgentJournalRenderItem
}

/** Whether `Remove-Item` on these files needs no sheet after that answer. */
function free(item: AgentJournalRenderItem, ...files: string[]): boolean {
  const { ownerSaidSoRequest } = classifyShellBoundary({
    command: `Remove-Item -LiteralPath ${files.map((file) => `"${join(SHARED, file)}"`).join(',')}`,
    scope: { launchDirectory: HOME, writableAllowedDirs: [SHARED], actsForOwner: true },
    governancePolicy: 'balanced'
  })
  expect(ownerSaidSoRequest).not.toBeNull()
  return matchOwnerSaidSo(extractVerifiedQuestionAnswersFromJournal([item], 's'), ownerSaidSoRequest!) !== null
}

const KEEP_2 = '留第 2 个，其他的删掉。'
const DELETE_2 = '删第 2 个。'
const a = (name: string): string => `方案A1-${name}.txt`
const d = (name: string, ending = 'txt'): string => `方案D2-${name}.${ending}`

describe('a plain answer on a question card', () => {
  it('lets go the other files, in one command or one by one, and never the kept one', () => {
    const item = card(ANTIGRAVITY, KEEP_2)
    expect(free(item, a('甲'), a('丙'), a('丁'))).toBe(true)
    for (const name of ['甲', '丙', '丁']) {
      expect(free(item, a(name))).toBe(true)
    }
    expect(free(item, a('乙'))).toBe(false)
    expect(free(item, a('甲'), a('乙'))).toBe(false)
  })

  it('reads choices without the ending of the file, all with the same number in their names', () => {
    const item = card(DIRECT, KEEP_2)
    expect(free(item, d('甲'), d('丙'), d('丁'))).toBe(true)
    expect(free(item, d('乙'))).toBe(false)
    expect(free(card(DIRECT, DELETE_2), d('乙'))).toBe(true)
    expect(free(card(DIRECT, DELETE_2), d('甲'))).toBe(false)
    // One choice is one file.
    expect(free(item, d('甲'), d('甲', 'docx'))).toBe(false)
  })

  it('counts a tick like the number', () => {
    for (const labels of [ANTIGRAVITY, DIRECT]) {
      const name = labels === DIRECT ? d : a
      const item = card(labels, null, [2])
      expect(free(item, name('甲'), name('丙'), name('丁'))).toBe(true)
      expect(free(item, name('乙'))).toBe(false)
    }
    const two = card(DIRECT, null, [1, 2])
    expect(free(two, d('丙'), d('丁'))).toBe(true)
    expect(free(two, d('甲'))).toBe(false)
  })

  it('still asks whenever something is not plain', () => {
    const asks = (item: AgentJournalRenderItem, file = d('甲')): void => expect(free(item, file)).toBe(false)
    // "the second one is not wanted any more", "see for yourself, those alike need not stay", "the ones before"
    asks(card(DIRECT, '第 2 个不要了'))
    asks(card(DIRECT, '看着办，差不多的就别留了。'))
    asks(card(DIRECT, '前面那些吧。'))
    // A tick together with typed words, a file nobody asked about, a place that is not on the card.
    asks(card(DIRECT, '先等等', [2]))
    asks(card(DIRECT, KEEP_2), '方案D3-甲.txt')
    asks(card(DIRECT, '留第 5 个，其他的删掉。'))
    // Numbers on the card that do not run from one, and a question that does not ask what to keep.
    asks(card(DIRECT.toReversed(), KEEP_2))
    asks(card(DIRECT, null, [2], '先看哪一份？'))
    asks(card(['四份全留', '留一份'], KEEP_2))
  })

  it('never takes a choice that says what to do for a name to keep', () => {
    const verbs = ['保留 方案D2-甲.txt', '删除 方案D2-乙.txt', '先放着 方案D2-丙.txt']
    // "Delete the second" was ticked: that one goes and nothing else does.
    expect(free(card(verbs, null, [2]), d('甲'))).toBe(false)
    expect(free(card(verbs, null, [2]), d('丙'))).toBe(false)
    expect(free(card(verbs, null, [3]), d('甲'))).toBe(false)
    const remark = ['方案D2-甲.txt — 建议删除', '方案D2-乙.txt — 新版']
    expect(free(card(remark, null, [1]), d('乙'))).toBe(false)
  })

  it('reads a question with the place of the files in the middle', () => {
    const asked = '请问您要保留共享交付文件夹里的哪几份活动方案？'
    expect(free(card(ANTIGRAVITY, null, [2], asked), a('甲'))).toBe(true)
    expect(free(card(ANTIGRAVITY, null, [2], '保留原件的前提下，删掉共享交付文件夹里的哪几份？'), a('甲'))).toBe(false)
  })

  it('counts only an answer given in the window', () => {
    for (const resolvedBy of ['trusted-local:runtime', 'im-bridge:feishu', 'phone-1', 'desktop-renderer-2']) {
      const item = card(DIRECT, KEEP_2)
      ;(item as unknown as { body: { resolution: { resolvedBy: string } } }).body.resolution.resolvedBy = resolvedBy
      expect(free(item, d('甲')), resolvedBy).toBe(false)
    }
  })

  it('takes a tick for no other order than which files stay', () => {
    const push = {
      boundary: 'outward',
      actionKind: 'publish',
      destination: 'npm',
      destinationAliases: ['npm'],
      isSingleDefaultDestination: true
    } as const
    const labels = ['Publish the package to npm', 'Wait']
    const answers = (item: AgentJournalRenderItem) => extractVerifiedQuestionAnswersFromJournal([item], 's')
    expect(matchOwnerSaidSo(answers(card(labels, null, [1], 'And now?')), push)).toBeNull()
    expect(matchOwnerSaidSo(answers(card(labels, 'Publish the package to npm', [], 'And now?')), push)).not.toBeNull()
  })

  it('does not mix up the choices of two questions on one card', () => {
    const item = card(DIRECT, KEEP_2)
    const { body } = item as unknown as { body: { questions: unknown[] } }
    body.questions.push({ id: 'q2', question: ASKED, options: ANTIGRAVITY.map((label, at) => ({ id: `p${at}`, label })) })
    expect(free(item, d('甲'))).toBe(false)
  })
})
