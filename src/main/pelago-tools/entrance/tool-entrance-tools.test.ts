// The entrance offers what Pelago Direct would offer in the same chat; the browser was once left out.
import { afterEach, expect, it, vi } from 'vitest'
import type { EmployeeSession } from '../../employee-actions/employee-tool-context'
import { setHostControlledBrowserBridge } from '../../pelago-direct/pelago-direct-browser-port'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { entranceToolsFor } from './tool-entrance-tools'

const web = vi.hoisted(() => ({ enabled: true }))
vi.mock('../../pelago-direct/pelago-direct-collab-services', () => ({
  createPelagoDirectCollabServices: () => ({
    readWebAccessPolicy: async () => ({ enabled: web.enabled, allowedDomains: [], blockedDomains: [] }),
    readGovernancePolicy: async () => 'balanced'
  })
}))

const names = async (): Promise<string[]> =>
  (
    await entranceToolsFor({} as OrcaRuntimeService, {
      bot: { id: 'b', name: 'Ada', agent: 'codex' },
      isIsolatedStep: false
    } as unknown as EmployeeSession)
  ).map(({ name }) => name)

afterEach(() => {
  web.enabled = true
  setHostControlledBrowserBridge(null)
})

it('offers the browser where the app has one and the web is open to the employee', async () => {
  expect(await names()).not.toContain('browser_open')
  setHostControlledBrowserBridge({} as never)
  expect(await names()).toEqual(expect.arrayContaining(['web_fetch', 'browser_open', 'browser_click', 'browser_screenshot']))
  web.enabled = false
  expect(await names()).not.toContain('browser_open')
})
