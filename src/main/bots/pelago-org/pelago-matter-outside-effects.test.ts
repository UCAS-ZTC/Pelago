// The records are of the form the app writes them in, copied from a test company.
import { expect, it } from 'vitest'
import type { PelagoGovernanceAuditRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import { outsideEffectsOf } from './pelago-matter-outside-effects'

let at = 0
const audit = (action: string, targetId: string, after: object): PelagoGovernanceAuditRecord =>
  ({
    auditId: `A-${(at += 1)}`, actorKind: 'bot', actorBotId: 'nora', actorBotName: 'Nora', action, targetId, summary: '',
    beforeJson: null, afterJson: JSON.stringify({ irreversible: true, isError: false, ...after }), createdAt: at
  }) as never
const server = (command: string, more: object = {}) =>
  audit('exec.server', 'VPS', { tool: 'server_run', vaultEntryLabel: 'VPS', domain: '127.0.0.1', command, exitCode: 0, ...more })
const shell = (command: string) => audit('exec.shell', command, { command })
const click = (elementLabel: string) =>
  audit('exec.browser_action', `shop.example \u00b7 ${elementLabel}`, { tool: 'browser_click', domain: 'shop.example', url: 'https://shop.example/', elementLabel })
const mcp = (tool: string) => audit('exec.mcp_tool', `mail/${tool}`, { server: 'mail', tool })
const kinds = (...records: PelagoGovernanceAuditRecord[]) => outsideEffectsOf(records).map(({ kind, target }) => `${kind} ${target}`)

it('names what was sent, published, paid or changed on a server', () => {
  expect(kinds(server('cp orders.csv orders-b.csv'), server('rm orders-b.csv'))).toEqual(['server VPS'])
  expect(kinds(server('cp a b && grep x b', { isError: true, exitCode: 1 }))).toEqual(['server VPS'])
  expect(kinds(shell('git push origin main'))[0]).toMatch(/^published /)
  expect(kinds(shell('npm publish'))[0]).toMatch(/^published /)
  expect(kinds(shell('curl -X POST -d @order.json https://shop.example/orders'))[0]).toMatch(/^sent /)
  expect(kinds(click('Pay now'))[0]).toMatch(/^paid /)
  expect(kinds(click('Submit'))[0]).toMatch(/^sent /)
  expect(kinds(audit('exec.mcp_tool', 'im_send_file', { server: 'im_bridge', tool: 'im_send_file', channel: 'feishu' }))).toEqual(['sent Feishu'])
  expect(kinds(mcp('send_email'))[0]).toMatch(/^sent /)
})

it('leaves out looks, drafts and what did not happen', () => {
  expect(
    kinds(
      server('ls -la && tail -n 5 orders.csv'),
      server('rm x', { isError: true, exitCode: null }),
      shell('git commit -m "x"'),
      shell('python count.py'),
      shell('curl -s "https://api.github.com/repos/a/b/actions/runs?per_page=10" 2>&1 | head -60'),
      shell('curl -s -i http://127.0.0.1:18790/shop'),
      shell('sqlite3 "D:\\shop\\nx.db" "SELECT name FROM notes;"'),
      click('Next \u2192'),
      audit('exec.browser_action', 'x', { tool: 'browser_type', domain: 'shop.example', elementLabel: 'Telephone:' }),
      mcp('list_orders'),
      audit('exec.vault_proxy', 'Exa', { httpMethod: 'POST', vaultEntryLabel: 'Exa', domain: 'api.exa.ai', url: 'https://api.exa.ai/search' }),
      audit('exec.mcp_tool', 'mail/send_email', { server: 'mail', tool: 'send_email', isError: true })
    )
  ).toEqual([])
})
