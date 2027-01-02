// @vitest-environment happy-dom
// "Tasks by department" said 98 tasks and 81 to review while the company had 450 and 326: it counted the newest
// hundred. Read here from the real tables through the real method.
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PelagoOrgRemote } from '../../../../main/bots/pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../../../../main/bots/pelago-org/pelago-org-store'
import { createPelagoTaskReads } from '../../../../main/bots/pelago-org/pelago-task-reads'
import { PELAGO_OWNER_WAITING_METHODS } from '../../../../main/runtime/rpc/methods/pelago-owner-waiting-methods'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationStatus } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'

const host = vi.hoisted(() => ({ store: null as unknown, older: false }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  callRuntimeRpc: async (_target: unknown, method: string, params: unknown) => {
    const found = PELAGO_OWNER_WAITING_METHODS.find((entry) => entry.name === method)
    if (!found || host.older) {
      const error = { code: 'method_not_found', message: method }
      throw new RuntimeRpcCallError({ ok: false, error } as never)
    }
    const { handler } = found as unknown as {
      handler: (params: unknown, context: unknown) => Promise<unknown>
    }
    return handler(params, {
      caller: { kind: 'desktop' },
      runtime: {
        bots: { list: () => [] },
        pelagoOrg: {
          taskReads: createPelagoTaskReads(
            async () => true,
            () => host.store as PelagoOrgRemote
          )
        }
      }
    })
  }
}))
vi.mock('./pelago-org-display', () => ({
  departmentAccentBarClass: () => 'bg-primary',
  usePelagoOrgTerminology: () => ({ departmentLabel: 'Department' })
}))

import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { PelagoDepartmentEfficiencyCard } from './PelagoDepartmentEfficiencyCard'
import { resetTaskTalliesForTests } from './pelago-task-tallies-store'

const MINUTE = 60_000
const DEPARTMENTS = [
  { deptId: 'ops', name: 'Operations', headBotId: 'ada', accentToken: 'chart-1', sortOrder: 1 }
] as unknown as PelagoDepartmentRecord[]
const BOTS = [
  { id: 'ada', name: 'Ada', hostId: 'local', org: { departmentId: 'ops' } },
  { id: 'bo', name: 'Bo', hostId: 'local' }
] as unknown as Bot[]
const store = (): PelagoOrgStore => host.store as PelagoOrgStore

let at = 0
function tasks(count: number, assigneeBotId: string, status: PelagoDelegationStatus, minutes = 1): void {
  for (let index = 0; index < count; index += 1) {
    at += 1
    const { delegationId } = store().createDelegation(
      { issuerBotId: null, assigneeBotId, title: `Task ${at}`, body: 'x' },
      at
    )
    const end = at + minutes * MINUTE
    store().updateDelegation(
      delegationId,
      status === 'accepted'
        ? {
            status,
            // Looked at a day after it was handed in, which is no time of work.
            settledAt: end + 1_440 * MINUTE,
            resultJson: JSON.stringify({ stoodBefore: { status: 'submitted', at: end } })
          }
        : { status },
      end
    )
  }
}

function show(): HTMLElement {
  return render(
    <PelagoDepartmentEfficiencyCard
      hostId="local"
      target={{ kind: 'local' }}
      departments={DEPARTMENTS}
      bots={BOTS}
      // As the window has them: the newest hundred.
      delegations={store().listDelegations({ limit: 100 })}
    />
  ).container
}
const kpi = (card: HTMLElement, id: string): string | undefined =>
  card.querySelector(`[data-efficiency-kpi="${id}"] .font-semibold`)?.textContent ?? undefined

beforeEach(() => {
  host.store = PelagoOrgStore.open(':memory:')
  host.older = false
  at = 0
  resetTaskTalliesForTests()
})
afterEach(() => {
  cleanup()
  store().dispose()
})

it('counts every task of the company, by department', async () => {
  tasks(110, 'ada', 'accepted', 1_414)
  tasks(200, 'ada', 'submitted')
  tasks(126, 'bo', 'submitted')
  tasks(10, 'bo', 'failed')
  tasks(4, 'bo', 'in_progress')
  tasks(3, 'bo', 'canceled')
  const card = show()
  await waitFor(() => expect(kpi(card, 'total')).toBe('450'))
  expect(kpi(card, 'accepted')).toBe('110')
  expect(kpi(card, 'submitted')).toBe('326')
  expect(kpi(card, 'active')).toBe('4')
  expect(kpi(card, 'issues')).toBe('10')
  expect(screen.getByText('110/310 done')).toBeTruthy()
  expect(screen.getByText('0/140 done')).toBeTruthy()
  // Nobody reads 1414 minutes.
  expect(screen.getByText('24 hr on average')).toBeTruthy()
})

it('gives no totals where only the newest tasks are known', async () => {
  tasks(120, 'ada', 'submitted')
  host.older = true
  const card = show()
  expect(await screen.findByText(/only the newest tasks/)).toBeTruthy()
  expect(kpi(card, 'total')).toBeUndefined()
  expect(card.textContent).not.toContain('100')
})

it('needs no answer from the host while the window has every task', async () => {
  tasks(3, 'ada', 'submitted')
  host.older = true
  expect(kpi(show(), 'total')).toBe('3')
})
