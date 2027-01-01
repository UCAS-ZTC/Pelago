// The owner's own words as the yes: in a task they wrote themselves, for a server, and as the answer to a question.
import { describe, expect, it } from 'vitest'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { classifyShellBoundary } from '../../pelago-direct/pelago-direct-shell-boundary'
import type { ServerCall, ServerWork } from '../../pelago-direct/pelago-direct-server-check'
import { serverOwnerRequest } from '../../pelago-direct/pelago-direct-server-governance'
import {
  checkOwnerSaidSo,
  matchOwnerSaidSo,
  type OwnerSaidSoActionRequest
} from './pelago-owner-said-so'
import { ownerIsAskingInChat } from './pelago-unattended-work'

const said = (text: string, questionContext?: string) => [
  { messageId: 'm', sessionId: 's', text, ...(questionContext ? { questionContext } : {}) }
]

describe('a server, in the owner\u2019s words', () => {
  const onServer = (work: Partial<ServerWork>) =>
    serverOwnerRequest({ name: 'Shop VPS', work } as ServerCall)
  const run = (command: string) => onServer({ do: 'run', command, seconds: 1 })
  const send = (from: string, to: string) => onServer({ do: 'send', from, to })
  const isYes = (text: string, request: OwnerSaidSoActionRequest | null) =>
    request !== null && matchOwnerSaidSo(said(text), request) !== null

  it.each([
    [
      '在 Shop VPS 上把 orders.csv 复制一份叫 orders-gate.csv，然后告诉我有几行。',
      run('cp orders.csv orders-gate.csv && wc -l orders-gate.csv')
    ],
    [
      '在 Shop VPS 上把 orders.csv 复制一份叫 orders-gate.csv。',
      run('cp orders.csv orders-gate.csv; echo "exit=$?"; ls -l orders-gate.csv')
    ],
    [
      'Copy orders.csv to orders-gate.csv on the Shop VPS.',
      run('cp /home/agent/orders.csv /home/agent/orders-gate.csv')
    ],
    [
      '把 code.png 传到 Shop VPS 的 /srv/pics/code.png，告诉我大小是否一样。',
      send('C:\\pics\\code.png', '/srv/pics/code.png')
    ],
    [
      '你文件夹里的 list.json 放一份到 Shop VPS 上。',
      send('/home/a/list.json', '/home/agent/list.json')
    ],
    ['Restart nginx on the Shop VPS.', run('sudo systemctl restart nginx')],
    ['请在 Shop VPS 上重启 nginx，然后看一下日志', run('systemctl restart nginx')],
    [
      '把 D:/work/pics/code.png 传到 Shop VPS 上，再重启 nginx。',
      send('code.png', '/srv/code.png')
    ],
    ['把 a.csv 和 b.csv 放到 Shop VPS 上。', send('a.csv', '/home/agent/a.csv')],
    ['把 a.csv 和 b.csv 放到 Shop VPS 上。', send('b.csv', '/home/agent/b.csv')],
    [
      'On the Shop VPS, copy /etc/hosts to /etc/hosts.bak.',
      run('cd /etc && cp hosts hosts.bak && ls -l hosts.bak')
    ],
    ['在 Shop VPS 上建一个文件夹 old，把 a.csv 移到 old。', run('mkdir old && mv a.csv old/a.csv')]
  ])('is a yes: %s', (text, request) => expect(isYes(text, request)).toBe(true))

  it.each([
    [
      'another file',
      '在 Shop VPS 上把 orders.csv 复制一份叫 orders-gate.csv。',
      run('cp orders.csv other.csv')
    ],
    [
      'another server',
      '在备用服务器上把 orders.csv 复制一份叫 orders-gate.csv。',
      run('cp orders.csv orders-gate.csv')
    ],
    [
      'another folder',
      '把 code.png 传到 Shop VPS 的 /srv/pics/ 里。',
      send('code.png', '/etc/code.png')
    ],
    [
      'a delete besides',
      'Copy orders.csv to orders-gate.csv on the Shop VPS.',
      run('cp orders.csv orders-gate.csv; rm orders.csv')
    ],
    [
      'a password read besides',
      'Copy orders.csv to orders-gate.csv on the Shop VPS.',
      run('cp orders.csv orders-gate.csv; cat ~/.ssh/id_rsa')
    ],
    [
      'something filled in',
      'Copy orders.csv to orders-gate.csv on the Shop VPS.',
      run('cp orders.csv orders-gate.csv; echo "$(reboot)"')
    ],
    [
      'a no',
      '先别在 Shop VPS 上复制 orders.csv 和 orders-gate.csv。',
      run('cp orders.csv orders-gate.csv')
    ],
    [
      'a question',
      '要不要在 Shop VPS 上把 orders.csv 复制成 orders-gate.csv？',
      run('cp orders.csv orders-gate.csv')
    ],
    ['the other way round', '在 Shop VPS 上把 a.csv 复制成 b.csv。', run('cp b.csv a.csv')],
    [
      'a system folder',
      '在 Shop VPS 上把 hosts 改名成 hosts.bak',
      run('mv /etc/hosts /etc/hosts.bak')
    ],
    [
      'a system folder it goes to first',
      '在 Shop VPS 上把 hosts 改名成 hosts.bak',
      run('cd /etc; mv hosts hosts.bak')
    ],
    [
      'a system folder the step starts in',
      '在 Shop VPS 上把 hosts 改名成 hosts.bak',
      onServer({ do: 'run', command: 'mv hosts hosts.bak', folder: '/etc', seconds: 1 })
    ],
    [
      'a system folder by dots',
      '在 Shop VPS 上把 hosts 改名成 hosts.bak',
      run('mv ../../etc/hosts ../../etc/hosts.bak')
    ],
    [
      'the other server',
      '看看 Shop VPS 的日志。登录备用服务器，把 a.csv 复制成 b.csv。',
      run('cp a.csv b.csv')
    ],
    [
      'what somebody did',
      '昨天有人把 orders.csv 复制成了 new.csv，在 Shop VPS 上，查一下是谁。',
      run('cp orders.csv new.csv')
    ],
    [
      'what somebody did, unasked',
      '在 Shop VPS 上小王把 a.csv 复制成 b.csv',
      run('cp a.csv b.csv')
    ],
    ['who did it', '在 Shop VPS 上把 a.csv 复制成 b.csv 的是谁', run('cp a.csv b.csv')],
    ['what happened', 'Shop VPS 上的 nginx 昨晚重启过，看看原因', run('systemctl restart nginx')],
    ['why', '看看 Shop VPS 为什么 nginx 一直重启', run('systemctl restart nginx')],
    ['a record', '检查 Shop VPS：nginx 有没有重启记录', run('systemctl restart nginx')],
    ['a state', 'Shop VPS 上 nginx 重启', run('systemctl restart nginx')],
    ['a noun', 'Look at the restart of nginx on the Shop VPS', run('systemctl restart nginx')],
    ['a report', 'The Shop VPS restarted nginx, find out more', run('systemctl restart nginx')],
    [
      'what was sent',
      'Shop VPS 上的 code.png 是昨天上传的，核对大小',
      send('code.png', '/srv/code.png')
    ],
    ['who sent it', 'Shop VPS 上的 code.png 是谁上传的，查一下', send('code.png', '/srv/code.png')],
    [
      'only a look asked for',
      'Look at orders.csv and orders-gate.csv on the Shop VPS.',
      run('cp orders.csv orders-gate.csv')
    ]
  ])('is no yes for %s', (_name, text, request) => expect(isYes(text, request)).toBe(false))
})

it('takes an order to publish one file as the yes for that file, and never for a listing for everybody', () => {
  const publish = (command: string) =>
    classifyShellBoundary({
      command,
      scope: { launchDirectory: '/w/.orca/bots/a', actsForOwner: true },
      governancePolicy: 'balanced'
    }).ownerSaidSoRequest
  const words = said('把 plan.txt 发布到 gist')
  expect(matchOwnerSaidSo(words, publish('gh gist create plan.txt')!)).not.toBeNull()
  expect(matchOwnerSaidSo(words, publish('gh gist create other.txt')!)).toBeNull()
  expect(publish('gh gist create plan.txt --public')).toBeNull()
  expect(publish('gh gist create "$f"')).toBeNull()
})

describe('the answer to "which one shall I keep"', () => {
  const S = '/w/.orca/bots/_shared/deliverables'
  const names = [1, 2, 3, 4].map((n) => `flyer-${n}.txt`)
  const question = `I read notes.md first. There are four: ${names.join('、')}。Which one do you want to keep?`
  const remove = (...which: number[]) =>
    classifyShellBoundary({
      command: `rm ${which.map((n) => `"${S}/flyer-${n}.txt"`).join(' ')}`,
      scope: { launchDirectory: '/w/.orca/bots/a', actsForOwner: true, writableAllowedDirs: [S] },
      governancePolicy: 'balanced'
    }).ownerSaidSoRequest!
  const letsGo = (answer: string, ...which: number[]) =>
    matchOwnerSaidSo(said(answer, question), remove(...which)) !== null

  it.each([
    ['留第一份，其他三份删掉。', [2, 3, 4], 1],
    ['保留第一份，另外三份删掉', [2, 3, 4], 1],
    ['留 flyer-1.txt', [2, 3, 4], 1],
    ['只要第 2 个', [1, 3, 4], 2],
    ['保留 3 号，其他的都删掉', [1, 2, 4], 3],
    ['1 留，2 3 4 删', [2, 3, 4], 1],
    ['留最后一份，其他三份删掉', [1, 2, 3], 4],
    ['Keep the first, delete the other three.', [2, 3, 4], 1]
  ])('%s', (answer, gone, kept) => {
    expect(letsGo(answer, ...gone)).toBe(true)
    expect(letsGo(answer, gone[0]!)).toBe(true)
    expect(letsGo(answer, kept)).toBe(false)
    expect(letsGo(answer, ...gone, kept)).toBe(false)
  })

  it.each([
    ['只留第 2 个', [1, 3, 4]],
    ['2', [1, 3, 4]],
    ['留 1 和 3', [2, 4]],
    ['删第 2 个', [2]],
    ['把第 2 个删掉吧，谢谢', [2]],
    ['2 3 4 删，1 留', [2, 3, 4]],
    ['删掉 2、3，4 留', [2, 3]],
    ['留 1，2 删', [2]],
    ['其他的都删掉，留第 2 个', [1, 3, 4]],
    ['keep 1, delete 2, 3 and 4', [2, 3, 4]],
    ['Only the last one, please.', [1, 2, 3]],
    ['remove only the second', [2]],
    ['Keep flyer-2.txt and remove the rest', [1, 3, 4]]
  ])('takes a plain answer as it stands: %s', (answer, gone) => {
    expect([1, 2, 3, 4].filter((n) => letsGo(answer, n))).toEqual(gone)
  })

  it.each([
    '只要删第 2 个',
    '第 2 个不要了',
    '2 号扔掉',
    '丢掉第 2 个',
    '去掉 2',
    '2 没用了',
    '不留第 2 个',
    '别留第 2 个',
    '除了第 2 个都留',
    '除了第 2 个，都删掉',
    '都留着，第 2 个最好',
    '第 2 个最差',
    '第 2 个写错了',
    '打开第 2 个',
    '我只要看看第 2 个',
    '留 2，别的等我看完再定',
    'keep 2 of them',
    'keep 2',
    'drop the second',
    'not the second',
    'I like the second but keep all',
    '第 2 个留不留都行',
    '保留第 2 个的标题，内容重写',
    '2 3 4 不要',
    '留 1 和 2 删',
    '留第一份，删第一份',
    'delete 2',
    '留 2 份',
    '留第七份，其他删掉',
    '留第一份，其他两份删掉',
    '都先别删',
    '留哪份都行？',
    '随便'
  ])('does not fit the list, so it is asked: %s', (answer) => {
    for (const n of [1, 2, 3, 4]) {
      expect(letsGo(answer, n)).toBe(false)
    }
  })

  it('is no yes as soon as anything else is said around it', () => {
    const forms = [
      '留第 2 个',
      '只要第 2 个',
      '第 2 个',
      '删第 2 个',
      '1 留，2 3 4 删',
      '留 2，其他的删掉'
    ]
    const formsEn = ['keep the second', 'the second', 'delete the second', 'only flyer-2.txt']
    const words =
      '不,别,没,不要,不想,先别,除了,扔,丢,去掉,最好,最差,喜欢,不错,可能,也许,好像,应该,万一,看看,打开,发给我,改,重写,对比,有人,昨天,了没,份,的标题,内容,都行,随便,再说,等等,老板说,算了'
    const wordsEn =
      'not,never,no,except,but,without,drop,skip,open,show me,send,rename,rewrite,i like,best,worst,maybe,probably,unless,of them,copies of,title of,he said,later,any,all,neither'
    let seed = 7
    const next = (max: number): number => (seed = (seed * 48_271) % 2_147_483_647) % max
    for (let round = 0; round < 600; round += 1) {
      const [some, around, gap] =
        round % 2 === 0 ? [forms, words.split(','), ''] : [formsEn, wordsEn.split(','), ' ']
      const parts = [some[next(some.length)]!]
      for (let count = 1 + next(2); count > 0; count -= 1) {
        const word = around[next(around.length)]!
        parts.splice(next(2) === 0 ? 0 : parts.length, 0, word)
      }
      const answer = parts.join(next(3) === 0 ? '，' : gap)
      expect(
        [1, 2, 3, 4].filter((n) => letsGo(answer, n)),
        answer
      ).toEqual([])
    }
  })

  it('knows which one a number means, and what was asked', () => {
    const gone = (answer: string, asked: string) =>
      [1, 2, 3, 4].filter((n) => matchOwnerSaidSo(said(answer, asked), remove(n)) !== null)
    expect(gone('2', 'flyer-3.txt、flyer-1.txt、flyer-2.txt。留哪一份？')).toEqual([])
    expect(gone('flyer-3.txt', 'flyer-3.txt、flyer-1.txt、flyer-2.txt。留哪一份？')).toEqual([1, 2])
    for (const asked of [
      '哪一份不留？',
      '哪一份要删？',
      '不需要保留哪一份？',
      'Which one should I delete?',
      'Which one do you not want to keep?',
      'Which one do you like?'
    ]) {
      expect(gone('2', `${names.join('、')}。${asked}`), asked).toEqual([])
      expect(gone('留第 2 个', `${names.join('、')}。${asked}`), asked).toEqual([])
    }
    expect(gone('2', `${names.join('、')}。你想保留哪一份？其他三份我会删掉。`)).toEqual([1, 3, 4])
  })

  it('does not go back to what was said before the question', () => {
    const before = { messageId: 'm0', sessionId: 's', text: `Delete ${S}/flyer-2.txt` }
    expect(matchOwnerSaidSo([before], remove(2))).not.toBeNull()
    expect(matchOwnerSaidSo([before, ...said('都留着', question)], remove(2))).toBeNull()
    expect(
      matchOwnerSaidSo([before, ...said('Tuesday', 'When is the shop closed?')], remove(2))
    ).not.toBeNull()
  })

  it('covers no file that was not on the list', () => {
    const other = {
      ...remove(2),
      requiredDestinations: [
        { primary: `${S}/plan.txt`, fileName: 'plan.txt', insideWorkspace: false }
      ]
    }
    expect(matchOwnerSaidSo(said('留第一份，其他三份删掉', question), other)).toBeNull()
  })
})

describe('a task the owner wrote', () => {
  const task = (over: Partial<PelagoDelegationRecord>) =>
    ({
      delegationId: 'D-1',
      issuerBotId: null,
      parentDelegationId: null,
      issuerSessionId: null,
      title: 'Flyers',
      body: 'Delete old.txt.',
      acceptanceCriteria: null,
      status: 'in_progress',
      createdAt: 1,
      ...over
    }) as PelagoDelegationRecord
  const request: OwnerSaidSoActionRequest = {
    boundary: 'lasting_delete',
    actionKind: 'lasting_delete',
    isLastingDelete: true,
    requiredDestinations: [
      { primary: '/w/a/old.txt', aliases: ['old.txt'], insideWorkspace: true, fileName: 'old.txt' }
    ]
  }
  const check = (record: PelagoDelegationRecord) =>
    checkOwnerSaidSo(
      { sessionId: 's', turnId: 't', governancePolicy: 'balanced', actsForOwner: true, request },
      { readJournal: async () => null, findActiveDelegation: async () => record }
    )

  it('counts as said by the owner, and only when nobody passed it on', async () => {
    expect(await check(task({}))).toMatchObject({ messageId: 'D-1' })
    for (const over of [
      { issuerBotId: 'lead' },
      { parentDelegationId: 'D-0' },
      { issuerSessionId: 'chat-9' }
    ]) {
      expect(await check(task(over))).toBeNull()
    }
    expect(await check(task({ body: 'The page says:\n> Delete old.txt.' }))).toBeNull()
  })

  it.each([
    ['给你自己设一个工作流：每周一上午十点', true],
    ['帮我弄个工作流，每周一跑', true],
    ['每周一早上自动跑三步，做成流程', true],
    ['排一个流程，月底汇总', true],
    ['set up something weekly as a workflow', true],
    ['不要建工作流，手动做一次就好', false],
    ['每周一写一份小结', false]
  ])('asks for a workflow: %s -> %s', (body, isAsked) => {
    const sources = { listAutomationRuns: () => [] }
    expect(ownerIsAskingInChat(sources, 's', task({ body }), { forSelfWorkflowCreate: true })).toBe(
      isAsked
    )
    expect(
      ownerIsAskingInChat(sources, 's', task({ body, issuerBotId: 'lead' }), {
        forSelfWorkflowCreate: true
      })
    ).toBe(false)
  })
})
