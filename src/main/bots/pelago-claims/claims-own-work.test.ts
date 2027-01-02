// What an employee made for its owner in a plain chat, with real chat records and files: the cases of 2027-01-02, told
// once and only when something is off.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { AUTOMATION_OUTCOME_FOLLOWUP_SOURCE, DELEGATION_UPDATE_SOURCE, pelagoWorkNotice, pelagoWorkNoticeText } from '../../../shared/ztc-bots/pelago-work-notice'
import { buildDocxFromMarkdown } from '../../pelago-office-files/pelago-docx-writer'
import { buildXlsxFromSheets } from '../../pelago-office-files/pelago-xlsx-writer'
import { openChatRecords, type ChatRecords, type ChatRow } from './claims-chat-record.test-fixture'
import { checkOwnWork, type OwnWorkPorts } from './claims-own-work'
import { PelagoOrgStore } from '../pelago-org/pelago-org-store'
import * as host from './claims-own-work-host'
import { handleOrgBotTurnFinished } from '../pelago-org/pelago-org-host-bot-events'

const ORDER = '\u5e2e\u6211\u51c6\u5907\u8bfb\u4e66\u65e5\u6d3b\u52a8\u3002\u8981\u7269\u54c1\u6e05\u5355\uff08Excel\uff0c\u6570\u91cf\u548c\u91d1\u989d\u7528\u516c\u5f0f\uff09\u3001\u5f53\u5929\u6d41\u7a0b\u8868\uff08Word\uff0c\u4e00\u9875\uff09\u3001100 \u5b57\u4ee5\u5185\u7684\u62a5\u540d\u901a\u77e5\uff08\u522b\u7528\u611f\u53f9\u53f7\uff09\u3002\u4e09\u6837\u4e1c\u897f\u8981\u80fd\u76f4\u63a5\u7528\u3002'
const CHANGE = '\u5bf9\u4e86\uff0c\u4eba\u6570\u6539\u6210 60 \u4eba\uff0c\u5206 6 \u7ec4\uff0c\u5176\u4ed6\u4e0d\u53d8\u3002'
const DONE = '\u4e09\u6837\u6587\u4ef6\u5df2\u5907\u597d\u3002'
const NOTICE = (people: number) => `\u8bfb\u4e66\u65e5\u6d3b\u52a8\u62a5\u540d\u901a\u77e5\n\n4\u670823\u65e5\u4e0b\u5348\u4e24\u70b9\uff0c\u6587\u4e09\u8def88\u53f7\u4e00\u697c\uff0c\u9884\u8ba1${people}\u4eba\u53c2\u52a0\u3002`
const SCHEDULE = (people: number, groups: number) =>
  buildDocxFromMarkdown(`# \u8bfb\u4e66\u65e5\u6d3b\u52a8\u6d41\u7a0b\u8868\n\n\u9884\u8ba1 ${people} \u4eba\uff0c\u5206 ${groups} \u7ec4\uff0c\u6bcf\u7ec4 10 \u4eba\u3002\n`).bytes
const TABLE = (shift: number) =>
  buildXlsxFromSheets([{ name: '\u6e05\u5355', rows: [['\u7269\u54c1', '\u6570\u91cf', '\u5355\u4ef7', '\u91d1\u989d'], ['\u767d\u677f', 6, 50, shift ? 300 : '=B2*C2'], ...[['\u7b14\u8bb0\u672c', 60, 6], ['\u7b14', 60, 2], ['\u6c34', 66, 2]].map((row, index) => [...row, `=B${index + 3 - shift}*C${index + 3 - shift}`]), ['\u5408\u8ba1', null, null, '=SUM(D2:D5)']] }] as never).bytes

const bot = { id: 'chief', name: '\u5e55\u50da\u957f', folder: 'chief', paused: false } as Bot
const CHAT = 'sess-chief-1'
let store: PelagoOrgStore
let records: ChatRecords
let home: string
let sent: string[]
let ports: OwnWorkPorts

type Turn = Parameters<ChatRecords['writeTurns']>[1][number]
/** Each turn a second after the one before. */
const atOf = (id: string): number => START + Number(id.slice(1)) * 1_000
const START = Date.now() - 60_000
const turn = (id: string, said: string[], rows: ChatRow[]): Turn => ({ id, told: said.map((text) => ({ text })), rows, at: atOf(id) })
const pathIn = (row: ChatRow): string | undefined =>
  'calls' in row && row.calls === 'write_file' ? (row.input as { path: string }).path : 'patches' in row ? row.patches : undefined
/** The record Pelago keeps of a change, on every engine. */
const record = (path: string, at: number): void =>
  void store.appendAudit(
    {
      actorKind: 'bot', actorBotId: bot.id, actorBotName: bot.name, action: 'exec.file_write', targetId: path, summary: path,
      beforeJson: JSON.stringify({ kind: 'exec_file_before', path, existed: false }),
      afterJson: JSON.stringify({ kind: 'exec_file_after', op: 'create', path, displayPath: path, sessionId: CHAT, existed: true })
    },
    at
  )
const wrote = (name: string): ChatRow => ({ calls: 'write_file', input: { path: join(home, name), content: '...' } })
const put = (name: string, content: string | Uint8Array): ChatRow => {
  writeFileSync(join(home, name), content)
  return wrote(name)
}
const ends = async (turns: Turn[], lastWords = DONE): Promise<string | undefined> => {
  await records.writeTurns(CHAT, turns)
  store = PelagoOrgStore.open(':memory:')
  for (const { rows, at } of turns) {
    rows.forEach((row) => pathIn(row) && record(pathIn(row)!, at + 500))
  }
  await checkOwnWork(ports, { bot, sessionId: CHAT, turnId: turns.at(-1)!.id, lastWords })
  return sent.at(-1)
}

beforeEach(async () => {
  records = await openChatRecords()
  home = mkdtempSync(join(tmpdir(), 'pelago-own-work-'))
  sent = []
  ports = {
    ...host.ownWorkPorts({ pelagoOrg: { listFileAuditsBy: async (id: string, limit: number) => store.listFileAuditsBy(id, limit) } } as never),
    homeOf: () => home,
    recentFiles: async () => [],
    isLookedAfter: async () => false,
    hasHandedOut: async () => false,
    goesOn: async () => false,
    locale: () => 'zh',
    send: async (_bot, _sessionId, _turnId, prompt) => void sent.push(prompt)
  }
})
afterEach(async () => {
  rmSync(home, { recursive: true, force: true })
  await records.close()
})

describe('at the end of a turn for the owner', () => {
  it('three files in order: no message, no call', async () => {
    expect(await ends([turn('t1', [ORDER], [put('a.xlsx', TABLE(0)), put('b.docx', SCHEDULE(40, 4)), put('notice.txt', NOTICE(40))])])).toBeUndefined()
  })

  it('company119: a table one row off is told, in the owner\u2019s language for the owner', async () => {
    const told = await ends([turn('t1', [ORDER, CHANGE], [put('a.xlsx', TABLE(1)), put('b.docx', SCHEDULE(60, 6)), put('notice.txt', NOTICE(60))])])
    expect(told).toContain('D3:D5 multiply the numbers of another row: D3 is =B2*C2, its own row would be =B3*C3')
    const blocks = [{ type: 'text' as const, text: told! }]
    const notice = pelagoWorkNotice({ blocks, memorySource: DELEGATION_UPDATE_SOURCE })!
    expect(notice.mark.kind).toBe('update')
    expect(pelagoWorkNoticeText(blocks, notice.mark)).toBe('a.xlsx\uff1a\u516c\u5f0f\u7591\u70b9 D3:D5')
  })

  it('company137: a file nobody touched after the change still says 40', async () => {
    const first = turn('t1', [ORDER], [put('a.xlsx', TABLE(0)), put('b.docx', SCHEDULE(60, 6)), put('notice.txt', NOTICE(40))])
    const told = await ends([first, turn('t2', [CHANGE], [wrote('a.xlsx'), wrote('b.docx')])])
    expect(told).toContain('- notice.txt still says "\u9884\u8ba140\u4eba\u53c2\u52a0"; your owner said 60 last.')
    expect(told!.match(/^- /gm)).toHaveLength(1)
  })

  it('the same when the employee changed no file at all', async () => {
    const first = turn('t1', [ORDER], [put('a.xlsx', TABLE(0)), put('b.docx', SCHEDULE(40, 4)), put('notice.txt', NOTICE(40))])
    expect(await ends([first, turn('t2', [CHANGE], [])], '\u597d\u7684\uff0c\u8bb0\u4e0b\u4e86\u3002')).toContain('b.docx still says')
  })

  it('company108: the third thing was only written into the chat', async () => {
    const rows = [put('a.xlsx', TABLE(0)), put('b.docx', SCHEDULE(40, 4))]
    expect(await ends([turn('t1', [ORDER], rows)])).toContain('asked for "\u4e09\u6837\u4e1c\u897f" to use; as files there are only 2')
    sent = []
    ports.hasHandedOut = async () => true
    expect(await ends([turn('t1', [ORDER], rows)])).toBeUndefined()
  })

  it('the limit for the notice is not one for the schedule, whatever the files are called; the last word counts', async () => {
    const long = `\u8bfb\u4e66\u65e5\u62a5\u540d\u901a\u77e5\n\n${'\u6765\u804a\u4e66\u5427\uff0c'.repeat(21)}`
    const rows = [put('a.xlsx', TABLE(0)), put('b.docx', buildDocxFromMarkdown(`# \u6d41\u7a0b\u8868\n\n${'\u7b7e\u5230\u4e0e\u8ba8\u8bba\u3002'.repeat(40)}`).bytes), put('notice.txt', long)]
    const told = await ends([turn('t1', [ORDER], rows)])
    expect(told).toContain('notice.txt has 105 characters')
    expect(told).not.toContain('b.docx')
    sent = []
    expect(await ends([turn('t1', [ORDER], rows), turn('t2', ['\u901a\u77e5\u6539\u6210 150 \u5b57\u4ee5\u5185'], [wrote('notice.txt')])])).toBeUndefined()
  })
})

describe('it is said once', () => {
  it('not again for what was told in this chat, nor at the end of the turn it opened', async () => {
    const rows = [put('a.xlsx', TABLE(1)), put('b.docx', SCHEDULE(40, 4)), put('notice.txt', NOTICE(40))]
    const first = turn('t1', [ORDER], rows)
    const told = (await ends([first]))!
    const check: Turn = { id: 't2', told: [{ text: told, source: DELEGATION_UPDATE_SOURCE }], rows: [wrote('a.xlsx')], at: atOf('t2') }
    sent = []
    expect(await ends([first, check])).toBeUndefined()
    expect(await ends([first, check, turn('t3', ['\u901a\u77e5\u8bed\u6c14\u518d\u8f7b\u677e\u4e00\u70b9'], [wrote('notice.txt')])])).toBeUndefined()
  })
})

describe('it stays silent', () => {
  it.each([
    ['in a scheduled run', { told: [{ text: ORDER, source: AUTOMATION_OUTCOME_FOLLOWUP_SOURCE }] }],
    ['when the owner asked and no file was made', { rows: [] }]
  ])('%s', async (_when, other) => {
    expect(await ends([{ ...turn('t1', [ORDER], [put('a.xlsx', TABLE(1))]), ...other }])).toBeUndefined()
  })

  it('while another turn follows, for a task, and for the draft the owner named', async () => {
    const rows = [put('a.xlsx', TABLE(1))]
    ports.goesOn = async () => true
    expect(await ends([turn('t1', [ORDER], rows)])).toBeUndefined()
    ports.goesOn = async () => false
    ports.isLookedAfter = async () => true
    expect(await ends([turn('t1', [ORDER], rows)])).toBeUndefined()
    ports.isLookedAfter = async () => false
    expect(await ends([turn('t1', ['\u5e95\u7a3f\u5728 fair.md'], [put('fair.md', NOTICE(40))]), turn('t2', [CHANGE], [])])).toBeUndefined()
  })
})

it.each<[string, (path: string) => ChatRow]>([
  ['Codex changes a file by a patch', (path) => ({ patches: path })],
  ['a script of Codex or Antigravity names it', (path) => ({ calls: 'execute', input: { CommandLine: `python make.py --out "${path}"` } })]
])('finds the files when %s', async (_how, row) => {
  mkdirSync(join(home, 'out'))
  const path = join(home, 'out', 'a.xlsx')
  writeFileSync(path, TABLE(1))
  ports.recentFiles = async () => [{ path, updatedAt: Date.now() }]
  expect(await ends([turn('t1', ['\u505a\u4e00\u5f20\u7269\u54c1\u6e05\u5355'], [row(path)])])).toContain('In a.xlsx, formulas seem off')
})

it('is asked for at the end of every turn that went well, behind what else the end of a turn sets off', async () => {
  const steps: string[] = []
  const look = vi.spyOn(host, 'lookAtOwnWork').mockImplementation(async (_runtime, { turnId }) => void steps.push(`look ${turnId}`))
  const deps = (hasCompany: boolean) =>
    ({
      hasActiveStore: async () => hasCompany,
      runtime: () => ({}),
      approvals: { managerTurnFinished: async () => undefined },
      supervisor: {
        onSubordinateTurnFinished: async () => void steps.push('supervise'),
        onIssuerTurnFinished: async () => 0,
        flushPendingBatchInterimReviews: async () => 0
      }
    }) as never
  const ended = { botId: 'chief', sessionId: CHAT, turnId: 't1', outcome: 'success' }
  await handleOrgBotTurnFinished(deps(true), ended)
  await handleOrgBotTurnFinished(deps(false), { ...ended, turnId: 't2' })
  await handleOrgBotTurnFinished(deps(true), { ...ended, outcome: 'failure' })
  expect(steps).toEqual(['supervise', 'look t1', 'look t2', 'supervise'])
  look.mockRestore()
})
