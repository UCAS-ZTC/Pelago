import { describe, expect, it } from 'vitest'
import type { WindowsProcessIdentityRow } from '../windows/windows-process-table'
import { captureWindowsChildren } from './windows-left-children'

const row = (pid: number, ppid: number, born: number): WindowsProcessIdentityRow => ({
  pid,
  ppid,
  name: 'node.exe',
  creationTimeMs: born
})

/** engine 10 -> cmd 11 -> server 12, a second server 13, and a program 20 whose own parent ended. */
const AT_WORK = [row(1, 0, 1), row(10, 1, 100), row(11, 10, 110), row(12, 11, 120), row(13, 10, 130), row(20, 19, 90)]

async function endAfter(
  before: WindowsProcessIdentityRow[],
  after: WindowsProcessIdentityRow[]
): Promise<number[]> {
  let rows = before
  const ended: number[] = []
  const left = await captureWindowsChildren(10, {
    readTable: async () => rows,
    kill: (pid) => ended.push(pid),
    graceMs: 0
  })
  rows = after
  await left.end()
  return ended
}

describe('what an engine leaves running when it ends by itself on Windows', () => {
  it('ends the command servers below it, also those started through a .cmd', async () => {
    const after = AT_WORK.filter(({ pid }) => pid !== 10)
    expect(await endAfter(AT_WORK, after)).toEqual([11, 13, 12])
  })

  it('leaves a program a finished command put up, and a process that only got an old number', async () => {
    const after = [row(1, 0, 1), row(20, 19, 90), row(12, 1, 500)]
    expect(await endAfter(AT_WORK, after)).toEqual([])
    // A child older than its "parent" belongs to an earlier process with that number.
    expect(await endAfter([...AT_WORK, row(30, 10, 50)], [row(30, 10, 50)])).toEqual([])
  })

  it('ends nothing where start times can’t be read, or the list can’t', async () => {
    const untimed = AT_WORK.map(({ creationTimeMs: _born, ...rest }) => rest)
    expect(await endAfter(untimed, untimed)).toEqual([])
    const left = await captureWindowsChildren(10, {
      readTable: () => Promise.reject(new Error('no list')),
      kill: () => expect.unreachable()
    })
    await left.end()
  })
})
