// On the real client, queue and stores, with a thread that really stops answering. The first version of this test made up
// the error, and the retry it proved never ran in the app.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inProcessWorker } from '../../worker-threads/in-process-worker.test-fixture'
import { readDepartments } from '../pelago-org/pelago-departments-read'
import { pelagoOrgStoreFile } from '../pelago-org/pelago-org-ops'
import { BotsDbNotAnsweredError, readAgain } from './bots-db-read-again'
import { BotsDbWorkerClient } from './bots-db-worker-client'
import { closeBotsDbStores, handleBotsDbRequest } from './bots-db-worker-entry'
import type { BotsDbWorkerRequest } from './bots-db-worker-protocol'

let dir = ''
let clients: BotsDbWorkerClient[] = []
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  dir = mkdtempSync(join(tmpdir(), 'pelago-db-thread-'))
})
afterEach(() => {
  clients.forEach((client) => client.dispose())
  clients = []
  closeBotsDbStores()
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})
const open = (timeoutMs = 10_000) => {
  const thread = inProcessWorker<BotsDbWorkerRequest>(handleBotsDbRequest)
  const client = new BotsDbWorkerClient(thread.factory, timeoutMs)
  clients.push(client)
  return { client, thread }
}
const giveDepartment = async (path: string): Promise<void> => {
  await open().client.org(path).upsertDepartment({ deptId: 'sales', name: 'Sales' } as never)
}

describe('the thread of the records gives no answer', () => {
  it('and the departments still come, from the file', async () => {
    const path = pelagoOrgStoreFile(dir)
    await giveDepartment(path)
    const { client, thread } = open(40)
    thread.controls.hangsOn = () => true
    await expect(client.org(path).listDepartments()).rejects.toBeInstanceOf(BotsDbNotAnsweredError)
    expect((await readDepartments(path, () => client.org(path).listDepartments())).map(({ name }) => name)).toEqual(['Sales'])
  })

  it('once, and a read is tried again', async () => {
    const path = pelagoOrgStoreFile(dir)
    await giveDepartment(path)
    const { client, thread } = open(40)
    let calls = 0
    thread.controls.hangsOn = () => (calls += 1) === 1
    expect(await readAgain(() => client.org(path).listDepartments(), [10, 10])).toHaveLength(1)
    expect(calls).toBe(2)
  })

  it('for ever, and it is said; a refusal of the store is not asked again', async () => {
    const { client, thread } = open(20)
    thread.controls.hangsOn = () => true
    await expect(readAgain(() => client.org(join(dir, 'x.sqlite')).listDepartments(), [5, 5])).rejects.toBeInstanceOf(BotsDbNotAnsweredError)
    const refused = vi.fn<() => Promise<string>>().mockRejectedValue(new Error('no such table: x'))
    await expect(readAgain(refused, [5, 5])).rejects.toThrow('no such table')
    expect(refused).toHaveBeenCalledTimes(1)
  })

  it('to a health check, and the records go on', async () => {
    const path = pelagoOrgStoreFile(dir)
    await giveDepartment(path)
    const records = open()
    const checks = open()
    checks.thread.controls.hangsOn = ({ op }) => op === 'healthCheck'
    const storage = records.client.storage(checks.client)
    const entry = { path, name: 'pelago-org.sqlite', category: 'org' } as never
    const check = storage.healthCheck(entry, { timeBudgetMs: -1_500 })
    expect(await records.client.org(path).listDepartments()).toHaveLength(1)
    await expect(check).rejects.toBeInstanceOf(BotsDbNotAnsweredError)
    expect(await records.client.org(path).listDepartments()).toHaveLength(1)
    expect(records.thread.controls.spawned).toBe(1)
  })
})
