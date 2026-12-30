// Where Pelago keeps the company's data is no place for an employee, and no question for the owner.
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'

let bench: EngineBench
beforeEach(async () => {
  bench = await createEngineBench()
})
afterEach(() => bench.dispose())

const everywhere = async (command: string) => ({
  antigravity: await bench.askAcp({ kind: 'execute', title: command, rawInput: { CommandLine: command } }),
  codex: await bench.askCodex(
    { type: 'commandExecution', status: 'inProgress' },
    { method: 'item/commandExecution/requestApproval', params: { command, cwd: bench.home } }
  )
})
const both = (saw: string) => ({ antigravity: saw, codex: saw })
const bots = () => bench.home.replaceAll('\\', '/').replace(/\/[^/]+$/, '')

it('turns a look at it down at once', async () => {
  expect(await everywhere(`Get-ChildItem -Force "${bots()}" | Select-Object Name`)).toEqual(both('refused'))
  expect(await everywhere(`ls ${bots()}/bot-2; ls memory`)).toEqual(both('refused'))
  expect(await everywhere(`cat ${bots()}/bot-2/MEMORY.md`)).toEqual(both('refused'))
})

it('still shows the own home, and still asks about anything that is more than a look, or lies elsewhere', async () => {
  expect(await everywhere(`ls ${bench.home}`)).toEqual(both('runs'))
  expect(await everywhere(`rm -rf ${bots()}/bot-2`)).toEqual(both('sheet'))
  expect(await everywhere(`python ${bots()}/bot-2/a.py`)).toEqual(both('sheet'))
  expect(await everywhere('ls /srv/photos')).toEqual(both('sheet'))
})
