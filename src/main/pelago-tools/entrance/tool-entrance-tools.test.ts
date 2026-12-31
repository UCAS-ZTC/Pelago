// The entrance offers what Pelago Direct would offer in the same chat; the browser was once left out.
import { afterEach, expect, it, vi } from 'vitest'
import type { EmployeeSession } from '../../employee-actions/employee-tool-context'
import { setHostControlledBrowserBridge } from '../../pelago-direct/pelago-direct-browser-port'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { entranceToolsFor } from './tool-entrance-tools'

const web = vi.hoisted(() => ({ enabled: true, chatApp: true, run: '' }))
vi.mock('../../pelago-direct/pelago-direct-collab-services', () => ({
  createPelagoDirectCollabServices: () => ({
    readWebAccessPolicy: async () => ({ enabled: web.enabled, allowedDomains: [], blockedDomains: [] }),
    readGovernancePolicy: async () => 'balanced',
    hasChatApp: async () => web.chatApp,
    isAutomationRunSession: (sessionId: string) => sessionId === web.run
  })
}))

const ada = { id: 'b', name: 'Ada', agent: 'codex' }
let company: unknown[] = [ada]

const names = async (): Promise<string[]> =>
  (
    await entranceToolsFor(
      {
        bots: { list: () => company },
        pelagoOrg: { listDepartments: async () => [] }
      } as unknown as OrcaRuntimeService,
      { bot: ada, isIsolatedStep: false } as unknown as EmployeeSession,
      'chat-1'
    )
  ).map(({ name }) => name)

afterEach(() => {
  Object.assign(web, { enabled: true, chatApp: true, run: '' })
  company = [ada]
  setHostControlledBrowserBridge(null)
})

it('offers the browser where the app has one and the web is open to the employee', async () => {
  expect(await names()).not.toContain('browser_open')
  setHostControlledBrowserBridge({} as never)
  expect(await names()).toEqual(expect.arrayContaining(['web_fetch', 'browser_open', 'browser_click', 'browser_screenshot']))
  web.enabled = false
  expect(await names()).not.toContain('browser_open')
})

it('offers the report of a scheduled run only in the chat of one', async () => {
  expect(await names()).toContain('delegation_report')
  expect(await names()).not.toContain('run_result')
  web.run = 'chat-1'
  expect(await names()).toContain('run_result')
})

it('offers no file for a chat app where none is connected', async () => {
  expect(await names()).toContain('im_send_file')
  web.chatApp = false
  expect(await names()).not.toContain('im_send_file')
})

it('offers the overview to whoever has employees below', async () => {
  expect(await names()).not.toContain('company_overview')
  company = [ada, { id: 'c', name: 'Ben', agent: 'codex', org: { managerBotId: 'b' } }]
  expect(await names()).toContain('company_overview')
})
