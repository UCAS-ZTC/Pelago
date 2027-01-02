// The one list of tools as an owner sees it: every kind of row, a drawer beside the list and over it, the window for
// adding with a pasted text, and a company without any tool.
import { stubBots } from '../../component-fixtures/fixture-bots'
import { defineFixture } from '../../component-fixtures/component-fixture'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoCompanyToolRow } from '../../../../shared/ztc-bots/pelago-company-tool'
import { ConfirmationDialogProvider } from '../dismiss/confirmation/confirmation-dialog'
import { ToolsPage } from './ToolsPage'

const HOUR = 3_600_000
const now = Date.now()
const PEOPLE = [
  ['zhou', '\u5468\u5b81', 'bear'],
  ['lin', '\u6797\u590f', 'cat'],
  ['song', '\u5b8b\u4e88\u5b89', 'dog']
].map(
  ([id, name, mascot]) =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: what the page reads of an employee.
    ({ id, name, avatar: `mascot:${mascot}`, hostId: 'local', agent: 'pelago-direct', paused: false, org: { role: 'member' } }) as unknown as Bot
)
const some = (...ids: string[]): PelagoCompanyToolRow['forWhom'] => ({
  who: 'employees',
  ids,
  names: ids.map((id) => PEOPLE.find((bot) => bot.id === id)?.name ?? id)
})

const tool = (over: Partial<PelagoCompanyToolRow>): PelagoCompanyToolRow => ({
  id: 'orders', kind: 'tool_server', name: '\u8ba2\u5355\u7cfb\u7edf', where: 'https://orders.example.com/mcp', state: 'works', problem: null,
  detail: 'find_order, track_parcel, change_address, add_note, cancel_order, refund', checkedAt: now, forWhom: some('song', 'zhou', 'lin'),
  addedBy: { botId: 'zhou', name: '\u5468\u5b81' }, addedAt: now - 600 * HOUR, registered: 'known', plugin: null,
  howToUse: '\u6839\u636e\u8ba2\u5355\u53f7\u67e5\u8be2\u8ba2\u5355\u8be6\u60c5\u548c\u7269\u6d41\u8fdb\u5ea6\u3002\n\u4fee\u6539\u6536\u8d27\u5730\u5740\u524d\uff0c\u8bf7\u5148\u4e0e\u5ba2\u6237\u6838\u5bf9\u65b0\u5730\u5740\u3002',
  limited: null, asksFirst: true, lastUse: { at: now - HOUR, employee: '\u6797\u590f', ok: true }, recentUses: 86, proposalId: null, changesToolId: null, ...over
})
const TOOLS = [
  tool({}),
  tool({ id: 'papers', name: '\u6587\u732e\u68c0\u7d22', where: 'https://papers.example.com/mcp', state: 'fails', problem: 'sign_in_needed', detail: null, asksFirst: false }),
  tool({ id: 'invoice', kind: 'web_service', name: '\u53d1\u7968\u8bc6\u522b', where: 'https://invoice.example.com/v1/read', state: 'fails', problem: 'secret_missing', forWhom: some('lin'), lastUse: null }),
  tool({ id: 'weather', kind: 'web_service', name: '\u5929\u6c14\u67e5\u8be2', where: 'https://api.qweather.com/now', forWhom: { who: 'everyone' }, asksFirst: false }),
  tool({ id: 'www', kind: 'computer', name: '\u5b98\u7f51\u670d\u52a1\u5668', where: 'root@www.example.com', forWhom: { who: 'departments', ids: ['ops'], names: ['\u8fd0\u8425\u90e8'] }, limited: null }),
  tool({ id: 'maps', name: 'Maps', where: 'npx -y maps-mcp --region eu', state: 'fails', problem: 'does_not_start', limited: { programs: ['codex'], isOffInProjects: false, employees: [] } })
]

const stub = (tools: readonly PelagoCompanyToolRow[]) => (): void =>
  stubBots(PEOPLE, undefined, {
    results: {
      'bots.companyTool.list': { tools, unread: [] },
      'bots.vault.list': { available: true, protection: { kind: 'os-keychain' }, entries: [] },
      'mcpServers.list': { servers: [], agentFiles: {} },
      'mcpServers.discover': { servers: [] },
      'bots.standing.list': { permissions: [] },
      'bots.org.state': { departments: [] }
    }
  })
const page = (): React.JSX.Element => (
  <ConfirmationDialogProvider>
    <div className="min-h-[56rem] bg-background p-6">
      <ToolsPage bots={PEOPLE} />
    </div>
  </ConfirmationDialogProvider>
)
const settle = (ms = 400): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const press = (within: ParentNode, words: string): void =>
  [...within.querySelectorAll('button')].find((button) => button.textContent?.trim() === words)?.click()

export const list = defineFixture({ width: 1240, setup: stub(TOOLS), render: page, interact: () => settle() })
export const narrow = defineFixture({ width: 560, setup: stub(TOOLS), render: page, interact: () => settle() })
export const empty = defineFixture({ width: 1240, setup: stub([]), render: page, interact: () => settle() })
/** A shot is taken in a window of its own width, so the width is told here. */
const inWindow = (isWide: boolean) => (): void => {
  stub(TOOLS)()
  const match = window.matchMedia.bind(window)
  window.matchMedia = (query) =>
    query.includes('1660px')
      ? // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the page reads only these members.
        (Object.assign(new EventTarget(), { matches: isWide }) as MediaQueryList)
      : match(query)
}
export const drawerOver = defineFixture({
  width: 1240,
  setup: inWindow(false),
  render: page,
  interact: async (frame) => {
    await settle()
    press(frame, '\u8ba2\u5355\u7cfb\u7edf')
    await settle()
  }
})
export const drawerBeside = defineFixture({
  width: 1270,
  setup: inWindow(true),
  render: page,
  interact: async (frame) => {
    await settle()
    press(frame, '\u8ba2\u5355\u7cfb\u7edf')
    await settle()
  }
})
export const add = defineFixture({
  width: 1240,
  setup: stub(TOOLS),
  render: page,
  interact: async (frame) => {
    await settle()
    frame.querySelector<HTMLButtonElement>('[data-tools-add]')?.click()
    await settle()
    const box = document.querySelector('textarea')
    const write = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    const key = ['7f3a', 'Qm9Z', 'xT4L', 'w2Rv', '81kd'].join('-')
    write?.call(box, `\u8ba2\u5355\u7cfb\u7edf\nhttps://orders.example.com/mcp\n\u5bc6\u94a5 ${key}`)
    box?.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
  }
})
